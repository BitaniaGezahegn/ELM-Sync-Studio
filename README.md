# ELM Mezmur Sync Studio

A fast, lightweight, **100% free-tier** local web application for turning Ethiopian Orthodox Tewahedo *mezmur* audio recordings and Telegram-sourced Amharic/Ge'ez lyric sheets into accurate, ELM-compatible `.lrc` files.

Built to run smoothly on modest Windows hardware (no Python, PyTorch, Demucs, Whisper, or `ffmpeg` required)—all AI transcription and alignment run via Google's free Gemini API, while audio playback runs natively in the browser.

---

## Features

- **Configurable Amharic / Ge'ez Lyric Pre-Parser**
  - Detects explicit chorus markers (`❴አዝ❵`, `[አዝ]`, `(አዝ)`, `አዝማች`) and automatically infers Stanza 1 as the chorus when repeat placeholders (`አዝ=====`, custom regexes) are used without an explicit tag.
  - Strips Telegram watermarks, invisible Unicode characters, and accidental extra spaces while **100% preserving canonical Amharic/Ge'ez Fidel spelling**.
  - Custom Marker Rules Manager with a live parser tester inside the Settings drawer.
- **Zero-Wasted-Quota Transcription (`gemini-3.5-transcribe`)**
  - Uses the official `@google/genai` SDK (`interactions` API on `v1beta`) with `verbatim` mode and word-level timestamps.
  - Hashes each uploaded audio file (SHA-256) and caches the raw ASR transcript locally in `./workspace/cache/<sha256>.asr.json`. Re-running alignment or editing markers uses **0** transcription API calls.
- **Pacing-Aware Alignment & Canonical Spelling Lock (`gemini-3.8-flash` / `gemini-3.5-flash-lite`)**
  - Expands `አዝ=====` placeholders and detects unwritten sung repetitions (double opening/closing choruses, repeated final lines, verse reprises).
  - Enriches the ASR timeline with `[GAP]` silence and `[HOLD]` sustained-note cues to split drawn-out phrases into readable 1–6 word lines while keeping fast phrases intact.
  - Includes an **Audio-Assisted Re-align** fallback that sends audio directly to Gemini, plus an Amharic Fidel homophone normalizer (`ሀ/ሐ/ኀ`, `ሰ/ሠ`, `አ/ዐ`, `ጸ/ፀ`) to lock canonical spelling.
- **Batch Queue & Free-Tier Rate-Limit Protection**
  - Sequential background queue (`concurrency = 1`) persisted to `./workspace/queue.json` with live SSE updates, configurable cooldown pacing, and automatic exponential backoff on `429`/`503`.
- **Keyboard-Driven Sync Studio & ELM Export**
  - Lightweight `<audio>` scrub bar with lyric-timestamp tick marks.
  - Shortcuts: `Space` (Play/Pause), `↑/↓` (Select line), `←/→` (`±100ms`, `Shift` for `±500ms`), `S` (Stamp time & advance), `D` (Duplicate line), `Enter` (Edit / Split at cursor), `Ctrl+Backspace` (Delete).
  - Exports exact ELM `.lrc` format (`[00:00.00]Title - Artist` / optional `♪` symbols, `[mm:ss.xx]Text`), single download, clipboard copy, and bulk `.zip` export.

---

## Requirements

- **Node.js** `v22+` (tested on `v26.10.0`)
- A free **Google AI Studio API Key** (`GOOGLE_API_KEY`)

---

## Quick Start

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure your API key:**
   Copy `.env.example` to `.env.local` and set your key:
   ```env
   GOOGLE_API_KEY=your_google_ai_studio_api_key_here
   ```
   *(Never commit `.env.local`—it is gitignored.)*

3. **Run in development mode:**
   ```bash
   npm run dev
   ```
   Opens the Vite UI at `http://localhost:5173` (proxied to the Express API at `http://localhost:3001`).

4. **Or build and run in production mode:**
   ```bash
   npm run build
   npm start
   ```
   Open `http://localhost:3001`.

---

## Scripts

- `npm run dev` — Start backend (`tsx watch`) and Vite frontend together
- `npm run build` — Build frontend (`dist/client`) and backend (`dist/server`)
- `npm start` — Run the production server on port `3001`
- `npm run typecheck` — Run TypeScript checks for both `server` and `client`
- `npm test` — Run Vitest unit & integration tests
- `npm run benchmark` — Run live alignment benchmarks against `test_samples/`
