# Azure TTS Agent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a public npm package with an Azure text-to-speech library, a CLI, and an MCP server that handle Vietnamese, English, and mixed vi/en text with explicit voices.

**Architecture:** One TypeScript package with three entrypoints (`index`, `cli`, `mcp`). Pure modules own config, language detection, SSML, audio concatenation, and SRT. A `SpeechEngine` port isolates the Azure SDK so every orchestration path is testable with a fake. The CLI and MCP layers are thin adapters over `createTts()`.

**Tech Stack:** TypeScript 5.9, Node >= 22.12, tsup, vitest, Biome, commander, zod 4, `microsoft-cognitiveservices-speech-sdk` 1.53, `@modelcontextprotocol/sdk` 1.32.

**Spec:** `docs/superpowers/specs/2026-12-07-azure-tts-agent-design.md`

## Global Constraints

- Node.js `>=22.12.0`. CI matrix: 22 and 24.
- Package name `azure-tts-agent`, version `0.1.0`, license MIT, ESM + CJS for the library, ESM for bins.
- Bins: `azure-tts` → `dist/cli.js`, `azure-tts-mcp` → `dist/mcp-bin.js`.
- No default voice. A synthesis names `voice`, or `voices: { vi, en }`, or `ssml`, never more than one.
- Formats: `mp3` (`audio-24khz-48kbitrate-mono-mp3`), `mp3-hq` (`audio-24khz-96kbitrate-mono-mp3`), `wav` (`riff-24khz-16bit-mono-pcm`). No Opus or WebM.
- Env: `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`, `AZURE_SPEECH_ENDPOINT`, `AZURE_TTS_OUTPUT_DIR`, `AZURE_TTS_FORMAT`.
- Never print, log, or return the subscription key.
- MCP tool names: `tts_speak`, `tts_synthesize`, `tts_list_voices`, `tts_synthesize_ssml`, `tts_batch`, `tts_doctor`.
- Exit codes: `0` success, `1` runtime, `2` usage.
- `npm test` must pass with no Azure credentials and no network.

## Review Focus

- Empty or whitespace-only text: `INVALID_INPUT`, never an SDK call or a zero-byte file.
- One unbroken token longer than `maxCharsPerRequest` (URL, no spaces): chunked without losing bytes.
- Output path in a missing or unwritable directory: `IO` error with the path, no partial file.
- Long text with no word boundaries from Azure: valid audio and a valid (possibly empty) SRT, no crash.
- Malformed JSONL batch line: that item fails with `INVALID_INPUT`, the remaining items still produce output.
- Duplicate batch ids: detected and reported, not silently overwritten.
- Accented English (`café`) detected as vi: documented limitation, forced with `--lang en`.
- SSML text containing `& < > " '`: escaped in generated SSML, passthrough SSML untouched.

---

### Task 1: Scaffold and tooling

**Files:**
- Create: `package.json`, `tsconfig.json`, `tsup.config.ts`, `vitest.config.ts`, `biome.json`, `.gitignore`, `LICENSE`, `.env.example`
- Create: `src/index.ts`, `test/scaffold.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `npm run check`, `npm test`, `npm run build`; package metadata used by every later task.

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "azure-tts-agent",
  "version": "0.1.0",
  "description": "Azure text-to-speech for AI agents: library, CLI, and MCP server with Vietnamese and English support.",
  "license": "MIT",
  "type": "module",
  "engines": { "node": ">=22.12.0" },
  "bin": { "azure-tts": "./dist/cli.js", "azure-tts-mcp": "./dist/mcp-bin.js" },
  "main": "./dist/index.cjs",
  "module": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js", "require": "./dist/index.cjs" },
    "./mcp": { "types": "./dist/mcp.d.ts", "import": "./dist/mcp.js" },
    "./package.json": "./package.json"
  },
  "files": ["dist", "README.md", "LICENSE", "llms.txt"],
  "scripts": {
    "build": "rm -rf dist && tsup",
    "check": "tsc --noEmit && biome check .",
    "test": "npm run build && vitest run",
    "test:watch": "vitest",
    "test:integration": "AZURE_TTS_INTEGRATION=1 vitest run test/integration",
    "prepublishOnly": "npm run check && npm test"
  },
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.32.2",
    "commander": "^15.1.0",
    "microsoft-cognitiveservices-speech-sdk": "^1.53.0",
    "zod": "^4.6.7"
  },
  "devDependencies": {
    "@biomejs/biome": "^2.6.10",
    "@types/node": "^24.0.0",
    "tsup": "^9.0.0",
    "typescript": "^5.9.3",
    "vitest": "^5.1.2"
  }
}
```

- [ ] **Step 2: Create config files**

`tsconfig.json`: `target`/`lib` ES2023, `module` NodeNext, `moduleResolution` NodeNext, `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `resolveJsonModule`, `declaration`, `skipLibCheck`, `types: ["node"]`, include `src`, `test`, `*.ts`.

`tsup.config.ts`: export an array of two configs. First: entry `{ index: "src/index.ts" }`, formats `["esm","cjs"]`, `dts: true`. Second: entry `{ cli: "src/cli.ts", mcp: "src/mcp.ts", "mcp-bin": "src/mcp-bin.ts" }`, format `["esm"]`, `dts: true`, `banner: { js: "#!/usr/bin/env node" }`. Both: `platform: "node"`, `target: "node22"`, `sourcemap: true`, `clean: false`, `splitting: false`.

`vitest.config.ts`: `test: { environment: "node", include: ["test/**/*.test.ts"], testTimeout: 20000 }`.

`biome.json`: formatter indent 2, line width 100; linter recommended; ignore `dist`.

`.gitignore`: `node_modules/`, `dist/`, `coverage/`, `.env`, `*.mp3`, `*.wav`, `*.srt`, `.audit/`, `.DS_Store`.

`LICENSE`: MIT text, `Copyright (c) 2026 uranium89`.

`.env.example`: the five env names above with empty values and a comment that no voice default exists.

- [ ] **Step 3: Create the placeholder library entry and scaffold test**

`src/index.ts` exports `export const VERSION = "0.1.0";`.
`test/scaffold.test.ts` asserts `VERSION === "0.1.0"` and that `package.json` `bin["azure-tts"]` ends with `dist/cli.js`.

- [ ] **Step 4: Install and verify**

Run: `npm install && npm run check && npm test`
Expected: check clean, one passing test, `dist/index.js`, `dist/index.cjs`, `dist/index.d.ts` exist.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "chore: scaffold azure-tts-agent package"
```

---

### Task 2: Types, errors, audio, config

**Files:**
- Create: `src/types.ts`, `src/errors.ts`, `src/audio.ts`, `src/config.ts`
- Test: `test/unit/audio.test.ts`, `test/unit/config.test.ts`, `test/unit/errors.test.ts`
- Modify: `src/index.ts`

**Interfaces:**
- Consumes: Task 1 package setup.
- Produces:
  - `TtsConfig`, `AudioFormatName`, `VoiceInfo`, `WordBoundary`, `LanguageCode`, `VoicePair`, `SynthesizeOptions`, `SynthesizeResult` from `src/types.ts`.
  - `TtsError` class with `code`, `retryable`, `details`; `TtsErrorCode`.
  - `FORMATS`, `parseFormat(name?: string): AudioFormatName`, `concatAudio(buffers: Buffer[], format: AudioFormatName): Buffer`, `estimateDurationMs(buffer: Buffer, format: AudioFormatName): number`.
  - `loadConfig(env?: NodeJS.ProcessEnv, overrides?: Partial<TtsConfig>): TtsConfig`, `resolveCredentials(config: TtsConfig): { key: string; region?: string; endpoint?: string }`, `redactSecret(text: string, key?: string): string`.

- [ ] **Step 1: Write failing tests**

`config.test.ts`:
- default output dir ends with `azure-tts`, format `mp3`, timeout `60000`, max chars `3000`
- `AZURE_TTS_FORMAT=wav` is read, an override `{ format: "mp3" }` wins
- `AZURE_SPEECH_ENDPOINT=not a url` throws `TtsError` code `INVALID_INPUT`
- missing key throws `NO_CREDENTIALS`; key with no region and no endpoint throws `NO_CREDENTIALS`
- `redactSecret("key=abc123", "abc123")` returns `"key=[redacted]"`

`audio.test.ts`:
- `parseFormat("mp3-hq")` maps to `audio-24khz-96kbitrate-mono-mp3`; unknown throws `INVALID_INPUT`
- `concatAudio([a,b], "mp3")` has length `a.length + b.length`
- two 4-byte-payload WAVs concatenate to one RIFF with data size 8 and RIFF size `total-8`
- `estimateDurationMs` on a 48 kbps MP3 of 6000 bytes returns about 1000 ms

`errors.test.ts`: `new TtsError("AUTH", "bad key", { retryable: false })` keeps code, message, retryable; `instanceof Error` is true.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/unit/audio.test.ts test/unit/config.test.ts test/unit/errors.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement the modules**

`types.ts` copies the type block from the design, adding `SrtOptions` and `Player`:

```ts
export interface SrtOptions { maxCharsPerLine?: number; maxLines?: number; maxCueMs?: number }
export interface Player { command: string; args: string[] }
```

`errors.ts` defines the class and code union.

`audio.ts` holds the format registry with `{ name, azure, mimeType, extension }`. `concatAudio` concatenates MP3 buffers directly. For WAV, copy the first file's header up to its `data` chunk, set the RIFF size at offset 4 and the data size at `dataOffset - 4`, then append every file's payload. Throw `TtsError("INVALID_INPUT", …)` when a WAV lacks `RIFF`/`WAVE`/`data`. `estimateDurationMs` uses `bytes * 8 / bitrate` for MP3 and `dataBytes / 48000 * 1000` for 24 kHz 16-bit mono WAV.

`config.ts` reads env, applies overrides, validates the endpoint with `new URL` and http/https, parses the format through `parseFormat`, and returns a frozen config. `resolveCredentials` throws `NO_CREDENTIALS` when the key is empty or when both region and endpoint are absent.

- [ ] **Step 4: Export and verify**

Add the new values to `src/index.ts`. Run `npm test`; all pass.

- [ ] **Step 5: Commit**

```bash
git add src test
git commit -m "feat: add types, error model, audio formats, and config"
```

---

### Task 3: Voices and language planning

**Files:**
- Create: `src/voices.ts`, `src/languages.ts`
- Test: `test/unit/voices.test.ts`, `test/unit/languages.test.ts`
- Modify: `src/index.ts`

**Interfaces:**
- Consumes: `TtsError`, `VoiceInfo`, `LanguageCode` from Task 2.
- Produces:
  - `STATIC_VOICES: VoiceInfo[]` with exactly six entries (2 vi, 4 en, source `static`).
  - `filterVoices(voices: VoiceInfo[], filter?: { language?: string; gender?: string }): VoiceInfo[]`
  - `staticVoices(filter?): VoiceInfo[]`
  - `voiceLocale(name: string): string`, `languageOfVoice(name: string): string`
  - `detectLanguage(text: string): LanguageCode`
  - `planSegments(text: string, forced?: LanguageCode): Segment[]` where `Segment = { text: string; language: LanguageCode }`

- [ ] **Step 1: Write failing tests**

`voices.test.ts`: catalog has `vi-VN-HoaiMyNeural` and `vi-VN-NamMinhNeural`; filter `{ language: "vi" }` returns 2; filter `{ gender: "male", language: "en" }` returns 2; `voiceLocale("vi-VN-HoaiMyNeural") === "vi-VN"`; `voiceLocale("en-GB-RyanNeural") === "en-GB"`; `voiceLocale("Bare")` throws `INVALID_INPUT`; `languageOfVoice("vi-VN-Linh:MAI-Voice-2-Flash") === "vi"`.

`languages.test.ts`:
- `detectLanguage("Xin chào, hôm nay trời đẹp.") === "vi"`
- `detectLanguage("Hello, how are you?") === "en"`
- `detectLanguage("Tiếng Việt rất đẹp.") === "vi"`
- `detectLanguage("café") === "vi"` (documented limitation)
- `planSegments("Xin chào. Hello there. Tạm biệt.")` returns 3 segments `vi, en, vi`
- `planSegments("Xin chào. Tạm biệt. Hello.")` merges the first two into one vi segment
- `planSegments("Bất kỳ", "en")` returns one en segment
- `planSegments("   ")` returns `[]`

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/unit/voices.test.ts test/unit/languages.test.ts`

- [ ] **Step 3: Implement**

`languages.ts` uses `Intl.Segmenter("en", { granularity: "sentence" })` with a regex fallback. Detection: any character in `/[\u00C0-\u00FF\u0100-\u017F\u1EA0-\u1EF9]/` means `vi`; otherwise `en`. Merge adjacent segments with the same language. Trim segments and drop empty ones. A forced language bypasses detection.

`voices.ts` holds the six-entry catalog. `voiceLocale` splits on `-` and requires at least two non-empty parts, returning the first two joined; this handles `en-US-AvaMultilingualNeural` and colon-suffixed HD names because the third part is not needed. `languageOfVoice` returns the first part.

- [ ] **Step 4: Export and verify**

Run `npm test`; all pass.

- [ ] **Step 5: Commit**

```bash
git add src test
git commit -m "feat: add curated voices and vi/en segment planning"
```

---

### Task 4: SSML and subtitles

**Files:**
- Create: `src/ssml.ts`, `src/subtitles.ts`
- Test: `test/unit/ssml.test.ts`, `test/unit/subtitles.test.ts`
- Modify: `src/index.ts`

**Interfaces:**
- Consumes: `WordBoundary`, `SrtOptions`, `TtsError`.
- Produces:
  - `escapeSsml(text: string): string`
  - `normalizeRate(rate?: string | number): string | undefined`
  - `normalizePitch(pitch?: string): string | undefined`
  - `buildSsml(opts: { text: string; voice: string; locale: string; style?: string; rate?: string | number; pitch?: string }): string`
  - `boundariesToSrt(boundaries: WordBoundary[], opts?: SrtOptions): string`

- [ ] **Step 1: Write failing tests**

`ssml.test.ts`:
- `escapeSsml(`a & b < c > d "e" 'f'`)` returns entity-escaped text
- `normalizeRate(0.9) === "-10%"`, `normalizeRate(1) === "+0%"`, `normalizeRate("+15%") === "+15%"`, `normalizeRate("fast") === "fast"`, `normalizeRate("nonsense")` throws `INVALID_INPUT`
- `normalizePitch("-2%") === "-2%"`, `normalizePitch("+10Hz") === "+10Hz"`, invalid throws
- `buildSsml` with voice/locale/style/rate contains `xml:lang="vi-VN"`, `name="vi-VN-HoaiMyNeural"`, `mstts:express-as style="cheerful"`, `rate="-10%"`, and escaped text
- text `<script>` never appears raw

`subtitles.test.ts`:
- two boundaries at 0 ms and 500 ms produce `00:00:00,000 --> 00:00:01,000` with the two words
- a 200 ms cue is widened to at least 500 ms
- long text wraps at the configured chars per line and at most two lines
- `boundariesToSrt([])` returns `""`
- cue index starts at 1 and increments

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/unit/ssml.test.ts test/unit/subtitles.test.ts`

- [ ] **Step 3: Implement**

`buildSsml` emits `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="{locale}"><voice name="{voice}">…</voice></speak>`, wrapping in `mstts:express-as` only when `style` is set and `prosody` only when rate or pitch is set. Escape the text, never the attribute values; reject `style` containing `"` or `<`.

`normalizeRate`: numbers become sign + rounded percent from `(n - 1) * 100`; strings must match `^[+-]?\d+(\.\d+)?%$` or one of `x-slow|slow|medium|fast|x-fast|default`. `normalizePitch` accepts `^[+-]?\d+(\.\d+)?(Hz|st|%)$` or `x-low|low|medium|high|x-high|default`.

`boundariesToSrt` groups words into cues. Flush a cue when adding the next word would exceed `maxCharsPerLine * maxLines` (default 42 × 2), when the gap to the next word exceeds 2000 ms, or when cue duration would exceed 6000 ms. Timestamp format `HH:MM:SS,mmm`. End time is the last word's end plus 300 ms, and never less than start + 500 ms. Wrap on spaces at `maxCharsPerLine`.

- [ ] **Step 4: Verify**

Run `npm test`; all pass.

- [ ] **Step 5: Commit**

```bash
git add src test
git commit -m "feat: add SSML builder and SRT generation"
```

---

### Task 5: Azure engine adapter

**Files:**
- Create: `src/engine.ts`, `src/azure-engine.ts`
- Test: `test/unit/azure-engine.test.ts`
- Modify: `src/index.ts`

**Interfaces:**
- Consumes: `TtsConfig`, `VoiceInfo`, `WordBoundary`, `AudioFormatName`, `TtsError`, `FORMATS`.
- Produces:
  - `EngineRequest { ssml: string; voice: string; locale: string; format: AudioFormatName; timeoutMs: number }`
  - `EngineResult { audio: Buffer; boundaries: WordBoundary[]; durationMs: number }`
  - `SpeechEngine { synthesize(req: EngineRequest): Promise<EngineResult>; listVoices(): Promise<VoiceInfo[]>; close?(): void }`
  - `createAzureEngine(creds: { key: string; region?: string; endpoint?: string }, sdk?: AzureSdk): SpeechEngine`
  - `mapCancellation(reason: string, errorCode: number | undefined, details: string | undefined, key?: string): TtsError`

- [ ] **Step 1: Write failing tests with a fake SDK**

The fake SDK exposes `SpeechConfig`, `SpeechSynthesizer`, `SpeechSynthesisOutputFormat`, and `CancellationReason`. The fake synthesizer records the SSML, invokes `wordBoundary` with `{ text: "xin", audioOffset: 10_000_000, duration: 5_000_000 }`, then resolves `synthesizeCompleted` with `{ result: { audioData: Buffer.from("audio") } }`.

Assertions:
- returned `boundaries[0]` is `{ text: "xin", offsetMs: 1000, durationMs: 500 }`
- returned audio equals the fake bytes
- `format` sets the SDK output format for `wav`
- cancellation with `reason: "Error"`, `errorCode: 401` yields `TtsError` code `AUTH`
- `errorCode: 429` yields `QUOTA` and `retryable: true`
- `listVoices` maps `{ shortName, locale, gender: "Female", styleList: ["cheerful"] }` to `VoiceInfo` with `source: "live"`

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/unit/azure-engine.test.ts`

- [ ] **Step 3: Implement**

`azure-engine.ts` lazily imports the real SDK only in `createAzureEngine` when no `sdk` argument is supplied. Build `SpeechConfig` with `fromEndpoint(new URL(endpoint), key)` when an endpoint exists, else `fromSubscription(key, region)`. Set `speechSynthesisOutputFormat` from the registry. Attach `wordBoundary`, `synthesizeCompleted`, and `canceled`. Convert 100 ns ticks to ms by dividing by 10,000. On completion, close the synthesizer and resolve. A JS timer of `timeoutMs` closes the synthesizer and rejects `TtsError("TIMEOUT", …, { retryable: false })`. Ignore late events after settle.

`mapCancellation`: `401`/`403` → `AUTH`; `429` → `QUOTA` retryable; `500..599` → `SYNTH_FAILED` retryable; everything else → `SYNTH_FAILED` not retryable. Redact the key from details.

- [ ] **Step 4: Verify**

Run `npm test`; all pass.

- [ ] **Step 5: Commit**

```bash
git add src test
git commit -m "feat: add Azure speech engine adapter"
```

---

### Task 6: Synthesis orchestration and playback

**Files:**
- Create: `src/synth.ts`, `src/playback.ts`
- Test: `test/unit/synth.test.ts`, `test/unit/playback.test.ts`
- Modify: `src/index.ts`

**Interfaces:**
- Consumes: everything from Tasks 2–5.
- Produces:
  - `Tts { synthesize(opts: SynthesizeOptions): Promise<SynthesizeResult>; speak(opts: SynthesizeOptions): Promise<SynthesizeResult>; listVoices(filter?: { language?: string; gender?: string }): Promise<{ voices: VoiceInfo[]; source: "live" }> }`
  - `createTts(overrides?: Partial<TtsConfig>, engine?: SpeechEngine): Tts`
  - `resolveVoicePlan(opts: SynthesizeOptions): Array<{ text: string; voice: string; locale: string }>`
  - `chunkText(text: string, maxChars: number): string[]`
  - `withRetry<T>(fn: () => Promise<T>, opts?: { retries?: number; delays?: number[] }): Promise<T>`
  - `findPlayer(platform: NodeJS.Platform, exists: (cmd: string) => boolean): Player | null`
  - `playFile(file: string, player?: Player): Promise<void>`

- [ ] **Step 1: Write failing tests with a fake engine**

Fake engine records requests and returns 1000 bytes of audio plus two boundaries per request.

`synth.test.ts`:
- `chunkText` splits at sentence boundaries under 3000 chars
- a single 7000-char token becomes at least 3 chunks, none over the limit
- `resolveVoicePlan({ text: "Xin chào. Hello.", voices: {vi:"vi-VN-HoaiMyNeural", en:"en-US-AvaNeural"} })` yields vi then en
- `resolveVoicePlan({ text: "xin chào", voice: "vi-VN-HoaiMyNeural" })` yields one vi-VN entry
- `voice: "vi-VN-HoaiMyNeural", language: "en"` throws `INVALID_INPUT`
- no voice, no voices, no ssml throws `INVALID_INPUT`
- voice plus voices throws `INVALID_INPUT`
- ssml plus voice throws `INVALID_INPUT`
- mixed text with two chunks shifts the second chunk's boundaries by the first chunk's duration
- `subtitles: true` writes a `.srt` next to the MP3 and returns `srt` text
- `outFile` in a missing directory creates the directory
- a retryable fake failure retried twice eventually succeeds; a non-retryable failure does not retry
- missing credentials throws `NO_CREDENTIALS` before any engine call
- empty text throws `INVALID_INPUT`

`playback.test.ts`: linux picks `ffplay` first when present, `mpv` when ffplay absent, `paplay` then `aplay`; darwin picks `afplay`; win32 picks PowerShell; none returns null; an unknown player command throws `PLAYER_NOT_FOUND`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/unit/synth.test.ts test/unit/playback.test.ts`

- [ ] **Step 3: Implement**

`synth.ts`:
- Validate the voice plan first.
- Read `textFile` with `readFile`; map failures to `TtsError("IO", …)`.
- For SSML, require `<voice name="…">`; derive locale with `voiceLocale`.
- For each planned segment, chunk, then for each chunk build SSML, call the engine with retry, accumulate audio and boundaries offset by the running duration. Running duration is the larger of the last boundary's end and `estimateDurationMs` for the chunk audio, so trailing silence advances the next chunk correctly. Use the estimate alone when boundaries are empty.
- Concatenate with `concatAudio`.
- Build SRT when requested.
- Resolve the output path: `opts.outFile` absolute or under `outputDir`; default `<outputDir>/<epoch>-<safeVoice>.<ext>` where `safeVoice` replaces non-alphanumerics with `-`.
- Write audio with `mkdir({ recursive: true })`; write SRT when requested with `.srt` suffix.
- `speak` synthesizes to a temp file and calls `playFile`; a missing player surfaces `PLAYER_NOT_FOUND`.
- `listVoices` calls the engine and returns `source: "live"`; no engine credentials raises `NO_CREDENTIALS`.
- Engine injection bypasses credential checks.

`withRetry` retries only `TtsError.retryable === true`, with 500 ms and 1500 ms delays, then rethrows.

`playback.ts` uses `spawn` with `stdio: "ignore"` and waits for exit. Non-zero exit raises `PLAYER_NOT_FOUND` with the command name.

- [ ] **Step 4: Verify**

Run `npm test`; all pass.

- [ ] **Step 5: Commit**

```bash
git add src test
git commit -m "feat: add synthesis orchestration and playback"
```

---

### Task 7: CLI

**Files:**
- Create: `src/cli.ts`
- Test: `test/e2e/cli.test.ts`, `test/e2e/helpers.ts`
- Modify: `src/index.ts` only if a helper is exported

**Interfaces:**
- Consumes: `createTts`, `staticVoices`, `parseFormat`, `TtsError`, `SynthesizeOptions`.
- Produces: `dist/cli.js` with commands `say`, `file`, `voices`, `batch`, `doctor`, `mcp`; exit codes 0/1/2; JSON envelope.

- [ ] **Step 1: Write failing e2e tests**

`helpers.ts` exports `runCli(args, env?)` that spawns `node dist/cli.js` with `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION` set to `""`, returns `{ code, stdout, stderr }`.

Assertions:
- `--help` exits 0 and lists `say`, `voices`, `mcp`
- `--version` prints `0.1.0`
- `voices --json` exits 0, `source: "static"`, includes both vi voices
- `say "hello"` with no voice exits 2 and mentions `--voice`
- `say --voice vi-VN-HoaiMyNeural "xin chào" --json` with no key exits 1 and returns `{ ok: false, error: { code: "NO_CREDENTIALS" } }`
- `say --voice vi-VN-HoaiMyNeural --voice-en en-US-AvaNeural "hi"` exits 2 (single voice and pair are exclusive)
- `doctor --json` exits 0, `credentials: false`, never prints `AZURE_SPEECH_KEY`'s value

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/e2e/cli.test.ts`

- [ ] **Step 3: Implement**

Use `commander` with `exitOverride()`. Map `CommanderError` to exit 2. A top-level `run(fn, { json })` catches `TtsError` and prints the envelope. Shared option builder adds voice, voice-vi, voice-en, lang, out, format, style, rate, pitch, srt, play, inline, json. `say` reads `-` or piped stdin when no positional text. `file` reads the file through the library. `voices` prints a table or JSON; `--live` forces `listVoices`. `batch` parses JSONL, rejects duplicate ids, runs with concurrency 1–3. `doctor` checks presence and optional live reachability. `mcp` calls `startMcpServer` imported from `./mcp.js`.

- [ ] **Step 4: Verify**

Run `npm test && node dist/cli.js --help`; all pass, help renders.

- [ ] **Step 5: Commit**

```bash
git add src test
git commit -m "feat: add azure-tts CLI"
```

---

### Task 8: MCP server

**Files:**
- Create: `src/mcp.ts`, `src/mcp-bin.ts`, `src/mcp/tools.ts`
- Test: `test/e2e/mcp.test.ts`
- Modify: `src/index.ts` only if needed

**Interfaces:**
- Consumes: `createTts`, `staticVoices`, `TtsError`, `SynthesizeOptions`, `VoiceInfo`.
- Produces: `startMcpServer(opts?: { http?: boolean; host?: string; port?: number }): Promise<void>`; `dist/mcp.js` and `dist/mcp-bin.js`; six tools listed in Global Constraints.

- [ ] **Step 1: Write the failing e2e test**

Spawn `node dist/mcp-bin.js` through `StdioClientTransport` with credentials blanked. Assert:
- `initialize` succeeds and server name is `azure-tts`
- `listTools()` returns exactly the six names
- `tts_list_voices` returns `source: "static"` and the two vi voices
- `tts_speak` with `{ text: "xin chào", voice: "vi-VN-HoaiMyNeural" }` returns `isError: true` and text containing `NO_CREDENTIALS`
- `tts_doctor` returns JSON with `credentials: false`
- `node dist/cli.js mcp` answers exactly one `initialize` response

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/e2e/mcp.test.ts`

- [ ] **Step 3: Implement**

`mcp.ts` exports `createServer()` and `startMcpServer()` with no auto-start. `mcp-bin.ts` calls `startMcpServer()` so the bin starts exactly once. HTTP mode uses `node:http`, accepts only `POST /mcp`, creates a fresh `McpServer` plus stateless `StreamableHTTPServerTransport({ sessionIdGenerator: undefined })` per request, and returns 405 otherwise. Log the listen URL to stderr.

`mcp/tools.ts` registers tools with zod raw shapes. Every handler wraps its body in try/catch and returns `{ isError: true, content: [{ type: "text", text: JSON.stringify({ code, message }) }] }`. `tts_speak` and `tts_synthesize` map options, set `inline` true only for `tts_speak`, and append an `{ type: "audio", data, mimeType }` block when the audio is ≤ 5 MB. The text block always includes the file path and metadata. `tts_list_voices` tries live only when credentials exist and `live !== false`; otherwise returns the static catalog with `source: "static"`. `tts_batch` caps items at 50, rejects duplicate ids, and returns per-item results. `tts_doctor` never echoes secret values.

Server instructions mention the six curated voices and that `voices: {vi, en}` enables mixed detection.

- [ ] **Step 4: Verify**

Run `npm test`; all pass. Then run `printf '' | node dist/mcp-bin.js` and confirm it starts without crashing (Ctrl-C is fine).

- [ ] **Step 5: Commit**

```bash
git add src test
git commit -m "feat: add MCP server and tools"
```

---

### Task 9: Docs, CI, integration tests, repository

**Files:**
- Create: `README.md`, `AGENTS.md`, `llms.txt`, `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `test/integration/live.test.ts`, `docs/design.md`
- Modify: `package.json` only if a script changed

**Interfaces:**
- Consumes: the public CLI, MCP tools, and env contract.
- Produces: published docs, CI, gated live tests, public GitHub repository.

- [ ] **Step 1: Write docs**

README sections: what it is, install, quick start for Vietnamese and English, explicit-voice rule, mixed mode, CLI command reference, MCP config for Claude Code/Cursor/Codex, tool table, config env table, library example, limitations (ASCII Vietnamese, no Opus/WebM, no Entra auth), development. Every example uses real voice names.

`AGENTS.md`: install, build, test, MCP launch, the six tools, the no-default-voice rule, and the key-file path used for live tests.

`llms.txt`: one paragraph plus tool and command lists.

`docs/design.md`: copy of the approved spec.

- [ ] **Step 2: Write CI and release**

`ci.yml`: push and PR; matrix Node 22 and 24; `npm ci`, `npm run check`, `npm test`, `npm pack --dry-run`. A second job on push only runs `npm run test:integration` when `secrets.AZURE_SPEECH_KEY != ''`, with the key and region passed as env.

`release.yml`: on tag `v*`, Node 24, `npm ci`, `npm run check`, `npm test`, `npm publish --provenance --access public`, with `NPM_TOKEN` and `id-token: write`.

- [ ] **Step 3: Write the gated live test**

Skip unless `AZURE_TTS_INTEGRATION === "1"` and key/region exist. Synthesize `vi-VN-HoaiMyNeural` with `"Xin chào, đây là bài kiểm tra."` and `en-US-AvaNeural` with `"Hello, this is a test."`; assert bytes > 1000 and at least one boundary. Synthesize mixed text with both voices; assert two languages and SRT contains `-->`. Synthesize 4000 chars; assert output > 10000 bytes. Call live `listVoices` and assert `vi-VN-HoaiMyNeural` is present.

- [ ] **Step 4: Verify**

Run: `npm run check && npm test && npm pack --dry-run`
Expected: green; tarball contains `dist`, `README.md`, `LICENSE`, `llms.txt`.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "docs: add README, agent guide, CI, and live tests"
```

- [ ] **Step 6: Repository handoff (parent only, not the implementer)**

The parent runs:

```bash
gh repo create uranium89/azure-tts-agent --public \
  --description "Azure text-to-speech for AI agents: library, CLI, and MCP server with Vietnamese and English support."
git remote add origin https://github.com/uranium89/azure-tts-agent.git
git push -u origin main
```

Then, if `~/.config/azure-tts/env` exists, source it and run `npm run test:integration`.

---

## Self-Review Notes

- Spec coverage: library (Tasks 2–6), CLI (7), MCP (8), docs/CI/repo (9), vi/en and mixed (3, 6), SSML/SRT (4, 6), error model (2), playback (6), live tests (9). No gaps.
- Type consistency: `SynthesizeResult.voices` and `languages` are arrays everywhere; `VoiceInfo.source` is `"static" | "live"`; `TtsError.retryable` is a constructor option in Task 2 and read in Task 6.
- Every Review Focus line has a test in the owning task.
- The implementer never runs `gh`, pushes, or publishes.
