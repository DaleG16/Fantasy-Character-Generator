# Fantasy Character Creator

A full-stack RPG character generator that pairs procedural hero crafting and **Google Gemini** lore & visual prompt engineering with **Cloudflare Workers AI** (`@cf/black-forest-labs/flux-1-schnell`) for real-time portrait synthesis.

![License: MIT](https://img.shields.io/badge/License-MIT-d49b54.svg)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5%2B-3178C6?logo=typescript&logoColor=white)
![Gemini API](https://img.shields.io/badge/Google%20Gemini-API-4285F4?logo=googlegemini&logoColor=white)
![Cloudflare Workers AI](https://img.shields.io/badge/Cloudflare-Workers%20AI-F38020?logo=cloudflare&logoColor=white)

---

## Overview & Preview

**Fantasy-Character-Generator** (by **Dale Chris Menezes**) is an interactive single-page RPG character workbench styled after a candlelit alchemist's deck. With one click, it summons a hero with a session-unique name, one of 10 classic RPG classes, and class-weighted `Health`, `Mana`, and `Strength` attributes—while **Google Gemini** generates concise visual portrait prompts and atmospheric origin stories, and **Cloudflare Workers AI** (`@cf/black-forest-labs/flux-1-schnell`) renders custom character portraits in real time.

### Landing Page
![App Screenshot](images/Landing_Page.png)

### Character Generation
![Character_Generation](images/Potrait_Generation.png)

### Backstory Generation
![Backstory_Generation](images/Backstory_Generation.png)

### Deck saved
![Saved Deck](images/Deck_Saved.png)

---

## Key Features

- **Class-Themed Character & Attribute Generation**: Draws from 144 unique name combinations (12 prefixes × 12 suffixes with automatic pool refresh), 10 RPG classes (*Mage, Rogue, Warrior, Cleric, Ranger, Paladin, Necromancer, Bard, Warlock, Druid*), and class-biased `Health`, `Mana`, and `Strength` stat ranges.
- **AI Backstory Writing (`/api/backstory`)**: Uses Google Gemini (`gemini-4-hydrogen` with automatic `gemini-3.1-flash-lite` fallback) to craft 1–2 sentence, third-person origin stories tailored to each class's tone and rotating narrative hooks.
- **Gemini Visual Prompt Engineering (`/api/portrait-prompt`)**: Automatically composes a concise, class-aware visual prompt (appearance, outfit/gear, lighting, and digital fantasy portrait style) alongside summoned character details.
- **Real-Time FLUX.1-schnell Portrait Generation (`/api/generate-portrait`)**: Calls Cloudflare Workers AI's `@cf/black-forest-labs/flux-1-schnell` model (`steps: 4`) and streams back a Base64-encoded JPEG (`data:image/jpeg;base64,...`) rendered inside the character medallion with a loading state.
- **Variation-Driven Portrait Regeneration**: **Regenerate Portrait** cycles through distinct pose, lighting, and framing variations to generate fresh portrait prompts and renders for the active hero.
- **Persistent Hero Deck (`My Deck`)**: Save generated heroes—including stats, backstory, and portrait—to browser `localStorage` (with automatic storage-quota compaction fallback) and remove entries anytime.

---

## System Architecture & Tech Stack

```text
┌─────────────────────────────┐        POST /api/portrait-prompt        ┌──────────────────────────────────┐
│   React 19 + Vite + Tailwind│ ──────────────────────────────────────▶ │  Express Backend (server.ts)     │
│   Frontend (src/App.tsx)    │        POST /api/backstory              │  • GEMINI_API_KEY                │
│                             │ ──────────────────────────────────────▶ │  • CLOUDFLARE_ACCOUNT_ID         │
│   • Character & Stat Engine │        POST /api/generate-portrait      │  • CLOUDFLARE_API_TOKEN          │
│   • My Deck (localStorage)  │ ──────────────────────────────────────▶ └───────────┬─────────────┬────────┘
└─────────────────────────────┘                                                     │             │
                                                        @google/genai               │             │ REST API (Bearer Auth)
                                                        (gemini-4-hydrogen)         ▼             ▼
                                                                           Google Gemini   Cloudflare Workers AI
                                                                              API          (@cf/black-forest-labs/
                                                                                             flux-1-schnell)
```

### Request Flow & Security Boundary

1. **Frontend (`src/App.tsx`)**: Handles character summoning, stat calculation, deck persistence, and UI state. When a hero is summoned, the client requests a visual portrait prompt from `/api/portrait-prompt`. When **Generate Portrait** or **Regenerate Portrait** is clicked, it posts to `/api/generate-portrait` and displays a loading spinner until the JPEG `imageUrl` resolves.
2. **Backend (`server.ts`)**: Runs an Express server on port `3000` (mounting Vite middleware in development and serving `dist/` in production). It validates inputs, enforces request timeouts and retries, and proxies all AI requests:
   - `/api/portrait-prompt` & `/api/backstory` → Google Gemini via `@google/genai`.
   - `/api/generate-portrait` → `POST https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/ai/run/@cf/black-forest-labs/flux-1-schnell` with `{ prompt, steps: 4 }`.
3. **Why Secrets Stay Server-Side**: `GEMINI_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, and `CLOUDFLARE_API_TOKEN` are loaded exclusively in `server.ts` via `dotenv` and `process.env`. Keeping credentials off the client bundle prevents API token exposure in browser DevTools or network traffic and allows the backend to validate payloads before hitting external AI quotas.

### Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons |
| **Backend** | Node.js, Express 4, `tsx`, `dotenv` |
| **Text & Prompt AI** | Google Gemini API (`@google/genai`, `gemini-4-hydrogen` / `gemini-3.1-flash-lite`) |
| **Image Generation AI** | Cloudflare Workers AI (`@cf/black-forest-labs/flux-1-schnell`) |

---

## Project Structure

```text
Fantasy-Character-Generator/
├── src/
│   ├── App.tsx            # Character engine, PlayerCard, action controls, & My Deck state
│   ├── index.css          # Tailwind v4 setup & custom dark-fantasy vellum/medallion styles
│   └── main.tsx           # React entry point
├── server.ts              # Express server, Vite middleware, Gemini & Cloudflare AI routes
├── index.html             # HTML entry point & Google Fonts (Cinzel, Cinzel Decorative, EB Garamond)
├── vite.config.ts         # Vite + React + Tailwind configuration
├── tsconfig.json          # TypeScript compiler configuration
├── package.json           # Project scripts & dependencies
├── .env.example           # Environment variable template
└── LICENSE                # MIT License
```

---

## Prerequisites & Local Setup

### Prerequisites

- **Node.js** `v20+` (tested on Node.js `v22`) and **npm**
- A **Google Gemini API key** (free tier supported)
- A **Cloudflare account** with Workers AI access

### 1. Clone & Install

```bash
git clone https://github.com/DaleG16/Fantasy-Character-Generator.git
cd Fantasy-Character-Generator
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env`:

```bash
cp .env.example .env
```

Fill in your credentials in `.env`:

```env
GEMINI_API_KEY=your_gemini_api_key
CLOUDFLARE_ACCOUNT_ID=your_cloudflare_account_id
CLOUDFLARE_API_TOKEN=your_cloudflare_workers_ai_token
```

- **Get a free Gemini API key**: [Google AI Studio](https://aistudio.google.com/apikey)
- **Get Cloudflare Account ID & Workers AI API Token**: [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages / AI** (copy your **Account ID** and create an API Token with **Workers AI: Read & Edit** permissions)

### 3. Run Locally

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

### Additional Scripts

```bash
npm run lint     # Type-check with tsc --noEmit
npm run build    # Build production frontend bundle into dist/
npm run start    # Serve production build via server.ts (set NODE_ENV=production)
```

---

## API Quota & Usage Notes

- **Cloudflare Workers AI Free Tier**: Cloudflare provides **10,000 free Neurons per day**. Running `@cf/black-forest-labs/flux-1-schnell` at `steps: 4` yields roughly **~28 character portraits per day** within the free daily allowance before resetting.
- **Google Gemini Free Tier**: Backstory generation and visual prompt generation use `gemini-4-hydrogen` (with automatic fallback to `gemini-3.1-flash-lite`), both compatible with the Gemini API free tier subject to standard per-minute/daily rate limits.

---

## Contributing & License

Contributions, bug reports, and feature ideas are welcome! Feel free to open an [issue](https://github.com/DaleG16/Fantasy-Character-Generator/issues) or submit a pull request.

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.
