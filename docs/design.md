# Azure TTS Agent — Design

Date: 2026-12-07
Status: approved decisions recorded, awaiting final approval
Repo: `uranium89/azure-tts-agent` (public, MIT)
Package: `azure-tts-agent` (npm, free as of 2026-12-07)
Bins: `azure-tts`, `azure-tts-mcp`

## Owner decisions

| Decision | Choice |
| --- | --- |
| Build approach | One npm package, three entrypoints |
| Repo | Public, MIT, under `uranium89` |
| Default voice | None. Every synthesis names its voice explicitly. |
| Live verification | Owner provides Azure key and region; integration tests run here. |

## Intent

The owner works in Vietnamese and English and wants agents to speak and save
speech through Azure. Today that means hand-rolled SDK calls in every project.
This project builds one library, one CLI, and one MCP server that cover the
whole path: text → explicit voice → audio file or inline audio → optional
word-timed subtitles.

Success looks like:

- `azure-tts say --voice vi-VN-HoaiMyNeural "Xin chào, hôm nay trời đẹp."`
  writes a natural Vietnamese MP3.
- An MCP client calls `tts_speak` with a voice and gets playable audio back.
- Mixed Vietnamese/English text uses two explicit voices, one per language.

## Goals

1. A TypeScript library that works without the CLI or MCP layer.
2. A CLI whose `--json` output is stable enough for agents to parse.
3. An MCP server with the full toolkit: speak, synthesize, list voices, SSML,
   batch, and a credential doctor.
4. Vietnamese and English as first-class languages, including mixed text.
5. Tests that pass with no Azure credentials, plus integration tests that run
   only when credentials exist.
6. A public, CI-backed repository that can be published to npm.

## Non-goals for v1

- Speech-to-text, translation, or pronunciation assessment.
- Custom neural voice training or voice cloning.
- Entra ID / managed identity auth. Key + region only.
- Live streaming playback while synthesis runs.
- A web UI or desktop app.
- Per-project config files.
- Opus and WebM output. Neither concatenates safely, and v1 always supports
  long and mixed text. MP3 and WAV cover the use case.

## Anti-goals

- Silently picking a voice, or substituting one language's voice for another.
- Printing, logging, or returning the subscription key.
- Requiring a shell wrapper or global install to use the MCP server.
- Shipping an MCP tool that fails with an untyped error string.

## Constraints

- Azure Speech SDK `microsoft-cognitiveservices-speech-sdk` 1.53.x.
- Node.js >= 22.12 (CI covers 22 and 24).
- Azure limits: ~10 minutes of audio per request, 64 KB of SSML.
- MP3 frame concatenation is safe. WAV needs its header rewritten.
- CI and most agent containers have no audio player. Playback is best effort.
- No credentials exist in the build environment until the owner supplies them.

## Approaches considered

**A. Single npm package, three entrypoints (chosen).** `src/index.ts` for the
library, `src/cli.ts` and `src/mcp.ts` as bins, built by tsup into `dist/`.
One version, one install, one test suite. The MCP server can be launched with
`npx -y -p azure-tts-agent azure-tts mcp` or the dedicated `azure-tts-mcp` bin.

**B. Monorepo with `core`, `cli`, and `mcp` packages.** Cleaner publish
boundaries, but three package manifests, version sync, and workspace installs
for a v1 that one package serves. Rejected as ceremony.

**C. REST-only wrapper over the Azure TTS endpoint.** Fewer dependencies, but
loses word-boundary events (needed for SRT), SSML handling, and SDK retries.
The user pointed at the SDK, and it is the right tool. Rejected.

## Architecture

```
src/
  index.ts        library exports
  config.ts       flags/env → Config, secret redaction, TtsError
  languages.ts    locale parsing, detection, segment planning
  ssml.ts         escaping and SSML construction
  synth.ts        SDK wrapper, chunking, retry, timeout, concat
  voices.ts       curated catalog, live voice listing
  subtitles.ts    word boundaries → SRT
  audio.ts        format table, WAV concat, duration
  playback.ts     player discovery and spawn
  cli.ts          commander entry (bin azure-tts)
  mcp.ts          MCP server factory and transports
  mcp-bin.ts      azure-tts-mcp bin
  mcp/tools.ts    tool schemas and handlers
test/
  unit/…          pure logic
  e2e/…           CLI and MCP over stdio against dist/
  integration/…   live Azure, gated by env
docs/
  design.md       this document
```

Data flow:

```
request
  → resolveVoicePlan()    one voice, or {vi, en} pair for mixed text
  → planSegments()        detection only when a pair is present
  → chunkText()           ≤ 3,000 chars at sentence boundaries
  → synthesizeChunk()     SDK, retry, 60s timeout
  → concatAudio()         MP3 buffer concat; WAV header rewrite
  → offset boundaries
  → boundariesToSrt()     optional
  → file and/or inline audio
```

## Voice model

There are no built-in defaults. A request must satisfy exactly one of:

- `voice: "vi-VN-HoaiMyNeural"` — one voice for the whole text. The locale is
  the voice's prefix (`vi-VN`), so language detection is not needed.
- `voices: { vi: "vi-VN-HoaiMyNeural", en: "en-US-AvaNeural" }` — mixed mode.
  Each sentence is detected as vi or en, then segmented and synthesized with
  the matching voice.
- `ssml: "<speak …>"` — the SSML owns voice and locale. Passing `voice`,
  `voices`, `language`, `style`, `rate`, or `pitch` with `ssml` is an
  `INVALID_INPUT` error.

`language: "vi" | "en"` is an optional override. With `voice`, its locale must
match or the call errors. With `voices`, it forces one entry and skips
detection, which handles pure-ASCII Vietnamese. `language: "auto"` is implied
by `voices` and invalid with a single `voice`.

Other locales (`en-GB`, `fr-FR`) work when their full voice name is supplied;
the locale comes from the voice. There is no arbitrary BCP-47 `language`
input in v1, so a voice can never be silently mismatched.

Curated catalog, used offline by `list_voices` and by the CLI when no key is
present:

| Locale | Voice | Gender |
| --- | --- | --- |
| vi-VN | `vi-VN-HoaiMyNeural` | female |
| vi-VN | `vi-VN-NamMinhNeural` | male |
| en-US | `en-US-AvaNeural` | female |
| en-US | `en-US-AndrewNeural` | male |
| en-US | `en-US-JennyNeural` | female |
| en-US | `en-US-GuyNeural` | male |

The catalog is labeled `source: "static"`. With credentials, the live Azure
voice list replaces it and is labeled `source: "live"`.

## Core data shapes

```ts
export type LanguageCode = "vi" | "en";
export type AudioFormatName = "mp3" | "mp3-hq" | "wav";

export interface TtsConfig {
  key?: string;
  region?: string;
  endpoint?: string;
  outputDir: string;
  format: AudioFormatName;
  timeoutMs: number;
  maxCharsPerRequest: number;
}

export interface VoicePair { vi: string; en: string; }

export interface SynthesizeOptions {
  text?: string;
  textFile?: string;
  ssml?: string;
  voice?: string;               // exactly one of voice / voices / ssml
  voices?: VoicePair;
  language?: LanguageCode;      // optional override
  style?: string;               // en voices that support it
  rate?: string | number;       // "-10%" | 0.9
  pitch?: string;               // "-2%" | "+10Hz"
  format?: AudioFormatName;
  subtitles?: boolean;
  outFile?: string;
  inline?: boolean;             // include base64 in the result
}

export interface WordBoundary {
  text: string;
  offsetMs: number;
  durationMs: number;
}

export interface SynthesizeResult {
  audio: Buffer;
  format: AudioFormatName;
  mimeType: string;
  voices: string[];
  languages: string[];
  durationMs: number;
  boundaries: WordBoundary[];
  srt?: string;
  filePath?: string;
}

export type TtsErrorCode =
  | "NO_CREDENTIALS" | "AUTH" | "QUOTA" | "INVALID_INPUT"
  | "SYNTH_FAILED" | "PLAYER_NOT_FOUND" | "TIMEOUT" | "IO";

export class TtsError extends Error {
  code: TtsErrorCode;
  retryable: boolean;
  details?: string;             // Azure reason, never the key
}
```

## Language detection

Only used when `voices` supplies both languages.

- Vietnamese-specific letters (`ă â đ ê ô ơ ư` plus tone marks) → `vi`.
- Otherwise → `en`.
- Consecutive same-language sentences merge into one segment.
- Empty or punctuation-only text is `INVALID_INPUT`.
- Pure-ASCII Vietnamese is indistinguishable from English. The docs say so;
  `language: "vi"` (or `--lang vi`) forces it.

## Audio

| Name | Azure format | MIME | Concat |
| --- | --- | --- | --- |
| `mp3` (default) | `audio-24khz-48kbitrate-mono-mp3` | `audio/mpeg` | buffer |
| `mp3-hq` | `audio-24khz-96kbitrate-mono-mp3` | `audio/mpeg` | buffer |
| `wav` | `riff-24khz-16bit-mono-pcm` | `audio/wav` | header rewrite |

Duration is the larger of the last boundary end and the audio-length estimate,
so trailing silence still advances the timeline for the next chunk. When
boundaries are absent, only the estimate is used. MP3 is estimated from bitrate
and WAV from data length.

## Library API

```ts
import { createTts, staticVoices, detectLanguage } from "azure-tts-agent";

const tts = createTts();                         // credentials resolved lazily
const result = await tts.synthesize({
  text: "Xin chào. Hello there.",
  voices: { vi: "vi-VN-HoaiMyNeural", en: "en-US-AvaNeural" },
  subtitles: true,
  outFile: "greeting.mp3",
});

await tts.speak({ text: "Xin chào", voice: "vi-VN-HoaiMyNeural" });
const voices = await tts.listVoices({ language: "vi" }); // live, else throws
const offline = staticVoices({ language: "vi" });         // always works
```

`createTts` does not throw when credentials are missing; it records the gap.
`synthesize`, `speak`, and live `listVoices` raise `NO_CREDENTIALS`. This keeps
offline voice discovery and `doctor` usable. `synthesize` is pure I/O: no
printing, no process exit. The CLI and MCP layer own presentation.

## CLI

```
azure-tts say [text...]         # "-" or no text reads stdin
  --voice <name>                # required unless --voice-vi/--voice-en given
  --voice-vi <name> --voice-en <name>   # mixed mode, enables auto detection
  --lang <vi|en>                # optional override
  -o, --out <file>              # default: <outputDir>/<timestamp>-<voice>.mp3
  --style <s> --rate <r> --pitch <p> --format <mp3|mp3-hq|wav>
  --srt                         # write .srt beside the audio
  --play                        # play after writing
  --inline                      # JSON includes base64 audio
  --json                        # stable envelope

azure-tts file <input.txt>      # same options, chunked long text
azure-tts voices                # --lang vi|en --gender --live --json
azure-tts batch <manifest.jsonl>  # one {id,text,voice?|voices?,lang?} per line
  --out-dir <dir> --srt --json --concurrency <1..3>
azure-tts doctor                # credential/region/voice reachability
azure-tts mcp                   # stdio; --http --host 127.0.0.1 --port 8787
```

Exit codes: `0` success, `1` runtime error, `2` usage error.

JSON envelope:

```json
{ "ok": true, "data": { "file": "/abs/out.mp3", "voices": ["vi-VN-HoaiMyNeural"],
  "languages": ["vi"], "durationMs": 2140, "srt": "/abs/out.srt" } }
{ "ok": false, "error": { "code": "NO_CREDENTIALS", "message": "…" } }
```

`voices` uses the live Azure list when credentials exist, otherwise the
curated catalog with `"source": "static"`. `--live` forces the network call.

## MCP server

Transport: stdio by default. `--http` serves Streamable HTTP at `/mcp`
(stateless, localhost by default, DNS-rebinding protection on loopback; a
non-loopback host requires `AZURE_TTS_HTTP_TOKEN`). Server `instructions` list
the curated voices and explain `voices` for mixed text.

| Tool | Purpose | Key inputs | Returns |
| --- | --- | --- | --- |
| `tts_speak` | Speak now | `text` (required), `voice` or `voices`, `language?`, `style?`, `rate?` | audio content (≤ 5 MB) + metadata, always a file path |
| `tts_synthesize` | Save to file | same + `outFile?`, `subtitles?`, `inline?` | file paths, duration, boundaries |
| `tts_list_voices` | Discover voices | `language?`, `gender?`, `live?` | voice list with `source: live\|static` |
| `tts_synthesize_ssml` | Raw SSML | `ssml`, `format?`, `inline?` | audio content or path |
| `tts_batch` | Many clips | `items[]` (≤ 50), `outDir?`, `subtitles?` | per-item file/error |
| `tts_doctor` | Self-check | none | credentials present, region, reachability |

Rules:

- A file path is the guaranteed result. Inline audio is added when the clip is
  ≤ 5 MB; above that, the result carries the path plus a note.
- Default output dir: `AZURE_TTS_OUTPUT_DIR`, else
  `<os.tmpdir()>/azure-tts`. Files are never deleted by the server.
- `tts_list_voices` works without credentials and reports `source: "static"`.
- Tool errors are MCP `isError` results with `code` and a safe message.
- No tool accepts a subscription key. Credentials come from the server env.
- Batch items run sequentially by default.

Client config (Claude Code / Cursor / Codex style):

```json
{
  "mcpServers": {
    "azure-tts": {
      "command": "npx",
      "args": ["-y", "-p", "azure-tts-agent", "azure-tts-mcp"],
      "env": { "AZURE_SPEECH_KEY": "…", "AZURE_SPEECH_REGION": "southeastasia" }
    }
  }
}
```

## Configuration precedence

CLI flag > environment > built-in default. No config file in v1.

| Variable | Meaning |
| --- | --- |
| `AZURE_SPEECH_KEY` | subscription key (required for synthesis) |
| `AZURE_SPEECH_REGION` | region, e.g. `southeastasia` |
| `AZURE_SPEECH_ENDPOINT` | full custom endpoint URL; overrides region |
| `AZURE_TTS_OUTPUT_DIR` | output directory |
| `AZURE_TTS_FORMAT` | default format name |
| `AZURE_TTS_HTTP_TOKEN` | bearer token for non-loopback HTTP mode |

`doctor` reports presence as booleans and never echoes values. A full endpoint
URL maps to `SpeechConfig.fromEndpoint`; a bare host is an `INVALID_INPUT`
error with a hint to use a URL.

## Errors and retries

- SDK cancellation `reason` and `errorCode` map to `AUTH`, `QUOTA`, or
  `SYNTH_FAILED`. `details` carries the Azure message with the key redacted.
- Retry twice on 429 and 5xx with 500 ms and 1,500 ms backoff.
- Each chunk has a 60 s timeout; a timeout closes the synthesizer and raises
  `TIMEOUT`.
- Missing player raises `PLAYER_NOT_FOUND` with the list of names tried.

## Testing

Unit (no network):

- detection: vi, en, mixed, empty, ASCII-only Vietnamese, emoji/punctuation
- voice validation: neither, both, mismatched `language`, SSML plus extras
- segment merging and chunking at sentence boundaries
- SSML escaping (`& < > " '`), rate/pitch normalization, style wrapper
- SRT grouping, minimum cue duration, multi-line wrap
- WAV concat header, MP3 buffer concat, duration estimation
- config precedence, endpoint validation, secret redaction
- error mapping and retry decisions
- player discovery order

E2E (no network):

- build, then spawn `dist/cli.js`: `--help`, `voices --json` returns the static
  catalog, missing-voice usage error exits 2, missing-credentials exits 1
- spawn `dist/mcp.js` over stdio: initialize, `tools/list` returns six tools,
  `tts_list_voices` succeeds offline, `tts_speak` without credentials returns
  `isError` with `NO_CREDENTIALS`

Integration (gated by `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION`):

- synthesize `vi-VN` and `en-US`, assert non-trivial bytes and boundaries
- mixed vi/en with two voices produces two languages and a combined SRT
- long text chunks and concatenates into valid MP3
- live `listVoices` includes `vi-VN-HoaiMyNeural`

CI: GitHub Actions matrix on Node 22/24 runs `npm ci`, `npm run check`,
`npm test`, `npm run build`, and `npm pack --dry-run`. A push-only job runs
integration tests when the Azure secrets exist.

## Repository and delivery

- Public GitHub repo `uranium89/azure-tts-agent`, MIT, Node >= 22.12.
- Files: `README.md`, `AGENTS.md` (agent quickstart), `llms.txt`,
  `.env.example`, `LICENSE`, `docs/design.md`, CI and release workflows.
- Tooling: TypeScript strict, tsup (ESM + CJS + d.ts), vitest, Biome.
- Version `0.1.0`. Release workflow publishes on tag `v*` with provenance and
  needs an `NPM_TOKEN` secret; it is not run during this build.

Milestones, each ending in a verifiable state:

1. Scaffold and tooling; `npm run check` and empty test suite pass.
2. Core library with mocked-SDK tests; `npm test` green.
3. CLI; help, offline voices, and credential errors verified against `dist/`.
4. MCP server; stdio handshake and `tools/list` verified.
5. Docs, examples, CI; repository pushed public.
6. Live integration run with the owner's key; tag `v0.1.0`.

## Left to the builder

- Exact SRT wrap width and cue-merge thresholds.
- Whether HTTP mode creates one server per request (stateless is fine).
- README layout and example set.
- Whether to ship `llms.txt` hand-written or generated from the tool table.

## Credential handoff

The owner provides credentials without pasting them into chat:

```bash
mkdir -p ~/.config/azure-tts
printf 'AZURE_SPEECH_KEY=…\nAZURE_SPEECH_REGION=…\n' > ~/.config/azure-tts/env
chmod 600 ~/.config/azure-tts/env
```

The build sources that file only for integration tests. It is outside the repo
and never printed.
