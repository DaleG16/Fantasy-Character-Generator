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

const CLASS_VISUAL_HINTS: Record<string, string> = {
  Mage: 'flowing arcane robes, glowing runic staff, swirling spell embers',
  Rogue: 'dark fitted leather armor, shadowed cowl hood, twin curved daggers',
  Warrior: 'battle-worn steel plate armor, fur-trimmed pauldrons, heavy broadsword',
  Cleric: 'gilded ceremonial vestments, sun-emblem tabard, radiant golden mace',
  Ranger: 'weathered forest cloak, studded leather jerkin, carved recurve bow',
  Paladin: 'gleaming silver-and-gold plate armor, sacred tabard, ornate warhammer',
  Necromancer: 'obsidian robes with bone talismans, skull-crowned staff, pale spectral mist',
  Bard: 'embroidered velvet doublet, feathered cap, ornate wooden lute',
  Warlock: 'dark high-collared mantle, floating glowing eldritch sigils, pact tome',
  Druid: 'moss-and-bark layered tunic, antlered mantle, gnarled staff blooming with leaves',
};

const PORTRAIT_VARIATION_HINTS: string[] = [
  'three-quarter bust pose, warm torchlight rim lighting, confident expression',
  'front-facing heroic bust pose, cool moonlight highlights, fierce determined gaze',
  'angled stance, dramatic violet and gold backlight, wind-swept cloak',
  'slight profile turn, crisp chiaroscuro key light, calm stoic expression',
  'dynamic low-angle bust framing, drifting glowing embers, intense focus',
];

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

export function buildFallbackPortraitPrompt(
  character: CharacterInput,
  variationIndex = 0,
): string {
  const gear =
    CLASS_VISUAL_HINTS[character.characterClass] ??
    'ornate fantasy adventurer attire and class weapon';
  const lighting =
    PORTRAIT_VARIATION_HINTS[
      Math.abs(variationIndex) % PORTRAIT_VARIATION_HINTS.length
    ];
  return `Digital fantasy character portrait of ${character.name}, a ${character.characterClass}, wearing ${gear}, ${lighting}, dark atmospheric studio background, painterly detail, no text`;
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

async function generateGeminiTextWithRetry(
  ai: GoogleGenAI,
  prompt: string,
  systemInstruction: string,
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
          systemInstruction,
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
        `[gemini] attempt ${attempt + 1} (${model}) failed:`,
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
      message:
        'Your Gemini API key could not be authorized. Please add or check a valid free-tier GEMINI_API_KEY in Settings > Secrets.',
    };
  }

  if (status === 404 || upperMessage.includes('NOT_FOUND')) {
    return {
      status: 404,
      message:
        'The backstory model could not be found. Please try again in a moment.',
    };
  }

  if (status === 429 || upperMessage.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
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
      message: 'The archives took too long to respond. Please try again.',
    };
  }

  return {
    status: 502,
    message: 'Could not consult the archives right now. Please try again.',
  };
}

async function generatePortraitPromptText(
  character: CharacterInput,
  variation: number,
): Promise<string> {
  const fallback = buildFallbackPortraitPrompt(character, variation);
  const ai = getGeminiClient();
  if (!ai) {
    return fallback;
  }

  const lightingHint =
    PORTRAIT_VARIATION_HINTS[
      Math.abs(variation) % PORTRAIT_VARIATION_HINTS.length
    ];
  const prompt = [
    `Create a concise visual image generation prompt for a fantasy RPG character named ${character.name}, class: ${character.characterClass}.`,
    `Include distinctive facial appearance, class-appropriate outfit and gear, ${lightingHint}, and digital fantasy character portrait style.`,
    'Keep it to one vivid sentence under 55 words. Include "no text, centered bust portrait".',
  ].join(' ');

  try {
    const generated = await generateGeminiTextWithRetry(
      ai,
      prompt,
      'You write concise, vivid image-generation prompts for digital fantasy RPG character portraits. Return only the single plain-text prompt with no quotes, labels, or markdown.',
    );
    if (generated && generated.length >= 12) {
      return generated.replace(/^["']|["']$/g, '').slice(0, 500);
    }
  } catch (error) {
    console.warn('[portrait-prompt] Falling back to template prompt:', error);
  }

  return fallback;
}

async function startServer() {
  const app = express();
  app.use(express.json());

  // Generates a concise visual portrait prompt with Gemini alongside character details.
  app.post('/api/portrait-prompt', async (req: Request, res: Response) => {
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

    const portraitPrompt = await generatePortraitPromptText(
      { name, characterClass },
      variation,
    );
    res.json({ portraitPrompt });
  });

  // Server-side Cloudflare Workers AI route using @cf/black-forest-labs/flux-1-schnell.
  app.post('/api/generate-portrait', async (req: Request, res: Response) => {
    const body = req.body as {
      prompt?: unknown;
      name?: unknown;
      characterClass?: unknown;
      variation?: unknown;
    };

    const rawPrompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const characterClass =
      typeof body?.characterClass === 'string' ? body.characterClass.trim() : '';
    const variation =
      typeof body?.variation === 'number' && Number.isFinite(body.variation)
        ? Math.floor(body.variation)
        : 0;

    let portraitPrompt = rawPrompt.slice(0, 600);
    if (!portraitPrompt) {
      if (!name || !characterClass || name.length > 80 || characterClass.length > 40) {
        res.status(400).json({
          error: 'A portrait prompt or valid character name and class are required.',
        });
        return;
      }
      portraitPrompt = await generatePortraitPromptText(
        { name, characterClass },
        variation,
      );
    }

    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
    const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();

    if (!accountId || !apiToken) {
      res.status(503).json({
        error:
          'Cloudflare Workers AI credentials are missing. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Settings > Secrets to generate portraits.',
      });
      return;
    }

    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(accountId)) {
      res.status(500).json({
        error:
          'CLOUDFLARE_ACCOUNT_ID format is invalid. Please check it in Settings > Secrets.',
      });
      return;
    }

    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/black-forest-labs/flux-1-schnell`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);

    try {
      const cfResponse = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          prompt: portraitPrompt,
          steps: 4,
        }),
        signal: controller.signal,
      });

      const data = (await cfResponse.json().catch(() => null)) as {
        success?: boolean;
        result?: { image?: string };
        errors?: Array<{ message?: string }>;
      } | null;

      if (!cfResponse.ok) {
        if (cfResponse.status === 401 || cfResponse.status === 403) {
          res.status(403).json({
            error:
              'Cloudflare Workers AI authorization failed. Check CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Settings > Secrets.',
          });
          return;
        }
        if (cfResponse.status === 429) {
          res.status(429).json({
            error:
              'Cloudflare Workers AI rate limit reached. Please wait a moment and try again.',
          });
          return;
        }
        const upstreamError = data?.errors?.[0]?.message;
        res.status(502).json({
          error: upstreamError
            ? `Portrait generation failed: ${upstreamError}`
            : 'Could not generate portrait via Cloudflare Workers AI. Please try again.',
        });
        return;
      }

      const base64Image = data?.result?.image;
      if (typeof base64Image !== 'string' || base64Image.length === 0) {
        res.status(502).json({
          error: 'Cloudflare Workers AI returned no portrait image. Please try again.',
        });
        return;
      }

      res.json({
        imageUrl: `data:image/jpeg;base64,${base64Image}`,
      });
    } catch (error) {
      const errObj = error as { name?: string; message?: string };
      if (errObj?.name === 'AbortError') {
        res.status(504).json({
          error: 'Portrait generation timed out. Please try again.',
        });
        return;
      }
      console.error('[generate-portrait] Cloudflare request failed:', error);
      res.status(502).json({
        error: 'Could not reach Cloudflare Workers AI. Please try again.',
      });
    } finally {
      clearTimeout(timer);
    }
  });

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
      const backstory = await generateGeminiTextWithRetry(
        ai,
        prompt,
        'You are a concise dark-fantasy archivist. Respond with exactly one to two evocative sentences of character origin lore, with no title or extra commentary.',
      );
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
