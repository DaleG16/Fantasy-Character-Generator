/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';
import { AlertCircle, BookmarkCheck, Loader2, User, X } from 'lucide-react';

// Game data constants: 12 distinct prefixes and 12 distinct suffixes yield
// 144 unique name combinations without cross-pair collisions.
const NAME_PREFIXES: string[] = [
  'Ar',
  'Eld',
  'Thal',
  'Kor',
  'Syl',
  'Mor',
  'Vael',
  'Drak',
  'Ly',
  'Fen',
  'Zor',
  'Cael',
];

const NAME_SUFFIXES: string[] = [
  'andor',
  'wyn',
  'ithra',
  'gar',
  'elle',
  'dun',
  'mir',
  'orik',
  'vash',
  'thas',
  'is',
  'ric',
];

const CHARACTER_CLASSES: string[] = [
  'Mage',
  'Rogue',
  'Warrior',
  'Cleric',
  'Ranger',
  'Paladin',
  'Necromancer',
  'Bard',
  'Warlock',
  'Druid',
];

const TOTAL_NAME_COMBINATIONS = NAME_PREFIXES.length * NAME_SUFFIXES.length;
const DECK_STORAGE_KEY = 'fantasy-character-creator:deck';

export interface Character {
  name: string;
  characterClass: string;
}

export interface Stats {
  health: number;
  mana: number;
  strength: number;
}

export interface SavedCharacter {
  character: Character;
  stats: Stats;
  backstory?: string;
  portraitUrl?: string;
}

interface StatRanges {
  health: [number, number];
  mana: [number, number];
  strength: [number, number];
}

// Class-biased stat bounds within 50-100 Health and 20-80 Mana/Strength.
const CLASS_STAT_RANGES: Record<string, StatRanges> = {
  Mage: { health: [50, 75], mana: [55, 80], strength: [20, 42] },
  Rogue: { health: [60, 82], mana: [28, 52], strength: [45, 70] },
  Warrior: { health: [78, 100], mana: [20, 38], strength: [58, 80] },
  Cleric: { health: [68, 92], mana: [50, 76], strength: [32, 55] },
  Ranger: { health: [65, 88], mana: [32, 56], strength: [48, 72] },
  Paladin: { health: [76, 98], mana: [42, 66], strength: [52, 76] },
  Necromancer: { health: [52, 76], mana: [56, 80], strength: [22, 44] },
  Bard: { health: [58, 82], mana: [45, 72], strength: [30, 54] },
  Warlock: { health: [54, 78], mana: [54, 80], strength: [24, 48] },
  Druid: { health: [66, 90], mana: [48, 74], strength: [36, 60] },
};

const DEFAULT_STAT_RANGES: StatRanges = {
  health: [50, 100],
  mana: [20, 80],
  strength: [20, 80],
};

// Picks one random element from a non-empty array with uniform probability.
function getRandomItem<T>(items: T[]): T {
  const index = Math.floor(Math.random() * items.length);
  return items[index];
}

// Returns an inclusive random integer between min and max.
function randomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

// Combines a random prefix and suffix, regenerating whenever a candidate
// already exists in usedNames so every name in the session stays unique.
function generateName(usedNames: Set<string>): string {
  // Guard against an infinite loop if called with a full set.
  if (usedNames.size >= TOTAL_NAME_COMBINATIONS) {
    return `${getRandomItem(NAME_PREFIXES)}${getRandomItem(NAME_SUFFIXES)}`;
  }

  let candidate = '';
  do {
    candidate = `${getRandomItem(NAME_PREFIXES)}${getRandomItem(NAME_SUFFIXES)}`;
  } while (usedNames.has(candidate));

  return candidate;
}

// Builds a complete character by pairing a unique name with a random class.
function generateCharacter(usedNames: Set<string>): Character {
  return {
    name: generateName(usedNames),
    characterClass: getRandomItem(CHARACTER_CLASSES),
  };
}

// Generates Health, Mana, and Strength values weighted by character class.
function generateStats(characterClass: string): Stats {
  const ranges = CLASS_STAT_RANGES[characterClass] ?? DEFAULT_STAT_RANGES;
  return {
    health: randomInt(ranges.health[0], ranges.health[1]),
    mana: randomInt(ranges.mana[0], ranges.mana[1]),
    strength: randomInt(ranges.strength[0], ranges.strength[1]),
  };
}

// Loads any previously saved deck from localStorage on startup, validating
// the parsed shape so corrupted storage never breaks initial render.
function loadDeckFromStorage(): SavedCharacter[] {
  if (typeof window === 'undefined') {
    return [];
  }

  try {
    const raw = window.localStorage.getItem(DECK_STORAGE_KEY);
    if (!raw) {
      return [];
    }

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter((entry): entry is SavedCharacter => {
      if (!entry || typeof entry !== 'object') {
        return false;
      }
      const candidate = entry as Partial<SavedCharacter>;
      return (
        typeof candidate.character?.name === 'string' &&
        typeof candidate.character?.characterClass === 'string' &&
        typeof candidate.stats?.health === 'number' &&
        typeof candidate.stats?.mana === 'number' &&
        typeof candidate.stats?.strength === 'number'
      );
    });
  } catch {
    return [];
  }
}

// Persists the current deck snapshot to localStorage. If large portrait data URLs
// exhaust storage quota, retries saving without portrait images so character records persist.
function saveDeckToStorage(deck: SavedCharacter[]): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(DECK_STORAGE_KEY, JSON.stringify(deck));
  } catch {
    try {
      const compactDeck = deck.map(({ portraitUrl: _ignored, ...rest }) => rest);
      window.localStorage.setItem(DECK_STORAGE_KEY, JSON.stringify(compactDeck));
    } catch {
      // Ignore storage write errors in restricted browsing environments.
    }
  }
}

// Calls the server-side Gemini endpoint to craft a concise visual portrait prompt.
async function fetchCharacterPortraitPrompt(
  character: Character,
  variation: number,
): Promise<string> {
  const response = await fetch('/api/portrait-prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: character.name,
      characterClass: character.characterClass,
      variation,
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    portraitPrompt?: string;
    error?: string;
  };

  if (!response.ok || !payload.portraitPrompt) {
    throw new Error(
      payload.error ?? 'Failed to prepare portrait description.',
    );
  }

  return payload.portraitPrompt;
}

// Calls the backend Cloudflare Workers AI route to render the character portrait.
async function fetchGeneratedPortrait(
  prompt: string,
  character: Character,
  variation: number,
): Promise<string> {
  const response = await fetch('/api/generate-portrait', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt,
      name: character.name,
      characterClass: character.characterClass,
      variation,
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    imageUrl?: string;
    error?: string;
  };

  if (!response.ok || !payload.imageUrl) {
    throw new Error(
      payload.error ?? 'Failed to generate character portrait. Please try again.',
    );
  }

  return payload.imageUrl;
}

// Calls the backend backstory endpoint so Gemini text generation runs server-side.
async function fetchCharacterBackstory(
  character: Character,
  variation: number,
): Promise<string> {
  const response = await fetch('/api/backstory', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: character.name,
      characterClass: character.characterClass,
      variation,
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    backstory?: string;
    error?: string;
  };

  if (!response.ok || !payload.backstory) {
    throw new Error(
      payload.error ?? 'Failed to generate character backstory. Please try again.',
    );
  }

  return payload.backstory;
}

interface PlayerCardProps {
  character: Character | null;
  stats: Stats | null;
  fadeKey: number;
  portraitUrl: string | null;
  isPortraitLoading: boolean;
  portraitError: string | null;
  backstoryText: string | null;
  isBackstoryLoading: boolean;
  backstoryError: string | null;
}

function PlayerCard({
  character,
  stats,
  fadeKey,
  portraitUrl,
  isPortraitLoading,
  portraitError,
  backstoryText,
  isBackstoryLoading,
  backstoryError,
}: PlayerCardProps) {
  return (
    <section
      aria-live="polite"
      aria-label="Character Player Card"
      className="mt-7 w-full rounded-tl-lg rounded-tr-2xl rounded-bl-2xl rounded-br-lg alchemist-vellum border-2 border-[#c68b45]/55 p-5 sm:p-7 shadow-[0_20px_46px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(235,180,104,0.18),inset_0_0_26px_rgba(0,0,0,0.5)]"
    >
      {character && stats ? (
        <div key={fadeKey} className="animate-character-in flex flex-col items-center">
          {/* Top of card: Alchemical medallion portrait */}
          <div className="w-full max-w-[200px] sm:max-w-[228px] aspect-square rounded-full p-2 alchemist-medallion border border-[#d49b54]/60 flex items-center justify-center">
            <div className="relative h-full w-full rounded-full overflow-hidden bg-[#120d0a] border border-[#b87d3b]/45 shadow-[inset_0_6px_18px_rgba(0,0,0,0.85)] flex items-center justify-center">
              {portraitUrl ? (
                <img
                  src={portraitUrl}
                  alt={`Portrait of ${character.name} the ${character.characterClass}`}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover animate-character-in"
                />
              ) : (
                !isPortraitLoading && (
                  <div className="flex flex-col items-center justify-center gap-2 px-4 text-[#cbbba2]/80">
                    <User
                      className="h-10 w-10 sm:h-12 sm:w-12 text-[#c68b45]/45"
                      strokeWidth={1.25}
                      aria-hidden="true"
                    />
                    <span className="text-sm sm:text-base">No portrait yet</span>
                  </div>
                )
              )}

              {isPortraitLoading && (
                <div
                  role="status"
                  aria-live="polite"
                  className="absolute inset-0 bg-[#120c08]/85 backdrop-blur-[2px] flex flex-col items-center justify-center gap-2.5 px-4 text-[#f0b45e]"
                >
                  <Loader2
                    className="h-6 w-6 animate-spin text-[#e59246]"
                    aria-hidden="true"
                  />
                  <span className="text-sm sm:text-base font-medium tracking-wide">
                    Conjuring portrait...
                  </span>
                </div>
              )}
            </div>
          </div>

          {portraitError && (
            <div
              role="alert"
              className="mt-4 w-full rounded-lg bg-[#2a150f] border border-[#d97745]/50 px-4 py-2.5 text-left text-sm text-[#fbd3b8] flex items-start gap-2.5 shadow-[inset_0_1px_0_rgba(240,140,85,0.15)]"
            >
              <AlertCircle
                className="h-4 w-4 shrink-0 mt-0.5 text-[#f08c55]"
                aria-hidden="true"
              />
              <span>{portraitError}</span>
            </div>
          )}

          {/* Card header: Engraved Name and Class subtitle */}
          <div className="mt-5 w-full text-center">
            <span className="block text-xs font-medium tracking-[0.16em] text-[#cbb18c]">
              Name
            </span>
            <h2 className="mt-1 font-name-engraved text-2xl sm:text-3xl font-bold text-[#f7ecd8] tracking-[0.09em] [text-shadow:0_2px_6px_rgba(0,0,0,0.85)]">
              {character.name}
            </h2>
            <div className="mt-1.5 flex items-center justify-center gap-2 text-base sm:text-lg text-[#cbb18c]">
              <span>Class:</span>
              <span className="font-semibold text-[#e6b36b] tracking-wide">
                {character.characterClass}
              </span>
            </div>
          </div>

          <hr className="my-5 w-full border-t border-[#b87d3b]/30" />

          {/* Middle of card: Health, Mana, Strength stats block */}
          <div className="w-full space-y-3" aria-label="Character Stats">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm sm:text-base">
                <span className="font-medium text-[#d8c4a6]">Health</span>
                <span className="font-semibold text-[#f5e7d0] tabular-nums">
                  {stats.health}
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-[#120c08] border border-[#b87d3b]/35 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[linear-gradient(90deg,#8f3022_0%,#c94f38_100%)] transition-all duration-200"
                  style={{ width: `${stats.health}%` }}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm sm:text-base">
                <span className="font-medium text-[#d8c4a6]">Mana</span>
                <span className="font-semibold text-[#f5e7d0] tabular-nums">
                  {stats.mana}
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-[#120c08] border border-[#b87d3b]/35 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[linear-gradient(90deg,#2e5d6b_0%,#4e96a6_100%)] transition-all duration-200"
                  style={{ width: `${stats.mana}%` }}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm sm:text-base">
                <span className="font-medium text-[#d8c4a6]">Strength</span>
                <span className="font-semibold text-[#f5e7d0] tabular-nums">
                  {stats.strength}
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-[#120c08] border border-[#b87d3b]/35 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[linear-gradient(90deg,#8f5b22_0%,#d49142_100%)] transition-all duration-200"
                  style={{ width: `${stats.strength}%` }}
                />
              </div>
            </div>
          </div>

          <hr className="my-5 w-full border-t border-[#b87d3b]/30" />

          {/* Bottom of card: Flavor-text backstory footer */}
          <div className="relative w-full min-h-[76px] rounded-lg bg-[#150f0c]/65 border border-[#b87d3b]/25 px-4 py-3.5 flex items-center justify-center overflow-hidden">
            {backstoryText ? (
              <p
                key={backstoryText}
                className="animate-character-in text-left text-base leading-relaxed text-[#f2e6d3]"
              >
                {backstoryText}
              </p>
            ) : (
              !isBackstoryLoading && (
                <p className="text-sm sm:text-base text-[#cbbba2] italic">
                  This hero&apos;s past remains unwritten...
                </p>
              )
            )}

            {isBackstoryLoading && (
              <div
                role="status"
                aria-live="polite"
                className="absolute inset-0 bg-[#120c08]/85 backdrop-blur-[2px] flex items-center justify-center gap-2.5 px-4 text-[#f0b45e]"
              >
                <Loader2
                  className="h-5 w-5 animate-spin text-[#e59246] shrink-0"
                  aria-hidden="true"
                />
                <span className="text-sm sm:text-base font-medium tracking-wide">
                  Consulting the archives...
                </span>
              </div>
            )}
          </div>

          {backstoryError && (
            <div
              role="alert"
              className="mt-3 w-full rounded-lg bg-[#2a150f] border border-[#d97745]/50 px-4 py-2.5 text-left text-sm text-[#fbd3b8] flex items-start gap-2.5 shadow-[inset_0_1px_0_rgba(240,140,85,0.15)]"
            >
              <AlertCircle
                className="h-4 w-4 shrink-0 mt-0.5 text-[#f08c55]"
                aria-hidden="true"
              />
              <span>{backstoryError}</span>
            </div>
          )}
        </div>
      ) : (
        <div className="py-10 flex flex-col items-center justify-center gap-4 text-[#cbbba2]">
          <div className="w-24 h-24 rounded-full p-1.5 alchemist-medallion border border-[#d49b54]/45 flex items-center justify-center opacity-75">
            <div className="h-full w-full rounded-full bg-[#120d0a] border border-[#b87d3b]/35 flex items-center justify-center">
              <User
                className="h-10 w-10 text-[#c68b45]/45"
                strokeWidth={1.25}
                aria-hidden="true"
              />
            </div>
          </div>
          <p className="text-base sm:text-lg">
            Click the button to summon a hero.
          </p>
        </div>
      )}
    </section>
  );
}

export default function App() {
  const [character, setCharacter] = useState<Character | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [poolRefreshed, setPoolRefreshed] = useState(false);
  const [fadeKey, setFadeKey] = useState(0);

  // Separate portrait state so portrait loading/errors do not alter character data.
  const [portraitUrl, setPortraitUrl] = useState<string | null>(null);
  const [isPortraitLoading, setIsPortraitLoading] = useState(false);
  const [portraitError, setPortraitError] = useState<string | null>(null);

  // Separate backstory state so lore loading/errors do not alter character or portrait data.
  const [backstoryText, setBackstoryText] = useState<string | null>(null);
  const [isBackstoryLoading, setIsBackstoryLoading] = useState(false);
  const [backstoryError, setBackstoryError] = useState<string | null>(null);

  // Saved deck state loaded from localStorage on initial render.
  const [deck, setDeck] = useState<SavedCharacter[]>(() => loadDeckFromStorage());
  const [saveConfirmation, setSaveConfirmation] = useState(false);

  // Incremented on regenerate so the server cycles lighting/pose prompt variations.
  const portraitVariationRef = useRef(0);

  // Incremented on each backstory click so the server picks a fresh lore angle every time.
  const backstoryVariationRef = useRef(0);

  // Tracks the active request IDs so stale responses from a previous character are ignored.
  const portraitRequestIdRef = useRef(0);
  const portraitPromptRequestIdRef = useRef(0);
  const backstoryRequestIdRef = useRef(0);

  // Holds Gemini's concise visual portrait prompt generated alongside character details.
  const portraitPromptRef = useRef<string | null>(null);
  const portraitPromptPromiseRef = useRef<Promise<string | null> | null>(null);

  // Timer ref for resetting the brief "Saved!" confirmation badge.
  const saveConfirmTimerRef = useRef<number | null>(null);

  // Tracks all names generated in the current session without causing extra renders.
  const usedNamesRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    return () => {
      if (saveConfirmTimerRef.current !== null) {
        window.clearTimeout(saveConfirmTimerRef.current);
      }
    };
  }, []);

  function handleGenerateCharacter() {
    // Once all prefix+suffix combinations have been drawn, clear the history
    // and inform the user that the name pool was refreshed.
    if (usedNamesRef.current.size >= TOTAL_NAME_COMBINATIONS) {
      usedNamesRef.current.clear();
      setPoolRefreshed(true);
    } else {
      setPoolRefreshed(false);
    }

    const nextCharacter = generateCharacter(usedNamesRef.current);
    usedNamesRef.current.add(nextCharacter.name);

    setCharacter(nextCharacter);
    setStats(generateStats(nextCharacter.characterClass));
    setFadeKey((prev) => prev + 1);

    // Clear save confirmation feedback when moving to a brand-new character.
    if (saveConfirmTimerRef.current !== null) {
      window.clearTimeout(saveConfirmTimerRef.current);
      saveConfirmTimerRef.current = null;
    }
    setSaveConfirmation(false);

    // Clear the portrait whenever a new character is summoned because the old
    // artwork no longer matches the new character's name and class.
    portraitRequestIdRef.current += 1;
    portraitVariationRef.current = 0;
    setPortraitUrl(null);
    setPortraitError(null);
    setIsPortraitLoading(false);

    // Have Gemini generate a concise visual portrait prompt alongside the new character details.
    const promptRequestId = ++portraitPromptRequestIdRef.current;
    portraitPromptRef.current = null;
    portraitPromptPromiseRef.current = fetchCharacterPortraitPrompt(nextCharacter, 0)
      .then((prompt) => {
        if (portraitPromptRequestIdRef.current === promptRequestId) {
          portraitPromptRef.current = prompt;
        }
        return prompt;
      })
      .catch(() => null);

    // Clear the backstory whenever a new character is summoned because the old
    // origin lore no longer matches the new character's name and class.
    backstoryRequestIdRef.current += 1;
    backstoryVariationRef.current = 0;
    setBackstoryText(null);
    setBackstoryError(null);
    setIsBackstoryLoading(false);
  }

  async function requestPortrait(targetCharacter: Character, variation: number) {
    const requestId = ++portraitRequestIdRef.current;
    setIsPortraitLoading(true);
    setPortraitError(null);

    try {
      let promptToUse: string | null = null;

      if (variation === 0) {
        if (portraitPromptRef.current) {
          promptToUse = portraitPromptRef.current;
        } else if (portraitPromptPromiseRef.current) {
          promptToUse = await portraitPromptPromiseRef.current;
        }
      }

      if (!promptToUse) {
        promptToUse = await fetchCharacterPortraitPrompt(targetCharacter, variation);
        if (portraitRequestIdRef.current !== requestId) {
          return;
        }
        portraitPromptRef.current = promptToUse;
      }

      const nextUrl = await fetchGeneratedPortrait(
        promptToUse,
        targetCharacter,
        variation,
      );
      if (portraitRequestIdRef.current !== requestId) {
        return;
      }
      setPortraitUrl(nextUrl);
    } catch (error) {
      if (portraitRequestIdRef.current !== requestId) {
        return;
      }
      // Keep the previous portrait visible if one already exists when an error occurs.
      const message =
        error instanceof Error
          ? error.message
          : 'Could not generate portrait. Please try again.';
      setPortraitError(message);
    } finally {
      if (portraitRequestIdRef.current === requestId) {
        setIsPortraitLoading(false);
      }
    }
  }

  function handleGeneratePortrait() {
    if (!character || isPortraitLoading) {
      return;
    }
    portraitVariationRef.current = 0;
    void requestPortrait(character, portraitVariationRef.current);
  }

  function handleRegeneratePortrait() {
    if (!character || !portraitUrl || isPortraitLoading) {
      return;
    }
    // Advance the variation seed so regeneration selects a different pose/lighting prompt.
    portraitVariationRef.current += 1;
    void requestPortrait(character, portraitVariationRef.current);
  }

  async function handleGenerateBackstory() {
    if (!character || isBackstoryLoading) {
      return;
    }

    const requestId = ++backstoryRequestIdRef.current;
    const variation = backstoryVariationRef.current++;
    setIsBackstoryLoading(true);
    setBackstoryError(null);

    try {
      const nextBackstory = await fetchCharacterBackstory(character, variation);
      if (backstoryRequestIdRef.current !== requestId) {
        return;
      }
      setBackstoryText(nextBackstory);
    } catch (error) {
      if (backstoryRequestIdRef.current !== requestId) {
        return;
      }
      // Keep the previous backstory visible if one already exists when an error occurs.
      const message =
        error instanceof Error
          ? error.message
          : 'Could not generate backstory. Please try again.';
      setBackstoryError(message);
    } finally {
      if (backstoryRequestIdRef.current === requestId) {
        setIsBackstoryLoading(false);
      }
    }
  }

  function handleSaveToDeck() {
    if (!character || !stats) {
      return;
    }

    // Prevent exact duplicate saves by checking unique character name in the deck.
    const alreadyExists = deck.some(
      (entry) => entry.character.name === character.name,
    );
    if (alreadyExists) {
      return;
    }

    const snapshot: SavedCharacter = {
      character,
      stats,
      ...(backstoryText ? { backstory: backstoryText } : {}),
      ...(portraitUrl ? { portraitUrl } : {}),
    };

    const nextDeck = [snapshot, ...deck];
    setDeck(nextDeck);
    saveDeckToStorage(nextDeck);

    if (saveConfirmTimerRef.current !== null) {
      window.clearTimeout(saveConfirmTimerRef.current);
    }
    setSaveConfirmation(true);
    saveConfirmTimerRef.current = window.setTimeout(() => {
      setSaveConfirmation(false);
      saveConfirmTimerRef.current = null;
    }, 2000);
  }

  function handleRemoveFromDeck(characterName: string) {
    const nextDeck = deck.filter(
      (entry) => entry.character.name !== characterName,
    );
    setDeck(nextDeck);
    saveDeckToStorage(nextDeck);
  }

  const isCurrentCharacterSaved = Boolean(
    character && deck.some((entry) => entry.character.name === character.name),
  );
  const canGenerateBackstory = Boolean(character) && !isBackstoryLoading;
  const canGeneratePortrait = Boolean(character) && !isPortraitLoading;
  const canRegeneratePortrait =
    Boolean(character && portraitUrl) && !isPortraitLoading;
  const canSaveToDeck = Boolean(character && stats) && !isCurrentCharacterSaved;

  return (
    <main className="relative min-h-screen w-full alchemist-backdrop px-4 py-10 sm:py-14 flex flex-col items-center overflow-x-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 alchemist-grain opacity-75"
      />

      <div className="relative z-10 w-full max-w-xl rounded-2xl bg-[#18120e]/92 border border-[#b87d3b]/35 px-5 py-8 sm:p-9 shadow-[0_28px_70px_rgba(0,0,0,0.8),inset_0_1px_0_rgba(235,180,104,0.14),inset_0_0_32px_rgba(0,0,0,0.65)] flex flex-col items-center text-center">
        <header className="mb-7">
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-wide text-[#e8ba75] [text-shadow:0_2px_8px_rgba(0,0,0,0.75)] [text-wrap:balance]">
            Fantasy Character Creator
          </h1>
          <p className="mt-2.5 text-base sm:text-lg text-[#cbbba2]">
            Summon a unique hero for your next adventure.
          </p>
        </header>

        <button
          type="button"
          onClick={handleGenerateCharacter}
          className="min-h-[44px] px-7 py-3 rounded-lg bg-[linear-gradient(180deg,#8d3726_0%,#662015_100%)] border border-[#d69650]/70 text-[#fbf0dc] font-display font-semibold text-sm sm:text-base tracking-wider whitespace-nowrap shrink-0 shadow-[0_6px_18px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,214,158,0.28)] hover:bg-[linear-gradient(180deg,#a4422e_0%,#752619_100%)] hover:border-[#ebae66] hover:shadow-[0_0_22px_rgba(222,122,52,0.34),0_6px_18px_rgba(0,0,0,0.65)] active:translate-y-[1px] active:shadow-[inset_0_3px_8px_rgba(0,0,0,0.7)] transition duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f0be74] focus-visible:ring-offset-2 focus-visible:ring-offset-[#18120e]"
        >
          Generate Character
        </button>

        {poolRefreshed && (
          <p
            role="status"
            className="mt-4 text-sm sm:text-base text-[#e8ba75]"
          >
            All {TOTAL_NAME_COMBINATIONS} name combinations were used — the name pool was refreshed.
          </p>
        )}

        <PlayerCard
          character={character}
          stats={stats}
          fadeKey={fadeKey}
          portraitUrl={portraitUrl}
          isPortraitLoading={isPortraitLoading}
          portraitError={portraitError}
          backstoryText={backstoryText}
          isBackstoryLoading={isBackstoryLoading}
          backstoryError={backstoryError}
        />

        {/* Workbench controls panel directly below the player card */}
        <div
          aria-label="Character Actions"
          className="mt-6 w-full grid grid-cols-1 sm:grid-cols-2 gap-3"
        >
          <button
            type="button"
            onClick={handleGeneratePortrait}
            disabled={!canGeneratePortrait}
            className="min-h-[44px] px-4 py-2.5 rounded-lg bg-[linear-gradient(180deg,#38281c_0%,#241912_100%)] border border-[#c68b45]/60 text-[#f1d19e] font-medium text-base tracking-wide whitespace-nowrap shrink-0 shadow-[0_4px_12px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(240,190,120,0.2)] hover:bg-[linear-gradient(180deg,#473323_0%,#2e2017_100%)] hover:border-[#e6b36b] hover:shadow-[0_0_16px_rgba(218,142,58,0.28),0_4px_12px_rgba(0,0,0,0.55)] active:translate-y-[1px] active:shadow-[inset_0_2px_6px_rgba(0,0,0,0.65)] transition duration-150 cursor-pointer disabled:opacity-40 disabled:saturate-50 disabled:cursor-not-allowed disabled:hover:bg-[linear-gradient(180deg,#38281c_0%,#241912_100%)] disabled:hover:border-[#c68b45]/60 disabled:hover:shadow-[0_4px_12px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(240,190,120,0.2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f0be74] focus-visible:ring-offset-2 focus-visible:ring-offset-[#18120e]"
          >
            Generate Portrait
          </button>

          <button
            type="button"
            onClick={handleRegeneratePortrait}
            disabled={!canRegeneratePortrait}
            className="min-h-[44px] px-4 py-2.5 rounded-lg bg-[linear-gradient(180deg,#271c14_0%,#19120d_100%)] border border-[#b87d3b]/45 text-[#e8d9c0] font-medium text-base tracking-wide whitespace-nowrap shrink-0 shadow-[0_4px_12px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(230,178,108,0.12)] hover:bg-[linear-gradient(180deg,#35261b_0%,#221811_100%)] hover:border-[#d99d56] hover:shadow-[0_0_16px_rgba(218,142,58,0.22),0_4px_12px_rgba(0,0,0,0.5)] active:translate-y-[1px] active:shadow-[inset_0_2px_6px_rgba(0,0,0,0.65)] transition duration-150 cursor-pointer disabled:opacity-40 disabled:saturate-50 disabled:cursor-not-allowed disabled:hover:bg-[linear-gradient(180deg,#271c14_0%,#19120d_100%)] disabled:hover:border-[#b87d3b]/45 disabled:hover:shadow-[0_4px_12px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(230,178,108,0.12)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f0be74] focus-visible:ring-offset-2 focus-visible:ring-offset-[#18120e]"
          >
            Regenerate Portrait
          </button>

          <button
            type="button"
            onClick={handleGenerateBackstory}
            disabled={!canGenerateBackstory}
            className="min-h-[44px] px-4 py-2.5 rounded-lg bg-[linear-gradient(180deg,#38281c_0%,#241912_100%)] border border-[#c68b45]/60 text-[#f1d19e] font-medium text-base tracking-wide whitespace-nowrap shrink-0 shadow-[0_4px_12px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(240,190,120,0.2)] hover:bg-[linear-gradient(180deg,#473323_0%,#2e2017_100%)] hover:border-[#e6b36b] hover:shadow-[0_0_16px_rgba(218,142,58,0.28),0_4px_12px_rgba(0,0,0,0.55)] active:translate-y-[1px] active:shadow-[inset_0_2px_6px_rgba(0,0,0,0.65)] transition duration-150 cursor-pointer disabled:opacity-40 disabled:saturate-50 disabled:cursor-not-allowed disabled:hover:bg-[linear-gradient(180deg,#38281c_0%,#241912_100%)] disabled:hover:border-[#c68b45]/60 disabled:hover:shadow-[0_4px_12px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(240,190,120,0.2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f0be74] focus-visible:ring-offset-2 focus-visible:ring-offset-[#18120e]"
          >
            Generate Backstory
          </button>

          <button
            type="button"
            onClick={handleSaveToDeck}
            disabled={!canSaveToDeck}
            className="min-h-[44px] px-4 py-2.5 rounded-lg bg-[linear-gradient(180deg,#4e351d_0%,#322010_100%)] border border-[#d49b54]/65 text-[#f7e3bd] font-medium text-base tracking-wide whitespace-nowrap shrink-0 flex items-center justify-center gap-2 shadow-[0_4px_12px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(245,204,138,0.25)] hover:bg-[linear-gradient(180deg,#614223_0%,#3f2814_100%)] hover:border-[#f0be74] hover:shadow-[0_0_16px_rgba(224,154,68,0.32),0_4px_12px_rgba(0,0,0,0.55)] active:translate-y-[1px] active:shadow-[inset_0_2px_6px_rgba(0,0,0,0.65)] transition duration-150 cursor-pointer disabled:opacity-45 disabled:saturate-75 disabled:cursor-not-allowed disabled:hover:bg-[linear-gradient(180deg,#4e351d_0%,#322010_100%)] disabled:hover:border-[#d49b54]/65 disabled:hover:shadow-[0_4px_12px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(245,204,138,0.25)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f0be74] focus-visible:ring-offset-2 focus-visible:ring-offset-[#18120e]"
          >
            {saveConfirmation ? (
              <>
                <BookmarkCheck className="h-4 w-4 text-[#f0be74]" aria-hidden="true" />
                <span>Saved!</span>
              </>
            ) : isCurrentCharacterSaved ? (
              <>
                <BookmarkCheck className="h-4 w-4 text-[#d49b54]" aria-hidden="true" />
                <span>Saved in Deck</span>
              </>
            ) : (
              <span>Save to Deck</span>
            )}
          </button>
        </div>
      </div>

      {/* My Deck section below the main workbench */}
      <section
        aria-label="My Deck"
        className="relative z-10 mt-8 w-full max-w-3xl rounded-2xl bg-[#18120e]/88 border border-[#b87d3b]/30 px-5 py-7 sm:p-8 shadow-[0_20px_50px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(235,180,104,0.1)]"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-[#b87d3b]/25">
          <h2 className="font-display text-2xl font-bold tracking-wide text-[#e8ba75]">
            My Deck
          </h2>
          <span className="text-sm sm:text-base text-[#cbb18c] tabular-nums">
            {deck.length} {deck.length === 1 ? 'hero' : 'heroes'} saved
          </span>
        </div>

        {deck.length === 0 ? (
          <p className="py-8 text-center text-base text-[#cbbba2] italic">
            No heroes saved yet. Summon a character and click Save to Deck to build your roster.
          </p>
        ) : (
          <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
            {deck.map((entry) => (
              <article
                key={entry.character.name}
                className="relative rounded-tl-md rounded-tr-xl rounded-bl-xl rounded-br-md alchemist-vellum border border-[#b87d3b]/45 p-4 sm:p-5 shadow-[0_10px_24px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(235,180,104,0.12)] flex flex-col justify-between gap-3.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="h-14 w-14 shrink-0 rounded-full p-1 alchemist-medallion border border-[#d49b54]/50 flex items-center justify-center">
                      <div className="h-full w-full rounded-full overflow-hidden bg-[#120d0a] border border-[#b87d3b]/40 flex items-center justify-center">
                        {entry.portraitUrl ? (
                          <img
                            src={entry.portraitUrl}
                            alt={`Portrait of ${entry.character.name}`}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <User
                            className="h-6 w-6 text-[#c68b45]/50"
                            strokeWidth={1.35}
                            aria-hidden="true"
                          />
                        )}
                      </div>
                    </div>

                    <div className="min-w-0 text-left">
                      <h3 className="font-name-engraved text-lg font-bold text-[#f7ecd8] tracking-[0.06em] truncate">
                        {entry.character.name}
                      </h3>
                      <p className="text-sm sm:text-base font-medium text-[#e6b36b] truncate">
                        {entry.character.characterClass}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleRemoveFromDeck(entry.character.name)}
                    aria-label={`Remove ${entry.character.name} from deck`}
                    className="h-9 w-9 shrink-0 rounded-lg bg-[#231811] border border-[#b87d3b]/40 text-[#cbb18c] flex items-center justify-center hover:bg-[#3a1d14] hover:border-[#d97745]/70 hover:text-[#fbd3b8] active:translate-y-[1px] transition duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f0be74]"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2.5 border-t border-[#b87d3b]/25 text-center">
                  <div className="rounded bg-[#140e0b]/70 border border-[#b87d3b]/20 px-2 py-1.5">
                    <span className="block text-xs text-[#cbb18c]">Health</span>
                    <span className="text-sm sm:text-base font-semibold text-[#f5e7d0] tabular-nums">
                      {entry.stats.health}
                    </span>
                  </div>
                  <div className="rounded bg-[#140e0b]/70 border border-[#b87d3b]/20 px-2 py-1.5">
                    <span className="block text-xs text-[#cbb18c]">Mana</span>
                    <span className="text-sm sm:text-base font-semibold text-[#f5e7d0] tabular-nums">
                      {entry.stats.mana}
                    </span>
                  </div>
                  <div className="rounded bg-[#140e0b]/70 border border-[#b87d3b]/20 px-2 py-1.5">
                    <span className="block text-xs text-[#cbb18c]">Strength</span>
                    <span className="text-sm sm:text-base font-semibold text-[#f5e7d0] tabular-nums">
                      {entry.stats.strength}
                    </span>
                  </div>
                </div>

                {entry.backstory && (
                  <p className="text-left text-sm leading-snug text-[#d8c8b0] line-clamp-2 border-t border-[#b87d3b]/20 pt-2.5">
                    {entry.backstory}
                  </p>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
