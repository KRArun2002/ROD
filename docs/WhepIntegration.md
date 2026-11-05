# WHEP → Inference Integration Guide

This document is for the engineer wiring the live drone feed into the inference pipeline. The backend exposes a parked, reusable WHEP client that pulls live WebRTC video from Cloudflare Stream and emits JPEG frames as `Buffer`s. **How those frames reach the inference service is your call** — this guide outlines three patterns plus the constraints to design around.

## What's already in place

```
Drone / publisher
       │
       │  WHIP (WebRTC publish)
       ▼
Cloudflare Stream
       │
       │  WHEP (WebRTC pull)
       ▼
backend/src/whep        ← ✅ working module, parked, not auto-started
       │
       │  JPEG Buffer per sampled frame
       ▼
   <YOUR CODE>          ← integration point
       │
       ▼
inference-service/      ← FastAPI + RFDETRMedium (currently consumes a video URL,
                          not live frames) Your pipeline is likely different from this
```

The WHEP module is documented in [`backend/src/whep/README.md`](../backend/src/whep/README.md).
TL;DR:

```js
const { connectWhep, ensureFfmpegInstalled } = require("../whep");

ensureFfmpegInstalled();

const conn = await connectWhep((jpegBuffer) => {
  // jpegBuffer is a complete JPEG image, ~640x640 px by default.
});
```

You can see an example of a script for the smoke test for WHEP [`backend/scripts/whep-probe.js`](../backend/scripts/whep-probe.js). Scroll down to learn how to test it.

`WHEP_URL` and tuning knobs live in `backend/.env` (see `.env.example`).

### What's actually happening when you call that

```
ensureFfmpegInstalled()
    │
    │  checks ffmpeg is on PATH — throws immediately if not
    ▼
connectWhep((jpegBuffer) => { ... })
    │
    ├─ opens a WebRTC peer connection (werift)
    ├─ POSTs SDP offer to WHEP_URL
    │       Cloudflare replies with SDP answer
    ├─ ICE + DTLS negotiation — encrypted stream is now live
    ├─ spawns ffmpeg on a local UDP port
    │       decodes RTP packets (H264, VP8, or VP9) → JPEG images
    │
    └─ for every decoded frame:
           your (jpegBuffer) => { ... } is called
           jpegBuffer = one complete JPEG, ~640×640 px
           ← what you do here is entirely up to you →
           callback returns → frame is gone from memory

    returns conn
        conn.stop()         — tears down WebRTC, kills ffmpeg, cleans up
        conn.on('error', …) — fires if ICE drops or ffmpeg crashes
```

## What's NOT in place

- The current `inference-service/model.py` accepts a `video_url`, downloads it, and processes the whole file. It has **no live-frame endpoint**.
- The backend's `/api/detect` route (`backend/src/routes/detect.js`) just forwards a `videoUrl` to `${PYTHON_API_URL}/detect`.
- Nothing currently calls `connectWhep` — the module is dormant.

You decide:

1. **Where** the WHEP loop runs (Node backend? a separate worker? Python?).
2. **How** frames cross the language boundary (HTTP POST? WebSocket?
   shared memory? Redis? gRPC?).
3. **What back-pressure / drop policy** applies under load.

## Constraints to design around

2. **WHEP returns 409 if no broadcast is active.** Your wrapper must retry — see the "Reconnect strategy" snippet in [`backend/src/whep/README.md`](../backend/src/whep/README.md).
3. **Frames are JPEGs by default**, scaled to `FRAME_SCALE × FRAME_SCALE` square. If your model wants a different size or YUV directly, change `FRAME_SCALE` or call `spawnFfmpeg` from the WHEP module with custom filters.
4. **No persistence.** Frames flow through memory and are dropped after `onFrame` returns. If you need replay, add it at the integration layer.
5. **Sampling is lossy.** With `SAMPLE_EVERY=5` you see 1 in 5 frames. Lower it to 1 if your model + hardware can keep up; raise it under load.
6. **werift is single-stream.** If you need multiple drones, spin up one `WhepConnection` per stream — there is no built-in fan-out yet.

## Test before wiring up real inference

### Step 1 — Push a test stream to Cloudflare (Terminal 1)

Before the WHEP side can receive anything, someone must be publishing to Cloudflare Stream via WHIP. If the real drone is not available, use ffmpeg to push a synthetic test pattern:

```bash
ffmpeg \
  -re -f lavfi -i 'testsrc=size=1280x720:rate=30' \
  -c:v libx264 -preset ultrafast -tune zerolatency \
  -pix_fmt yuv420p -g 60 -bf 0 \
  -f whip "<YOUR_WHIP_URL>"
```

Replace `<YOUR_WHIP_URL>` with the publish URL from the Cloudflare Stream dashboard (ends in `/webRTC/publish`). `testsrc` generates a moving colour grid — no camera needed.

Leave this running. If you stop it, Cloudflare stops serving the stream and the WHEP side will start getting 409s again.

### Step 2 — Run the probe script (Terminal 2)

The probe script at `backend/scripts/whep-probe.js` connects via WHEP and logs the size of every frame it receives:

```bash
node backend/scripts/whep-probe.js
```

Expected output when everything is working:

```
ffmpeg ok, connecting to https://customer-....cloudflarestream.com/.../webRTC/play
frame 28491 bytes
frame 31204 bytes
frame 29873 bytes
...
```

### Step 3 — Save a frame to disk (optional sanity check)

If you want to visually confirm the frames are valid JPEGs before touching the inference code, save one to disk:

```js
// backend/scripts/whep-probe.js  — add this inside the onFrame callback
const fs = require("fs");
let saved = false;
const conn = await connectWhep((jpeg) => {
  console.log("frame", jpeg.length, "bytes");
  if (!saved) {
    fs.writeFileSync("frame-sample.jpg", jpeg);
    console.log("saved frame-sample.jpg");
    saved = true;
  }
});
```

Open `frame-sample.jpg` — you should see a 640×640 frame of the test pattern (or real drone footage if the drone is live).

Once you see frames arriving and the sample JPEG looks correct, the upstream pipeline is healthy and the integration work is purely about getting those `Buffer`s into your model.
