import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

interface CharacterInput {
  name: string;
  characterClass: string;
}

const PORT = 3000;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Class-specific lore tones so each class produces a distinct narrative voice.
const CLASS_LORE_TONES: Record<string, string> = {
  Mage: 'scholarly, arcane mystery, forbidden towers or volatile ley lines',
  Rogue: 'shadowy guilds, daring heists, narrow escapes, and unspoken debts',
  Warrior: 'bloodied battlefields, shattered shields, grim resilience, and hard-won honor',
  Cleric: 'sacred vigils, quiet miracles, temple relics, and unwavering devotion',
  Ranger: 'mist-wrapped borderlands, ancient tracks, solitary patrols, and silent arrows',
  Paladin: 'solemn oaths, radiant conviction, besieged citadels, and righteous sacrifice',
  Necromancer: 'whispering ossuaries, grave-bound bargains, pale soulfire, and defied mortality',
  Bard: 'candlelit taverns, stolen ballads, royal intrigue, and charms woven into verse',
  Warlock: 'otherworldly pacts, eldritch whispers, starless skies, and dangerous ambition',
  Druid: 'primeval groves, seasonal cycles, storm-swept monoliths, and wild shapes',
};

// Varied narrative hooks so repeated clicks for the same character yield fresh origin stories.
const BACKSTORY_ANGLE_VARIATIONS: string[] = [
  'Focus on a fateful artifact or omen that marked their turning point.',
  'Focus on a betrayal, exile, or burned bridge from their homeland.',
  'Focus on an unlikely mentor or rival who shaped their path.',
  'Focus on a perilous vow or secret quest they now carry.',
  'Focus on the strange price they paid to master their craft.',
  'Focus on a ruined place or vanished order tied to their name.',
];

// Builds a concise prompt instructing Gemini to write 1-2 evocative fantasy sentences.
export function buildBackstoryPrompt(
  character: CharacterInput,
  variationIndex = 0,
): string {
  const classTone =
    CLASS_LORE_TONES[character.characterClass] ??
    'classic dark-fantasy adventure and hard-earned skill';
  const angle =
    BACKSTORY_ANGLE_VARIATIONS[
      Math.abs(variationIndex) % BACKSTORY_ANGLE_VARIATIONS.length
    ];

  return [
    `Write an origin story for a fantasy ${character.characterClass} named ${character.name}.`,
    `Tone and themes: ${classTone}.`,
    angle,
    'Write exactly one to two evocative sentences in third person.',
    'Return only the plain lore text with no title, no quotes, and no markdown.',
  ].join(' ');
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isRetryableError(error: unknown): boolean {
  const errObj = error as { name?: string; status?: number; message?: string };
  const status = typeof errObj?.status === 'number' ? errObj.status : 0;
  const message = errObj?.message ?? '';
  return (
    errObj?.name === 'AbortError' ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    message.includes('UNAVAILABLE') ||
    message.includes('fetch failed') ||
    message.includes('abort')
  );
}

async function generateBackstoryWithRetry(
  ai: GoogleGenAI,
  prompt: string,
): Promise<string | undefined> {
  const attempts: Array<{ model: string; thinkingLevel: ThinkingLevel; timeoutMs: number }> = [
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 20000 },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 15000 },
  ];

  let lastError: unknown;

  for (let attempt = 0; attempt < attempts.length; attempt++) {
    const { model, thinkingLevel, timeoutMs } = attempts[attempt];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          abortSignal: controller.signal,
          systemInstruction:
            'You are a concise dark-fantasy archivist. Respond with exactly one to two evocative sentences of character origin lore, with no title or extra commentary.',
          thinkingConfig: {
            thinkingLevel,
          },
        },
      });
      return response.text?.trim();
    } catch (error) {
      lastError = error;
      const errObj = error as { name?: string; status?: number; message?: string };
      console.error(
        `[backstory] attempt ${attempt + 1} (${model}) failed:`,
        errObj?.status ?? 'no-status',
        errObj?.name ?? '',
        errObj?.message ?? error,
      );
      if (!isRetryableError(error) || attempt === attempts.length - 1) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError;
}

function formatGeminiError(error: unknown): {
  status: number;
  message: string;
  code: string;
} {
  const errObj = error as { name?: string; status?: number; message?: string };
  const status = typeof errObj?.status === 'number' ? errObj.status : 500;
  const rawMessage = errObj?.message ?? 'Unknown error generating backstory.';
  const upperMessage = rawMessage.toUpperCase();

  if (
    status === 400 ||
    status === 401 ||
    status === 403 ||
    upperMessage.includes('API_KEY_INVALID') ||
    upperMessage.includes('API KEY NOT VALID') ||
    upperMessage.includes('UNAUTHENTICATED') ||
    upperMessage.includes('PERMISSION_DENIED')
  ) {
    return {
      status: 403,
      code: 'AUTH_ERROR',
      message:
        'Your Gemini API key could not be authorized. Please add or check a valid free-tier GEMINI_API_KEY in Settings > Secrets.',
    };
  }

  if (status === 404 || upperMessage.includes('NOT_FOUND')) {
    return {
      status: 404,
      code: 'MODEL_NOT_FOUND',
      message:
        'The backstory model could not be found. Please try again in a moment.',
    };
  }

  if (status === 429 || upperMessage.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      code: 'RATE_LIMITED',
      message:
        'Backstory generation quota was temporarily exceeded. Please wait a moment or check your key in Settings > Secrets.',
    };
  }

  if (
    errObj?.name === 'AbortError' ||
    upperMessage.includes('ABORT') ||
    upperMessage.includes('TIMED OUT')
  ) {
    return {
      status: 504,
      code: 'TIMEOUT',
      message:
        'The archives took too long to respond. Please try again.',
    };
  }

  return {
    status: 502,
    code: `UPSTREAM_${status}`,
    message: 'Could not consult the archives right now. Please try again.',
  };
}

async function startServer() {
  const app = express();
  app.use(express.json());

  // Free-tier Gemini text generation endpoint using gemini-4-hydrogen.
  app.post('/api/backstory', async (req: Request, res: Response) => {
    const body = req.body as Partial<CharacterInput> & { variation?: unknown };
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const characterClass =
      typeof body?.characterClass === 'string' ? body.characterClass.trim() : '';
    const variation =
      typeof body?.variation === 'number' && Number.isFinite(body.variation)
        ? Math.floor(body.variation)
        : 0;

    if (!name || !characterClass || name.length > 80 || characterClass.length > 40) {
      res.status(400).json({ error: 'Valid character name and class are required.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'No Gemini API key is configured. Add a free-tier GEMINI_API_KEY in Settings > Secrets to generate backstories.',
      });
      return;
    }

    const prompt = buildBackstoryPrompt({ name, characterClass }, variation);

    try {
      const backstory = await generateBackstoryWithRetry(ai, prompt);
      if (!backstory) {
        res.status(502).json({
          error: 'The archives returned no backstory. Please try again.',
        });
        return;
      }

      res.json({ backstory });
    } catch (error) {
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*path', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
