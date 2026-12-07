# Agent guide

This file is for coding agents that work in this repository or use the package.

## Install and build

```bash
npm install
npm run build
```

The build uses tsup and writes `dist/index.js`, `dist/index.cjs`,
`dist/index.d.ts`, `dist/cli.js`, `dist/mcp.js`, and `dist/mcp-bin.js`.

## Test

```bash
npm run check
npm test
```

`npm test` builds first, then runs unit and end-to-end tests. Every test passes
without Azure credentials and without network access.

Live tests read credentials from the environment and stay skipped unless
`AZURE_TTS_INTEGRATION=1`:

```bash
set -a
. ~/.config/azure-tts/env
set +a
npm run test:integration
```

The key file path is `~/.config/azure-tts/env`. It lives outside the repository.

## Launch the MCP server

Stdio:

```bash
npx -y -p azure-tts-agent azure-tts-mcp
```

HTTP:

```bash
npx -y -p azure-tts-agent azure-tts mcp --http --host 127.0.0.1 --port 8787
```

The server name is `azure-tts`. The HTTP transport accepts only `POST /mcp`.

## Tools

- `tts_speak` synthesizes and returns inline audio plus a file path.
- `tts_synthesize` writes a file, with optional subtitles and inline audio.
- `tts_list_voices` returns the live list when credentials exist, otherwise the
  static catalog.
- `tts_synthesize_ssml` synthesizes raw SSML.
- `tts_batch` runs up to 50 items and rejects duplicate ids.
- `tts_doctor` reports credential presence and configuration without values.

## No default voice

A synthesis must pass `voice`, `voices: { vi, en }`, or `ssml`. Do not add a
default voice, and do not substitute one language's voice for another. Missing
or conflicting voice options raise `INVALID_INPUT`.

## Environment

```text
AZURE_SPEECH_KEY
AZURE_SPEECH_REGION
AZURE_SPEECH_ENDPOINT
AZURE_TTS_OUTPUT_DIR
AZURE_TTS_FORMAT
AZURE_TTS_HTTP_TOKEN
```

Never print, log, or return the subscription key. `doctor` reports booleans
only.

## Repository layout

```text
src/index.ts        library exports
src/config.ts       env and overrides
src/languages.ts    detection and segment planning
src/ssml.ts         escaping and SSML
src/synth.ts        orchestration, chunking, retry
src/azure-engine.ts Azure SDK adapter
src/voices.ts       curated catalog
src/subtitles.ts    word boundaries to SRT
src/audio.ts        formats, WAV concat, duration
src/playback.ts     player discovery
src/cli.ts          azure-tts bin
src/mcp.ts          MCP server factory and transports
src/mcp-bin.ts      azure-tts-mcp bin
src/mcp/tools.ts    MCP tool schemas and handlers
test/unit           pure logic
test/e2e            CLI and MCP against dist/
test/integration    live Azure, gated
```
