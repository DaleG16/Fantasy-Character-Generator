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

// Class-specific visual gear and silhouette cues so every portrait matches its RPG class.
const CLASS_VISUAL_DETAILS: Record<string, string> = {
  Mage: 'flowing arcane robes, glowing runic staff, swirling spell embers around one hand',
  Rogue: 'dark fitted leather armor, shadowed cowl hood, twin curved daggers',
  Warrior: 'battle-worn steel plate armor, fur-trimmed pauldrons, heavy broadsword over the shoulder',
  Cleric: 'gilded ceremonial vestments, sun-emblem tabard, radiant golden mace',
  Ranger: 'weathered forest cloak, studded leather jerkin, carved recurve bow and quiver',
  Paladin: 'gleaming silver-and-gold plate armor, sacred tabard, ornate warhammer',
  Necromancer: 'tattered obsidian robes trimmed with bone talismans, skull-crowned staff, pale spectral mist',
  Bard: 'embroidered velvet doublet, feathered cap, ornate wooden lute slung across the chest',
  Warlock: 'dark high-collared mantle, glowing eldritch sigils floating near the palm, pact tome',
  Druid: 'moss-and-bark layered tunic, antlered mantle, gnarled wooden staff blooming with leaves',
};

// Visual variations cycled on regeneration so repeated requests for the same
// character produce noticeably different compositions, lighting, and expressions.
const PORTRAIT_STYLE_VARIATIONS: string[] = [
  'three-quarter bust pose, warm torchlight rim lighting, confident half-smile',
  'front-facing heroic bust pose, cool moonlight highlights from above, fierce determined gaze',
  'angled action stance from chest up, dramatic violet and gold backlight, wind-swept cloak',
  'slight profile turn looking toward the viewer, crisp studio key light, calm stoic expression',
  'dynamic low-angle bust framing, glowing magical embers drifting in the air, intense focus',
];

// Builds a stylized cartoon / video game concept art portrait prompt for the character.
export function buildPortraitPrompt(
  character: CharacterInput,
  variationIndex = 0,
): string {
  const classGear =
    CLASS_VISUAL_DETAILS[character.characterClass] ??
    'distinctive fantasy adventurer attire and class weapon';
  const variation =
    PORTRAIT_STYLE_VARIATIONS[
      Math.abs(variationIndex) % PORTRAIT_STYLE_VARIATIONS.length
    ];

  return [
    `Cartoon / video game concept art style character portrait of a fantasy ${character.characterClass} named ${character.name}.`,
    `Wearing ${classGear}.`,
    `Half-body bust framing, centered composition, ${variation}.`,
    'Clean dark atmospheric studio background with subtle depth, crisp outlines, vibrant painted shading.',
    'Do not include any text, letters, names, borders, or watermarks in the image.',
  ].join(' ');
}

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

function formatGeminiError(
  error: unknown,
  feature: 'portrait' | 'backstory' = 'portrait',
): { status: number; message: string } {
  const errObj = error as { status?: number; message?: string };
  const status = typeof errObj?.status === 'number' ? errObj.status : 500;
  const rawMessage = errObj?.message ?? `Unknown error generating ${feature}.`;

  if (
    status === 400 ||
    status === 403 ||
    rawMessage.includes('API_KEY_INVALID') ||
    rawMessage.includes('PERMISSION_DENIED')
  ) {
    return {
      status: 403,
      message:
        `Your Gemini API key could not be authorized for ${feature} generation. Please check or select a valid key in Settings > Secrets.`,
    };
  }

  if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message:
        feature === 'portrait'
          ? 'Image generation quota was exceeded or requires a billing-enabled API key. Select a paid API key in Settings > Secrets to generate portraits.'
          : 'Backstory generation quota was temporarily exceeded. Please wait a moment or check your key in Settings > Secrets.',
    };
  }

  return {
    status: 502,
    message:
      feature === 'portrait'
        ? 'Could not conjure a portrait right now. Please try again.'
        : 'Could not consult the archives right now. Please try again.',
  };
}

async function startServer() {
  const app = express();
  app.use(express.json());

  app.post('/api/portrait', async (req: Request, res: Response) => {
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
          'No Gemini API key is configured. Add a billing-enabled GEMINI_API_KEY in Settings > Secrets to generate portraits.',
      });
      return;
    }

    const prompt = buildPortraitPrompt({ name, characterClass }, variation);

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite-image',
        contents: {
          parts: [{ text: prompt }],
        },
        config: {
          imageConfig: {
            aspectRatio: '1:1',
          },
        },
      });

      const parts = response.candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        if (part.inlineData?.data) {
          const mimeType = part.inlineData.mimeType ?? 'image/png';
          res.json({
            imageUrl: `data:${mimeType};base64,${part.inlineData.data}`,
          });
          return;
        }
      }

      res.status(502).json({
        error: 'The portrait generator returned no image. Please try again.',
      });
    } catch (error) {
      const formatted = formatGeminiError(error, 'portrait');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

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
          'No Gemini API key is configured. Add a GEMINI_API_KEY in Settings > Secrets to generate backstories.',
      });
      return;
    }

    const prompt = buildBackstoryPrompt({ name, characterClass }, variation);

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'You are a concise dark-fantasy archivist. Respond with exactly one to two evocative sentences of character origin lore, with no title or extra commentary.',
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
        },
      });

      const backstory = response.text?.trim();
      if (!backstory) {
        res.status(502).json({
          error: 'The archives returned no backstory. Please try again.',
        });
        return;
      }

      res.json({ backstory });
    } catch (error) {
      const formatted = formatGeminiError(error, 'backstory');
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
