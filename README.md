# azure-tts-agent

Azure text-to-speech for agents: a TypeScript library, a CLI, and an MCP server
with explicit voices for Vietnamese, English, and mixed text.

## What it is

The package wraps the Azure Speech SDK with three entrypoints:

- `createTts()` for library use.
- `azure-tts` for the command line.
- `azure-tts-mcp` for MCP clients over stdio.

Every synthesis names its voice. There is no default. The package detects
Vietnamese and English when you supply a `voices: { vi, en }` pair, splits long
text at sentence boundaries, concatenates audio safely, and can write word-timed
SRT subtitles.

## Install

```bash
npm install azure-tts-agent       # library
npm install -g azure-tts-agent    # CLI and MCP bins on PATH
```

The package is not published to npm yet. Install from GitHub instead:

```bash
npm install -g github:uranium89/azure-tts-agent
```

The `prepare` script builds `dist/` during a git install.

Set the credentials:

```bash
export AZURE_SPEECH_KEY=your-key
export AZURE_SPEECH_REGION=southeastasia
```

`AZURE_SPEECH_ENDPOINT` takes a full URL and overrides the region.

## Quick start

Vietnamese:

```bash
npx azure-tts say --voice vi-VN-HoaiMyNeural "Xin chào, hôm nay trời đẹp."
```

English:

```bash
npx azure-tts say --voice en-US-AvaNeural "Hello, this is a test."
```

By default, each command writes an audio file under `AZURE_TTS_OUTPUT_DIR`, or under
`<os.tmpdir()>/azure-tts` when the variable is unset, and prints the file path.
Add `--json` for the machine-readable envelope:

```json
{
  "ok": true,
  "data": {
    "file": "/tmp/azure-tts/1760000000000-vi-VN-HoaiMyNeural.mp3",
    "voices": ["vi-VN-HoaiMyNeural"],
    "languages": ["vi"],
    "durationMs": 2140
  }
}
```

## Explicit voice rule

Every request passes exactly one of these options:

- `voice`: one full voice name for the whole text. The locale comes from the
  name, so `vi-VN-HoaiMyNeural` uses `vi-VN`.
- `voices`: `{ vi, en }` for mixed text. Each sentence is detected and
  synthesized with the matching voice.
- `ssml`: raw SSML that owns its voice and locale.

Passing no voice, or more than one form, fails with `INVALID_INPUT`. `language`
is an optional override. With a single voice, its language must match. With a
voice pair, `language` forces one voice and skips detection, which handles
Vietnamese written without diacritics.

## Mixed Vietnamese and English

```bash
npx azure-tts say \
  --voice-vi vi-VN-HoaiMyNeural \
  --voice-en en-US-AvaNeural \
  --srt \
  "Xin chào, hôm nay trời đẹp. Hello there, how are you?"
```

The command writes one audio file and one `.srt` file beside it. The SRT cue
times come from Azure word boundaries, shifted by each chunk's duration.

## CLI reference

```text
azure-tts say [text...]              text, "-" for stdin, or piped stdin
azure-tts file <input.txt>           read text from a file
azure-tts voices                     list voices, live when credentials exist
azure-tts batch <manifest.jsonl>     one JSON object per line
azure-tts doctor                     check credentials and configuration
azure-tts mcp                        run the MCP server
```

Options shared by `say` and `file`:

| Option | Meaning |
| --- | --- |
| `--voice <name>` | one voice for the whole text |
| `--voice-vi <name>` | Vietnamese voice for mixed text |
| `--voice-en <name>` | English voice for mixed text |
| `--lang <vi\|en>` | force a language |
| `-o, --out <file>` | output path, relative to the current directory or absolute |
| `--format <mp3\|mp3-hq\|wav>` | audio format, default `mp3` |
| `--style <style>` | Azure speaking style |
| `--rate <rate>` | `0.9`, `+10%`, `slow`, or `fast` |
| `--pitch <pitch>` | `-2%`, `+10Hz`, or `low` |
| `--srt` | write an SRT beside the audio |
| `--play` | play the audio after writing it |
| `--inline` | include base64 audio in the JSON result |
| `--json` | print the JSON envelope |

Other commands:

```text
azure-tts voices [--lang vi|en] [--gender Female|Male] [--live] [--json]
azure-tts batch <manifest.jsonl> [--out-dir <dir>] [--srt] [--json] [--concurrency 1..3]
azure-tts doctor [--live] [--json]
azure-tts mcp [--http] [--host 127.0.0.1] [--port 8787]
```

A batch manifest has one JSON object per line. Duplicate ids are rejected, and
one bad line does not stop the rest of the batch.

```jsonl
{"id":"greeting-vi","text":"Xin chào.","voice":"vi-VN-HoaiMyNeural"}
{"id":"greeting-en","text":"Hello.","voice":"en-US-AvaNeural"}
{"id":"mixed","text":"Xin chào. Hello.","voices":{"vi":"vi-VN-HoaiMyNeural","en":"en-US-AvaNeural"}}
```

Exit codes are `0` for success, `1` for a runtime error, and `2` for a usage
error. `doctor` exits `0` even when credentials are absent.

## MCP setup

The package ships two bins. Point MCP clients at `azure-tts-mcp`, or use the CLI
form with `azure-tts mcp`.

Until the npm publish, install from GitHub (see Install) and point the client at
the bin on `PATH`:

```json
{
  "mcpServers": {
    "azure-tts": {
      "command": "azure-tts-mcp",
      "env": {
        "AZURE_SPEECH_KEY": "your-key",
        "AZURE_SPEECH_REGION": "southeastasia"
      }
    }
  }
}
```

After the publish, this `npx` form works without a global install:

Claude Code and Cursor use a JSON server map:

```json
{
  "mcpServers": {
    "azure-tts": {
      "command": "npx",
      "args": ["-y", "-p", "azure-tts-agent", "azure-tts-mcp"],
      "env": {
        "AZURE_SPEECH_KEY": "your-key",
        "AZURE_SPEECH_REGION": "southeastasia"
      }
    }
  }
}
```

Codex uses TOML:

```toml
[mcp_servers.azure-tts]
command = "npx"
args = ["-y", "-p", "azure-tts-agent", "azure-tts-mcp"]

[mcp_servers.azure-tts.env]
AZURE_SPEECH_KEY = "your-key"
AZURE_SPEECH_REGION = "southeastasia"
```

For a local HTTP server, run `azure-tts mcp --http --port 8787`. The server
accepts `POST /mcp`, returns 405 for every other method or path, and enables
DNS-rebinding protection on loopback. It binds to `127.0.0.1` by default. A
non-loopback host such as `0.0.0.0` requires `AZURE_TTS_HTTP_TOKEN`; send
`Authorization: Bearer <token>` with every request.

### Tools

| Tool | Purpose | Inputs |
| --- | --- | --- |
| `tts_speak` | Speak now | `text`, `voice` or `voices`, `language?`, `style?`, `rate?`, `pitch?`, `format?` |
| `tts_synthesize` | Save to a file | Same as `tts_speak`, plus `outFile?`, `subtitles?`, `inline?` |
| `tts_list_voices` | Discover voices | `language?`, `gender?`, `live?` |
| `tts_synthesize_ssml` | Raw SSML | `ssml`, `format?`, `inline?` |
| `tts_batch` | Many clips | `items` (up to 50), `outDir?`, `subtitles?` |
| `tts_doctor` | Self-check | None |

Every synthesis returns a file path. `tts_speak` adds inline audio when the clip
is 5 MB or smaller. Larger clips return the path and a note.

## Configuration

| Variable | Meaning |
| --- | --- |
| `AZURE_SPEECH_KEY` | subscription key, required for synthesis |
| `AZURE_SPEECH_REGION` | region such as `southeastasia` |
| `AZURE_SPEECH_ENDPOINT` | full endpoint URL, overrides the region |
| `AZURE_TTS_OUTPUT_DIR` | output directory |
| `AZURE_TTS_FORMAT` | default format name |
| `AZURE_TTS_HTTP_TOKEN` | bearer token required by `mcp --http`; required on non-loopback hosts |

Precedence is CLI flag, then environment, then built-in default. A bare host in
`AZURE_SPEECH_ENDPOINT` is invalid. Use a URL.

## Library

```ts
import { createTts, detectLanguage, staticVoices } from "azure-tts-agent";

const tts = createTts();

const result = await tts.synthesize({
  text: "Xin chào. Hello there.",
  voices: { vi: "vi-VN-HoaiMyNeural", en: "en-US-AvaNeural" },
  subtitles: true,
  outFile: "greeting.mp3",
});

console.log(result.filePath, result.durationMs, result.languages);
console.log(detectLanguage("Xin chào")); // "vi"

const offline = staticVoices({ language: "vi" });
```

`createTts()` does not throw when credentials are missing. `synthesize`,
`speak`, and live `listVoices` raise `NO_CREDENTIALS`. Offline voice discovery
and `doctor` keep working.

## Limitations

- Vietnamese written without diacritics looks like English. Detection only sees
  Vietnamese-specific letters. Use `--lang vi` or `language: "vi"`.
- Output is MP3 or WAV. Opus and WebM are not supported because they do not
  concatenate safely.
- Authentication uses a subscription key plus region or endpoint. Entra ID and
  managed identity are not supported in v1.
- Playback needs a local player: `ffplay`, `mpv`, `paplay`, or `aplay` on Linux,
  `afplay` on macOS, PowerShell on Windows. CI has none, so playback is best
  effort.
- The MCP server runs with your user permissions. Any connected client can ask
  it to write audio and SRT files, so run it as a user that can only reach the
  directories you intend. HTTP mode is loopback-only by default; non-loopback
  binds require `AZURE_TTS_HTTP_TOKEN`.
- A full endpoint URL maps to `SpeechConfig.fromEndpoint`. A bare host is
  rejected with a hint to use a URL.

## Development

```bash
npm install
npm run check
npm test
npm run build
npm pack --dry-run
```

`npm test` builds `dist/` and runs unit and end-to-end tests with no network.
Live tests stay gated:

```bash
set -a
. ~/.config/azure-tts/env
set +a
npm run test:integration
```

The key file is outside the repository. Do not commit it.
