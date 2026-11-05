# Real-Time Object Detection

Live drone video → object detection → web frontend.

---

## How it all fits together

```
Drone / publisher
    │  WHIP (push video into Cloudflare)
    ▼
Cloudflare Stream
    │  WHEP (pull video out)
    ▼
backend/src/whep/          ← Node.js WebRTC client — pulls live frames (parked, not auto-started)
    │  JPEG Buffer per frame
    ▼
inference-service/         ← Python FastAPI + RF-DETR — runs object detection
    │  detections JSON
    ▼
backend/src/routes/        ← Express REST API — serves frontend requests
    │
    ▼
frontend/webapp-react/     ← React + TypeScript UI
```

---

## Folders

| Folder                   | What it is                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------- |
| `backend/`               | Node.js Express API. Handles frontend requests, forwards to inference service.              |
| `backend/src/whep/`      | WebRTC WHEP client. Pulls live video from Cloudflare → emits JPEG frames. Not auto-started. |
| `backend/scripts/`       | Dev scripts. `whep-probe.js` tests the live feed end-to-end.                                |
| `frontend/webapp-react/` | React + TypeScript web app.                                                                 |
| `inference-service/`     | Python FastAPI + RF-DETR model. Runs object detection on video.                             |
| `my_drone_detector/`     | Training scripts and dataset.                                                               |
| `docs/`                  | Documentation (see below).                                                                  |

---

## Docs

| Doc                                                        | Read this when…                                                                         |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [`docs/WhepIntegration.md`](docs/WhepIntegration.md)       | You're wiring the live feed into the inference pipeline. Has a full end-to-end example. |
| [`docs/WebRTCDataFlow.md`](docs/WebRTCDataFlow.md)         | You want to understand where the WebRTC connection lives and where frames go.           |
| [`backend/src/whep/README.md`](backend/src/whep/README.md) | API reference for `connectWhep()`, config options, and reconnect strategy.              |
| [`docs/SystemArchitecture.md`](docs/SystemArchitecture.md) | Overall architecture diagram.                                                           |
| [`docs/Logging.md`](docs/Logging.md)                       | Logging conventions and configuration.                                                  |

---

## Prerequisites

- Node.js 18+
- Python 3.12.3 (via pyenv recommended)
- ffmpeg — `brew install ffmpeg`

```bash
brew install ffmpeg        # macOS
sudo apt install ffmpeg    # Ubuntu/Debian
```


---

## Setup

### Install Python

```bash
pyenv install 3.12.3
pyenv local 3.12.3
```

### Add Model Weights

Place the following files inside `inference-service/rf-detr/`:
inference-service/
└── rf-detr/
├── rf-detr-medium.pth     ← base model weights
└── last.ckpt              ← trained checkpoint

The paths can be overridden in `inference-service/.env`:

```dotenv
RFDETR_WEIGHTS=./rf-detr-medium.pth
RFDETR_CKPT=.//last.ckpt
```

### Configure Environment Variables

Copy `.env.example` to `.env` for backend and inference-service:

```bash
cp backend/.env.example backend/.env
cp inference-service/.env.example inference-service/.env
```

Key values to set in `backend/.env`:

| Variable          | What to put                                            |
| ----------------- | ------------------------------------------------------ |
| `PYTHON_API_URL`  | URL of inference service, e.g. `http://localhost:8000` |
| `WHEP_URL`        | Cloudflare Stream WHEP play URL                        |

### Install Dependencies

```bash
npm install
npm run install:all
```

### Setup Inference Service

```bash
npm run inference:setup        # macOS / Linux
npm run inference:setup:win    # Windows
```

---

## Running

```bash
npm run dev              # starts backend + frontend + inference (macOS/Linux)
npm run dev:win          # Windows
```

Or run each piece individually:

```bash
npm run backend          # Node.js API on port 3001
npm run frontend         # React on http://localhost:5173
npm run inference        # Python FastAPI on port 8000
```

---

## Testing the live WHEP feed

The WHEP module pulls live video from Cloudflare Stream via WebRTC.
It is **not** started automatically — the frontend's **Start Live Detection** button triggers it.

To test end-to-end without a real drone, push a synthetic stream via WHIP:

**Terminal 1** — push a test stream into Cloudflare:

```bash
ffmpeg -re -f lavfi -i 'testsrc=size=1280x720:rate=30' \
  -c:v libx264 -preset ultrafast -tune zerolatency \
  -pix_fmt yuv420p -g 60 -bf 0 \
  -f whip "<YOUR_WHIP_URL>"
```

To push a real video file instead:

```bash
ffmpeg -re -stream_loop -1 -i /path/to/video.mp4 \
  -c:v libx264 -preset ultrafast -tune zerolatency \
  -pix_fmt yuv420p -g 60 -bf 0 \
  -f whip "<YOUR_WHIP_URL>"
```

**Terminal 2** — confirm frames are being received by the backend:

```bash
node backend/scripts/whep-probe.js
# expect: frame 28491 bytes, frame 31204 bytes, ...
```

**Terminal 3** — run the app:

```bash
npm run dev
```

Then open `http://localhost:5173` and click **Start Live Detection**.

| Output / behaviour                             | Meaning                                                 |
| ---------------------------------------------- | ------------------------------------------------------- |
| Video appears + detections table updates       | ✅ full pipeline working                                |
| `409 Conflict: Live broadcast not started yet` | Nothing publishing to Cloudflare — run Terminal 1 first |
| `WHEP URL is not configured`                   | Set `WHEP_URL` in `backend/.env`                        |
| `ffmpeg is not installed`                      | `brew install ffmpeg`                                   |
| Button greyed out on frontend                  | Backend failed to return WHEP URL — check `PYTHON_API_URL` is set in `backend/.env` |

---

## Notes

- The live feed requires an active broadcast to Cloudflare. When the real drone is flying it publishes automatically via WHIP — no manual ffmpeg command needed.
- GCS credentials (`GCS_*` variables) are optional. If not set, the file list will return empty but the live detection pipeline works independently.
- The inference model loads slowly on first start (~2–3 minutes on CPU). Wait for `Uvicorn running on http://0.0.0.0:8000` before testing.