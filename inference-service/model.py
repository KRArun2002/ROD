import time
import json
import asyncio
import os
import cv2
import torch
import tempfile
import requests
import argparse
import base64
import json
import numpy as np
import supervision as sv
import torch.nn.functional as F

from pydantic import BaseModel
from dotenv import load_dotenv
from fastapi import FastAPI, UploadFile, File, Request, Response
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from dotenv import load_dotenv
from PIL import Image
from torchvision import transforms
from rfdetr import RFDETRMedium

# Needed because the MobileNetV3 .pt file was saved as a full model object.
# Make sure mobilenetv3.py is in the same folder as this model.py file.
try:
    from mobilenetv3 import mobilenetv3_large
except Exception:
    mobilenetv3_large = None

# Load inference-service/.env before configuring the logger so LOG_* vars apply.
load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), ".env"))

from logger import get_logger

log = get_logger(__name__)

# FastAPI setup
app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

class DetectRequest(BaseModel):
    video_url: str


# ---------------------------------------------------------------------------
# Class names
# ---------------------------------------------------------------------------

RFDETR_CLASSES_PATH = os.environ.get(
    "RFDETR_CLASSES_PATH",
    os.path.join(os.getcwd(), "rfdetr_classes.json"),
)

RFDETR_DATASET_KEY = os.environ.get("RFDETR_DATASET_KEY")

torch.serialization.add_safe_globals([argparse.Namespace])

# ---------------------------------------------------------------------------
# RF-DETR config
# ---------------------------------------------------------------------------

RFDETR_MODEL_PATH = os.environ.get(
    "RFDETR_MODEL_PATH",
    os.path.join(os.getcwd(), "last.ckpt"),
)

DEVICE = "cuda" if torch.cuda.is_available() else "cpu"

THRESHOLD = float(os.environ.get("RFDETR_THRESHOLD", "0.2"))

# ---------------------------------------------------------------------------
# MobileNetV3 colour model config
# ---------------------------------------------------------------------------

MOBILENET_MODEL_PATH = os.environ.get(
    "MOBILENET_MODEL_PATH",
    os.path.join(os.getcwd(), "second_mobilenetv3_color_finetuned_epochs.pt"),
)

MOBILENET_CLASSES_PATH = os.environ.get(
    "MOBILENET_CLASSES_PATH",
    os.path.join(os.getcwd(), "second_mobilenetv3_color_class_names.json"),
)

COLOR_CONF_THRESHOLD = float(os.environ.get("COLOR_CONF_THRESHOLD", "0.35"))

# Padding around the vehicle crop before sending it to MobileNetV3.
PAD = int(os.environ.get("COLOR_CROP_PAD", "8"))

# Tracking settings: None means track all detected classes, otherwise the specific classes
# can be mentioned in a tuple {}
TRACK_CLASSES = None

# ---------------------------------------------------------------------------
# MobileNetV3 colour transform
# Must match the transform used during colour model training
# ---------------------------------------------------------------------------
color_transform = transforms.Compose([
    transforms.Resize((224, 224)),
    transforms.ToTensor(),
    transforms.Normalize(
        [0.485, 0.456, 0.406],
        [0.229, 0.224, 0.225],
    ),
])

# ---------------------------------------------------------------------------
# Load RF-DETR
# ---------------------------------------------------------------------------
def load_rfdetr_class_config(path: str, dataset_key: str | None):
    with open(path, "r") as f:
        config = json.load(f)

    if dataset_key is None:
        dataset_key = config.get("active_dataset")

    if not dataset_key:
        raise ValueError("RFDETR_DATASET_KEY is not set and active_dataset is missing.")

    if dataset_key not in config["datasets"]:
        raise ValueError(f"Unknown RF-DETR dataset key: {dataset_key}")

    classes = config["datasets"][dataset_key]["classes"]

    return {
        "dataset_key": dataset_key,
        "num_classes": len(classes),
        "class_names": {i: name for i, name in enumerate(classes)},
        "colour_classification_classes": set(config.get("colour_classification_classes", [])),
        "ignore_classes": set(config.get("ignore_classes", [])),
        "class_colors": {
            i: tuple(config.get("class_colors", {}).get(name, [255, 255, 255]))
            for i, name in enumerate(classes)
        },
    }

model = None

if not os.path.isfile(RFDETR_MODEL_PATH):
    log.warning(
        "RF-DETR model not found — detection will not work. "
        "Set the RFDETR_MODEL_PATH environment variable to the correct path.",
        extra={"model_path": RFDETR_MODEL_PATH},
    )
    print(
        f"\n[WARNING] RF-DETR model missing: {RFDETR_MODEL_PATH}\n"
        "Set RFDETR_MODEL_PATH in your .env file to enable detection.\n"
    )
    model = None
else:
    rfdetr_cfg = load_rfdetr_class_config(
        RFDETR_CLASSES_PATH,
        RFDETR_DATASET_KEY,
    )

    CLASS_NAMES = rfdetr_cfg["class_names"]
    COLOUR_CLASSIFICATION_CLASSES = rfdetr_cfg["colour_classification_classes"]
    IGNORE_CLASSES = rfdetr_cfg["ignore_classes"]
    CLASS_COLORS = rfdetr_cfg["class_colors"]

    log.info(
        "Loading RF-DETR model",
        extra={
            "model_path": RFDETR_MODEL_PATH,
            "device": DEVICE,
        },
    )

    model = RFDETRMedium(num_classes=rfdetr_cfg["num_classes"])

    checkpoint = torch.load(RFDETR_MODEL_PATH, map_location="cpu", weights_only=True)

    if "state_dict" in checkpoint:
        state_dict = checkpoint["state_dict"]
    elif "model" in checkpoint:
        state_dict = checkpoint["model"]
    else:
        state_dict = checkpoint

    state_dict = {
        k.replace("model.", "", 1): v
        for k, v in state_dict.items()
    }

    model_state = model.model.model.state_dict()

    filtered_state_dict = {
        k: v
        for k, v in state_dict.items()
        if k in model_state and v.shape == model_state[k].shape
    }

    result = model.model.model.load_state_dict(filtered_state_dict, strict=False)

    model.model.model.eval()
    model.optimize_for_inference()

    log.info("RF-DETR model loaded successfully")


# ---------------------------------------------------------------------------
# Load MobileNetV3 colour model
# ---------------------------------------------------------------------------

def load_colour_names(classes_path: str) -> list:
    """
    Handles class label JSON files with flat or nested "root" structures.
    """
    with open(classes_path, "r") as f:
        classes_json = json.load(f)

    if isinstance(classes_json, list):
        return classes_json

    if isinstance(classes_json, dict) and "root" in classes_json:
        if isinstance(classes_json["root"], list):
            return classes_json["root"]

        if isinstance(classes_json["root"], dict) and "root" in classes_json["root"]:
            return classes_json["root"]["root"]

    raise ValueError("Could not read colour classes from JSON file.")

mobilenet_color_names: list = []
mobilenet_model = None

if not os.path.isfile(MOBILENET_MODEL_PATH):
    log.warning(
        "MobileNetV3 model not found — colour detection will be skipped. "
        "Set the MOBILENET_MODEL_PATH environment variable to enable it.",
        extra={"model_path": MOBILENET_MODEL_PATH},
    )
    print(
        f"\n[WARNING] MobileNetV3 colour model missing: {MOBILENET_MODEL_PATH}\n"
        "Set MOBILENET_MODEL_PATH in your .env file to enable colour detection.\n"
    )
elif not os.path.isfile(MOBILENET_CLASSES_PATH):
    log.warning(
        "MobileNetV3 class names file not found — colour detection will be skipped. "
        "Set the MOBILENET_CLASSES_PATH environment variable to enable it.",
        extra={"classes_path": MOBILENET_CLASSES_PATH},
    )
    print(
        f"\n[WARNING] MobileNetV3 class names missing: {MOBILENET_CLASSES_PATH}\n"
        "Set MOBILENET_CLASSES_PATH in your .env file to enable colour detection.\n"
    )
else:
    try:
        log.info(
            "Loading MobileNetV3 colour model",
            extra={
                "model_path": MOBILENET_MODEL_PATH,
                "classes_path": MOBILENET_CLASSES_PATH,
                "device": DEVICE,
            },
        )

        mobilenet_color_names = load_colour_names(MOBILENET_CLASSES_PATH)

        mobilenet_model = torch.load(
            MOBILENET_MODEL_PATH,
            map_location=DEVICE,
            weights_only=False,
        )

        mobilenet_model = mobilenet_model.to(DEVICE)
        mobilenet_model.eval()

        log.info(
            "MobileNetV3 colour model loaded successfully",
            extra={"classes": mobilenet_color_names},
        )
    except Exception as exc:
        log.warning(
            "Failed to load MobileNetV3 colour model — colour detection will be skipped.",
            extra={"error": str(exc)},
        )
        print(f"\n[WARNING] Could not load colour model: {exc}\n")

# ---------------------------------------------------------------------------
# Colour tracking cache
#
# Stores the best colour prediction seen so far for each track_id.
# ---------------------------------------------------------------------------

# { track_id -> {"colour_name": str, "colour_confidence": float} }
_track_colour_cache: dict[int, dict] = {}


def _get_cached_colour(track_id: int | None) -> dict | None:
    """Return cached colour dict for track_id, or None if not yet seen."""
    if track_id is None:
        return None
    return _track_colour_cache.get(track_id)


def _set_cached_colour(track_id: int | None, colour_name: str, colour_confidence: float) -> None:
    """Store colour for track_id, but only if it's better than what we already have."""
    if track_id is None:
        return
    cached = _track_colour_cache.get(track_id)
    if cached is None or colour_confidence > cached["colour_confidence"]:
        _track_colour_cache[track_id] = {
            "colour_name": colour_name,
            "colour_confidence": colour_confidence,
        }

# ---------------------------------------------------------------------------
# SSE listener registry
# The /detections/stream endpoint adds/removes
# itself here so results flow directly to connected SSE clients.
# ---------------------------------------------------------------------------

# List of async queues — one per connected SSE client.
# detect_frame puts results into every queue; each SSE client drains its own.
_detection_queues: list[asyncio.Queue] = []
_detection_queues_lock = asyncio.Lock()

# The event loop running the FastAPI app — captured on first SSE connect.
_main_loop: asyncio.AbstractEventLoop | None = None


def _broadcast_detections(detections: list) -> None:
    """
    Called from the synchronous detect_frame path (runs in a thread pool
    under uvicorn). Safely schedules a put onto every SSE client queue.
    """
    if _main_loop is None:
        return
    for q in list(_detection_queues):
        _main_loop.call_soon_threadsafe(q.put_nowait, detections)


# ---------------------------------------------------------------------------
# Letterboxing helpers
# ---------------------------------------------------------------------------

def letterbox_frame(frame_bgr: np.ndarray, target: int = 640):
    """
    Resize frame_bgr to fit inside a target x target square while preserving
    aspect ratio. Pads the remaining space with black bars.

    Returns:
        letterboxed : padded square frame
        scale       : scale factor applied to original frame
        pad_left    : padding added on the left
        pad_top     : padding added on the top
    """
    h, w = frame_bgr.shape[:2]
    scale = target / max(h, w)

    new_w = int(w * scale)
    new_h = int(h * scale)

    resized = cv2.resize(
        frame_bgr,
        (new_w, new_h),
        interpolation=cv2.INTER_LINEAR,
    )

    canvas = np.zeros((target, target, 3), dtype=np.uint8)

    pad_top = (target - new_h) // 2
    pad_left = (target - new_w) // 2

    canvas[pad_top:pad_top + new_h, pad_left:pad_left + new_w] = resized

    return canvas, scale, pad_left, pad_top


def unletterbox_detections(
    detections: list,
    scale: float,
    pad_left: int,
    pad_top: int,
) -> list:
    """
    Map bounding box coordinates from letterboxed 640x640 space back to the
    original frame pixel space.
    """
    for det in detections:
        x1, y1, x2, y2 = det["bbox"]

        det["bbox"] = [
            max(0, int((x1 - pad_left) / scale)),
            max(0, int((y1 - pad_top) / scale)),
            max(0, int((x2 - pad_left) / scale)),
            max(0, int((y2 - pad_top) / scale)),
        ]

    return detections


# ---------------------------------------------------------------------------
# Inference helpers
# ---------------------------------------------------------------------------

# Persistent tracker for live frame-by-frame inference.
# Must stay at module level so track IDs continue between frames.
live_tracker = sv.ByteTrack()


def run_inference(frame_bgr: np.ndarray) -> list:
    """
    Run RF-DETR on a single BGR frame and return detection dictionaries.
    """
    if model is None:
        return []

    pil_image = Image.fromarray(cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB))

    detections = model.predict(
        pil_image,
        threshold=THRESHOLD,
    )

    results = []

    for box, label, score in zip(
        detections.xyxy,
        detections.class_id,
        detections.confidence,
    ):
        x1, y1, x2, y2 = map(int, box)
        class_id = int(label)

        results.append({
            "bbox": [x1, y1, x2, y2],
            "score": round(float(score), 3),
            "class_id": class_id,
            "class_name": CLASS_NAMES.get(class_id, f"class_{class_id}"),
        })

    return results


def detections_to_supervision(detections: list) -> sv.Detections:
    """
    Convert detection dictionaries into supervision.Detections for ByteTrack.
    """
    if not detections:
        return sv.Detections.empty()

    xyxy = []
    confidence = []
    class_id = []

    for det in detections:
        class_name = det.get("class_name", "unknown")

        if class_name in IGNORE_CLASSES:
            continue

        if TRACK_CLASSES is not None and class_name not in TRACK_CLASSES:
            continue

        xyxy.append(det["bbox"])
        confidence.append(det["score"])
        class_id.append(det["class_id"])

    if not xyxy:
        return sv.Detections.empty()

    return sv.Detections(
        xyxy=np.array(xyxy, dtype=np.float32),
        confidence=np.array(confidence, dtype=np.float32),
        class_id=np.array(class_id, dtype=int),
    )


def supervision_to_detection_dicts(tracked_detections: sv.Detections) -> list:
    """
    Convert tracked supervision.Detections back into the dictionary format
    expected by the frontend.
    """
    results = []

    if len(tracked_detections) == 0:
        return results

    for xyxy, score, class_id, tracker_id in zip(
        tracked_detections.xyxy,
        tracked_detections.confidence,
        tracked_detections.class_id,
        tracked_detections.tracker_id,
    ):
        x1, y1, x2, y2 = map(int, xyxy)
        class_id = int(class_id)

        results.append({
            "bbox": [x1, y1, x2, y2],
            "score": round(float(score), 3),
            "class_id": class_id,
            "class_name": CLASS_NAMES.get(class_id, f"class_{class_id}"),
            "track_id": int(tracker_id) if tracker_id is not None else None,
        })

    return results


# ---------------------------------------------------------------------------
# Colour detection helpers
# ---------------------------------------------------------------------------

def classify_vehicle_colour(crop_bgr: np.ndarray):
    """
    Classify the colour of a vehicle crop using MobileNetV3.
    """
    if crop_bgr is None or crop_bgr.size == 0:
        return "unknown", 0.0

    crop_rgb = cv2.cvtColor(crop_bgr, cv2.COLOR_BGR2RGB)
    crop_pil = Image.fromarray(crop_rgb)

    tensor = color_transform(crop_pil).unsqueeze(0).to(DEVICE)

    with torch.no_grad():
        outputs = mobilenet_model(tensor)
        probs = F.softmax(outputs, dim=1)
        top_conf, top_idx = torch.max(probs, dim=1)

    conf = float(top_conf.item())
    idx = int(top_idx.item())

    if conf < COLOR_CONF_THRESHOLD:
        return "uncertain", conf

    if idx >= len(mobilenet_color_names):
        return f"class_{idx}", conf

    return mobilenet_color_names[idx], conf


def add_colour_to_vehicle_detections(
    frame_bgr: np.ndarray,
    detections: list,
) -> list:
    """
    Add colour_name and colour_confidence to all tracked vehicle detections.

    No minimum crop-size filtering is applied.
    If RF-DETR/ByteTrack returns a tracked vehicle, MobileNetV3 will attempt
    to classify its colour.
    """
    if mobilenet_model is None:
        for det in detections:
            det["colour_name"] = None
            det["colour_confidence"] = None
        return detections
    
    h, w = frame_bgr.shape[:2]

    for det in detections:
        class_name = det.get("class_name")

        if class_name not in COLOUR_CLASSIFICATION_CLASSES:
            det["colour_name"] = None
            det["colour_confidence"] = None
            continue

        track_id = det.get("track_id")

        # Return cached colour if confidence was high enough
        cached = _get_cached_colour(track_id)
        if cached is not None:
            det["colour_name"]       = cached["colour_name"]
            det["colour_confidence"] = cached["colour_confidence"]
            continue

        # Clamp crop coords to frame boundaries
        x1, y1, x2, y2 = det["bbox"]
        cx1 = max(0, min(int(x1), w - 1))
        cy1 = max(0, min(int(y1), h - 1))
        cx2 = max(0, min(int(x2), w - 1))
        cy2 = max(0, min(int(y2), h - 1))


        crop = frame_bgr[
            max(0, cy1 - PAD):min(h, cy2 + PAD),
            max(0, cx1 - PAD):min(w, cx2 + PAD),
        ]

        colour_name, colour_confidence = classify_vehicle_colour(crop)
        colour_confidence = round(float(colour_confidence), 3)

        det["colour_name"]       = colour_name
        det["colour_confidence"] = colour_confidence

        _set_cached_colour(track_id, colour_name, colour_confidence)

    return detections


def draw_detections(frame_bgr: np.ndarray, detections: list) -> np.ndarray:
    """
    Draw bounding boxes, tracking IDs, detection labels, and colour labels.
    """
    annotated = frame_bgr.copy()

    for det in detections:
        x1, y1, x2, y2 = det["bbox"]

        class_id = det["class_id"]
        class_name = det["class_name"]
        score = det["score"]
        track_id = det.get("track_id")

        colour_name = det.get("colour_name")
        colour_confidence = det.get("colour_confidence")

        if track_id is not None:
            label = f"#{track_id} {class_name} {score:.2f}"
        else:
            label = f"{class_name} {score:.2f}"

        if colour_name and colour_name != "unknown":
            if colour_confidence is not None:
                label += f" | {colour_name} {colour_confidence:.0%}"
            else:
                label += f" | {colour_name}"

        color = CLASS_COLORS.get(class_id, (255, 255, 255))

        cv2.rectangle(
            annotated,
            (x1, y1),
            (x2, y2),
            color,
            2,
        )

        font_scale = 0.55
        thickness = 1

        (tw, th), _ = cv2.getTextSize(
            label,
            cv2.FONT_HERSHEY_SIMPLEX,
            font_scale,
            thickness,
        )

        text_y1 = max(y1 - th - 8, 0)
        text_y2 = max(y1, th + 8)

        cv2.rectangle(
            annotated,
            (x1, text_y1),
            (min(x1 + tw + 6, annotated.shape[1] - 1), text_y2),
            color,
            -1,
        )

        cv2.putText(
            annotated,
            label,
            (x1 + 3, max(y1 - 5, th + 5)),
            cv2.FONT_HERSHEY_SIMPLEX,
            font_scale,
            (0, 0, 0),
            thickness,
            cv2.LINE_AA,
        )

    return annotated


# ---------------------------------------------------------------------------
# Video processing used by /detect
# ---------------------------------------------------------------------------

def process_video(video_path: str):
    """
    Run RF-DETR detection, ByteTrack tracking, and MobileNetV3 colour detection
    on every frame of an uploaded/URL video.

    Returns:
        frame_results : per-frame detection data
        annotated_b64 : base64 encoded annotated MP4
        fps           : original video FPS
        width         : original video width
        height        : original video height
    """
    log.info("Opening video", extra={"video_path": video_path})

    cap = cv2.VideoCapture(video_path)

    if not cap.isOpened():
        raise RuntimeError(f"Could not open video: {video_path}")

    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

    log.info(
        "Video opened",
        extra={
            "width": width,
            "height": height,
            "fps": round(fps, 2),
        },
    )

    with tempfile.NamedTemporaryFile(delete=False, suffix=".mp4") as out_tmp:
        out_path = out_tmp.name

    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    writer = cv2.VideoWriter(out_path, fourcc, fps, (width, height))

    frame_results = []
    frame_index = 0

    # Fresh tracker per full video, so IDs do not bleed across videos.
    tracker = sv.ByteTrack()

    while True:
        ret, frame = cap.read()

        if not ret:
            break

        # Letterbox before RF-DETR inference
        lb_frame, scale, pad_left, pad_top = letterbox_frame(frame, target=640)

        detections = run_inference(lb_frame)

        # Map bbox coordinates back to original video frame size
        detections = unletterbox_detections(
            detections,
            scale,
            pad_left,
            pad_top,
        )

        # Apply ByteTrack
        sv_detections = detections_to_supervision(detections)
        tracked_sv = tracker.update_with_detections(sv_detections)
        tracked_detections = supervision_to_detection_dicts(tracked_sv)

        # Apply MobileNetV3 colour detection to tracked vehicles
        tracked_detections = add_colour_to_vehicle_detections(
            frame,
            tracked_detections,
        )

        log.debug(
            "Frame processed",
            extra={
                "frame": frame_index,
                "detection_count": len(detections),
                "tracked_detection_count": len(tracked_detections),
            },
        )

        annotated = draw_detections(frame, tracked_detections)
        writer.write(annotated)

        frame_results.append({
            "frame": frame_index,
            "detections": tracked_detections,
        })

        frame_index += 1

    cap.release()
    writer.release()

    log.info(
        "Finished processing video",
        extra={"frame_count": frame_index},
    )

    # Re-encode with libx264 for browser compatibility
    reencoded_path = out_path.replace(".mp4", "_h264.mp4")

    ffmpeg_cmd = (
        f'ffmpeg -y -i "{out_path}" '
        f'-vcodec libx264 -crf 23 -preset fast '
        f'-movflags +faststart '
        f'"{reencoded_path}" 2>/dev/null'
    )

    exit_code = os.system(ffmpeg_cmd)

    if exit_code == 0 and os.path.exists(reencoded_path):
        final_path = reencoded_path
        os.remove(out_path)
    else:
        log.warning(
            "ffmpeg re-encode failed; serving raw mp4v output",
            extra={
                "exit_code": exit_code,
                "raw_output_path": out_path,
            },
        )
        final_path = out_path

    with open(final_path, "rb") as f:
        annotated_b64 = base64.b64encode(f.read()).decode("utf-8")

    os.remove(final_path)

    return frame_results, annotated_b64, fps, width, height


# ---------------------------------------------------------------------------
# API endpoints
# ---------------------------------------------------------------------------

@app.post("/detect")
def detect(request: DetectRequest):
    """
    Download a video by URL, run detection/tracking/colour detection,
    then return annotated MP4 and detection data.
    """
    log.info("Detect endpoint invoked", extra={"video_url": request.video_url})

    try:
        response = requests.get(request.video_url, timeout=120)

        log.info(
            "Source video downloaded",
            extra={"bytes": len(response.content)},
        )

        with tempfile.NamedTemporaryFile(delete=False, suffix=".mp4") as tmp:
            tmp.write(response.content)
            video_path = tmp.name

        frame_results, annotated_b64, fps, width, height = process_video(video_path)

        os.remove(video_path)

        log.info(
            "Returning detection response",
            extra={
                "frames": len(frame_results),
                "fps": fps,
            },
        )

        return {
            "status": "success",
            "frames": frame_results,
            "annotated_video": annotated_b64,
            "fps": fps,
            "width": width,
            "height": height,
        }

    except Exception as e:
        log.exception("Detection failed", extra={"video_url": request.video_url})

        return {
            "status": "error",
            "message": str(e),
        }


@app.post("/detect-frame")
async def detect_frame(file: UploadFile = File(...)):
    """
    Accept one JPEG frame from the node server and return tracked detections.

    This includes RF-DETR detection, ByteTrack tracking, and MobileNetV3 colour
    detection for tracked vehicle objects.
    """
    start = time.time()

    try:
        contents = await file.read()
        np_arr = np.frombuffer(contents, np.uint8)
        frame = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)

        if frame is None:
            return {
                "status": "error",
                "message": "Could not decode image",
            }

        original_height, original_width = frame.shape[:2]

        detections = run_inference(frame)

        # Apply live ByteTrack
        sv_detections = detections_to_supervision(detections)
        tracked_sv = live_tracker.update_with_detections(sv_detections)
        tracked_detections = supervision_to_detection_dicts(tracked_sv)

        # Apply MobileNetV3 colour detection to tracked vehicles
        tracked_detections = add_colour_to_vehicle_detections(
            frame,
            tracked_detections,
        )
        # Broadcast to any SSE clients connected directly to Python
        _broadcast_detections(tracked_detections)

        return Response(status_code=204)

    except Exception as e:
        log.exception("detect-frame failed")

        return JSONResponse(
            status_code=500,
            content={
                "status": "error",
                "message": str(e),
            },
        )

@app.get("/detections/stream")
async def detections_stream(request: Request):
    """
    SSE endpoint — frontend connects here directly to receive detection results
    """

    global _main_loop

    # Capture the running loop once so _broadcast_detections can schedule onto it
    if _main_loop is None:
        _main_loop = asyncio.get_event_loop()

    queue: asyncio.Queue = asyncio.Queue()

    async with _detection_queues_lock:
        _detection_queues.append(queue)

    log.debug("SSE client connected", extra={"total_clients": len(_detection_queues)})

    async def event_generator():
        try:
            while True:
                if await request.is_disconnected():
                    break
                try:
                    detections = await asyncio.wait_for(queue.get(), timeout=15.0)
                    payload = json.dumps({"detections": detections})
                    yield f"event: detections\ndata: {payload}\n\n"
                except asyncio.TimeoutError:
                    # Keep-alive so proxies don't close the idle connection
                    yield ": keep-alive\n\n"
        finally:
            async with _detection_queues_lock:
                try:
                    _detection_queues.remove(queue)
                except ValueError:
                    pass
            log.debug("SSE client disconnected", extra={"total_clients": len(_detection_queues)})

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control":     "no-cache, no-transform",
            "X-Accel-Buffering": "no",
        },
    )
