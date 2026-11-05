# WHEP module

Pulls H.264 video from a WHEP endpoint (e.g. Cloudflare Stream) over real
WebRTC, decodes it via ffmpeg, and emits live JPEG frames as `Buffer`s.

This module is **parked** — it is not auto-started by `backend/index.js`.
It exists so a downstream consumer (e.g. an inference worker, a recording
job) can pull live frames whenever it needs to.

## What it does

```
Cloudflare Stream  ←  publisher pushes via WHIP
      │
      │  WHEP (POST SDP offer, receive SDP answer)
      ▼
werift WebRTC peer  ──(SRTP-decrypted RTP)──▶  ffmpeg  ──(MJPEG)──▶  JPEG Buffers
```

ffmpeg only sees raw RTP that has been SRTP-decrypted by werift. The JPEG
frames are sampled (every Nth frame, configurable) and handed to your
`onFrame` callback as `Buffer` objects.

## Public API

```js
const {
  connectWhep,          // (onFrame, options?) => Promise<WhepConnection>
  ensureFfmpegInstalled, // () => void  (throws if ffmpeg missing)
  WhepConnection,       // class — instances emit 'error', expose .stop()
  spawnFfmpeg,          // lower-level: build your own ffmpeg pipeline
  config,               // resolved config object (read from process.env)
} = require('./whep')
```

### `connectWhep(onFrame, options?)`

Connects to the WHEP endpoint and resolves once the SDP handshake
completes. From then on `onFrame(jpegBuffer)` is invoked per sampled
frame.

| Param            | Type                             | Notes                                |
|------------------|----------------------------------|--------------------------------------|
| `onFrame`        | `(frame: Buffer) => void`        | Called per sampled JPEG frame.       |
| `options.url`    | `string` (optional)              | Override `WHEP_URL` from env.        |

Returns a `WhepConnection` (an `EventEmitter`):

- `conn.stop()` — close the peer connection and ffmpeg.
- `conn.on('error', err => …)` — emitted on ICE/DTLS failure or ffmpeg exit.
  After this fires, the connection is dead — call `connectWhep` again to
  reconnect.

### `ensureFfmpegInstalled()`

Throws if `ffmpeg` is not on `PATH`. Call this once at startup before
`connectWhep` so failures are loud and early.

## Quick example

```js
const { connectWhep, ensureFfmpegInstalled } = require('./whep')

ensureFfmpegInstalled()

const conn = await connectWhep((jpeg) => {
  console.log('got frame', jpeg.length, 'bytes')
})

conn.on('error', (err) => {
  console.warn('whep error, will need to reconnect:', err.message)
})

// ... later
await conn.stop()
```

## Configuration

All settings come from `process.env`. The backend already loads `.env`
via `dotenv` in `backend/index.js`, so importing this module from
inside the backend is enough.

| Variable             | Default | Purpose                                       |
|----------------------|---------|-----------------------------------------------|
| `WHEP_URL`           | _none_  | Cloudflare Stream WHEP play URL (required).   |
| `FFMPEG_QUALITY`     | `5`     | mjpeg quality (1 = best, 31 = worst).         |
| `FRAME_SCALE`        | `640`   | Output square frame size, in pixels.          |
| `SAMPLE_EVERY`       | `5`     | Emit every Nth complete JPEG (1 = no sampling). |
| `RETRY_DELAY_MS`     | `2000`  | Reserved for caller-side retry loops.         |
| `RETRY_MAX_ATTEMPTS` | `5`     | Reserved for caller-side retry loops.         |
| `RESTART_DELAY_MS`   | `5000`  | Reserved for caller-side restart loops.       |

## Reconnect strategy

`connectWhep` does **not** retry on its own — the caller decides when to
reconnect. A typical wrapper:

```js
async function runWhepLoop(onFrame) {
  while (true) {
    try {
      const conn = await connectWhep(onFrame)
      await new Promise((resolve) => conn.once('error', resolve))
    } catch (err) {
      console.warn('whep connect failed:', err.message)
    }
    await new Promise((r) => setTimeout(r, 5000))
  }
}
```

## See also

- [`docs/WhepIntegration.md`](../../../docs/WhepIntegration.md) — integration
  guide for the inference team.
- [`docs/WhepModule.md`](../../../docs/WhepModule.md) — this document, mirrored in the docs folder.
