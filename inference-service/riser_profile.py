"""
RISER prototype: build a creator's visual profile from one piece of content.

Samples frames from a local video, runs the RF-DETR detector and the
MobileNetV3 colour classifier from model.py, tracks vehicles across the
sampled frames with ByteTrack, then aggregates everything into a JSON
profile plus a few annotated keyframes that the /riser pages read.

Usage (from inference-service/, with the venv active):
    python riser_profile.py --slug carexpert
    python riser_profile.py --slug supercar-blondie --fps 2

Creator metadata (name, handle, video title, ...) comes from
../riser/creators.json; the video path defaults to ../riser/videos/<slug>.mp4.
"""

import argparse
import json
import os
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone

import cv2
import numpy as np
import supervision as sv

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
CREATORS_PATH = os.path.join(REPO, "riser", "creators.json")
VIDEOS_DIR = os.path.join(REPO, "riser", "videos")
OUT_ROOT = os.path.join(REPO, "frontend", "webapp-react", "public", "riser")

# model.py loads both models at import time and reads its .env.
sys.path.insert(0, HERE)
import model as M  # noqa: E402

VEHICLE_CLASSES = ["car", "van", "truck", "bus"]

# RISER palette in BGR, used for the annotated keyframes.
PLUM = (98, 53, 99)
LIME = (132, 228, 216)
INK = (40, 51, 10)


def sample_frames(video_path: str, sample_fps: float):
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        raise RuntimeError(f"Could not open video: {video_path}")

    native_fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    step = max(1, round(native_fps / sample_fps))
    meta = {
        "native_fps": native_fps,
        "frame_count": total,
        "width": int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)),
        "height": int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT)),
        "duration_s": total / native_fps if native_fps else 0,
        "step": step,
    }

    def gen():
        idx = 0
        while True:
            ok = cap.grab()
            if not ok:
                break
            if idx % step == 0:
                ok, frame = cap.retrieve()
                if ok:
                    yield idx / native_fps, frame
            idx += 1
        cap.release()

    return meta, gen()


def detect(frame):
    lb, scale, pad_left, pad_top = M.letterbox_frame(frame, target=640)
    dets = M.run_inference(lb)
    dets = M.unletterbox_detections(dets, scale, pad_left, pad_top)
    return [d for d in dets if d["class_name"] not in M.IGNORE_CLASSES]


def crop(frame, bbox, pad=M.PAD):
    h, w = frame.shape[:2]
    x1, y1, x2, y2 = bbox
    return frame[max(0, y1 - pad):min(h, y2 + pad), max(0, x1 - pad):min(w, x2 + pad)]


def annotate(frame, dets):
    out = frame.copy()
    h, w = out.shape[:2]
    thick = max(2, w // 400)
    font_scale = max(0.5, w / 1600)
    for d in dets:
        x1, y1, x2, y2 = d["bbox"]
        is_car = d["class_name"] in VEHICLE_CLASSES
        color = LIME if is_car else (220, 220, 220)
        cv2.rectangle(out, (x1, y1), (x2, y2), color, thick)
        label = d["class_name"]
        if d.get("colour_name") and d["colour_name"] not in ("uncertain", "unknown"):
            label = f'{d["colour_name"].replace("_", "/")} {label}'
        label = f"{label} {d['score']:.2f}"
        (tw, th), base = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, font_scale, 1)
        ty = max(th + 8, y1)
        cv2.rectangle(out, (x1, ty - th - 8), (x1 + tw + 10, ty), color, -1)
        cv2.putText(out, label, (x1 + 5, ty - 5), cv2.FONT_HERSHEY_SIMPLEX,
                    font_scale, INK if is_car else (40, 40, 40), 1, cv2.LINE_AA)
    return out


def save_jpg(path, frame, width=960):
    h, w = frame.shape[:2]
    if w > width:
        frame = cv2.resize(frame, (width, int(h * width / w)), interpolation=cv2.INTER_AREA)
    cv2.imwrite(path, frame, [cv2.IMWRITE_JPEG_QUALITY, 85])


def downsample(values, bins=120):
    if len(values) <= bins:
        return [round(v, 2) for v in values]
    edges = np.linspace(0, len(values), bins + 1).astype(int)
    return [round(float(np.mean(values[a:b])), 2) for a, b in zip(edges[:-1], edges[1:])]


def build_profile(slug: str, video_path: str, sample_fps: float, max_frames: int | None):
    if M.model is None:
        raise RuntimeError("RF-DETR model not loaded; check RFDETR_MODEL_PATH in inference-service/.env")

    out_dir = os.path.join(OUT_ROOT, slug)
    os.makedirs(out_dir, exist_ok=True)

    meta, frames = sample_frames(video_path, sample_fps)
    tracker = sv.ByteTrack(frame_rate=max(1, round(sample_fps)), lost_track_buffer=max(2, round(sample_fps * 2)))

    started = time.time()
    per_frame = []                 # dicts with timestamp + summary
    class_frames = Counter()       # class -> frames it appears in
    class_dets = Counter()         # class -> total detections
    track_colours = defaultdict(Counter)   # track_id -> colour -> summed confidence
    track_seen = Counter()
    track_class = {}
    keyframe_candidates = []       # (score, t, frame, dets)
    frame_w_h = None

    for i, (t, frame) in enumerate(frames):
        if max_frames and i >= max_frames:
            break
        h, w = frame.shape[:2]
        frame_w_h = (w, h)
        dets = detect(frame)

        vehicle_dets = [d for d in dets if d["class_name"] in VEHICLE_CLASSES]
        tracked = []
        if vehicle_dets:
            tracked_sv = tracker.update_with_detections(M.detections_to_supervision(vehicle_dets))
            tracked = M.supervision_to_detection_dicts(tracked_sv)
        else:
            tracker.update_with_detections(sv.Detections.empty())

        # Colour every car crop in this frame and vote per track.
        for d in tracked:
            colour, conf = M.classify_vehicle_colour(crop(frame, d["bbox"])) if M.mobilenet_model else (None, 0.0)
            d["colour_name"] = colour
            d["colour_confidence"] = round(float(conf), 3)
            tid = d.get("track_id")
            if tid is not None:
                track_seen[tid] += 1
                track_class[tid] = d["class_name"]
                if colour and colour not in ("uncertain", "unknown"):
                    track_colours[tid][colour] += conf

        present = {d["class_name"] for d in dets}
        for c in present:
            class_frames[c] += 1
        for d in dets:
            class_dets[d["class_name"]] += 1

        cars = [d for d in tracked if d["class_name"] == "car"] or [d for d in dets if d["class_name"] == "car"]
        areas = [((d["bbox"][2] - d["bbox"][0]) * (d["bbox"][3] - d["bbox"][1])) / (w * h) for d in cars]
        largest = max(areas) if areas else 0.0
        per_frame.append({"t": t, "cars": len(cars), "largest_car_area": largest})

        if cars:
            best_conf = max(d["score"] for d in cars)
            # Keyframes show vehicles only: person boxes swamp crowded shots.
            keyframe_candidates.append((largest * best_conf, t, frame.copy(), tracked))
            # Keep memory bounded: only hold the best 40 candidates.
            if len(keyframe_candidates) > 60:
                keyframe_candidates.sort(key=lambda x: -x[0])
                keyframe_candidates = keyframe_candidates[:40]

        if i % 20 == 0:
            print(f"  t={t:7.1f}s  frames={i + 1:4d}  cars={len(cars)}", flush=True)

    n = len(per_frame)
    if n == 0:
        raise RuntimeError("No frames were read from the video.")
    elapsed = time.time() - started

    car_frames = [f for f in per_frame if f["cars"] > 0]
    car_pct = len(car_frames) / n

    # Distinct vehicles: tracks that persist for ~0.75s of video (min 2 sampled
    # frames). Filters detector flicker and short-lived IDs from fast camera moves.
    min_seen = max(2, round(sample_fps * 0.75))
    stable_tracks = [tid for tid, c in track_seen.items() if c >= min_seen] or list(track_seen)
    distinct_cars = [tid for tid in stable_tracks if track_class.get(tid) == "car"]

    colour_counts = Counter()
    for tid in distinct_cars:
        if track_colours[tid]:
            colour_counts[track_colours[tid].most_common(1)[0][0]] += 1
        else:
            colour_counts["uncertain"] += 1
    known = sum(v for k, v in colour_counts.items() if k != "uncertain")
    colours = [
        {"colour": k, "count": v, "share": round(v / known, 3) if known else 0}
        for k, v in colour_counts.most_common() if k != "uncertain"
    ]

    # Prominence of the most visible car in each frame that has one.
    buckets = {"hero": 0, "featured": 0, "background": 0}
    for f in car_frames:
        a = f["largest_car_area"]
        buckets["hero" if a >= 0.25 else "featured" if a >= 0.06 else "background"] += 1
    prominence = {k: round(v / len(car_frames), 3) if car_frames else 0 for k, v in buckets.items()}
    avg_area = float(np.mean([f["largest_car_area"] for f in car_frames])) if car_frames else 0.0

    # Longest continuous stretch with a car on screen.
    longest, run = 0, 0
    for f in per_frame:
        run = run + 1 if f["cars"] else 0
        longest = max(longest, run)

    # Keyframes: best-scoring frames, at least 8% of the video apart.
    keyframe_candidates.sort(key=lambda x: -x[0])
    min_gap = max(3.0, meta["duration_s"] * 0.08)
    chosen = []
    for cand in keyframe_candidates:
        if all(abs(cand[1] - c[1]) >= min_gap for c in chosen):
            chosen.append(cand)
        if len(chosen) == 6:
            break
    chosen.sort(key=lambda x: x[1])
    keyframes = []
    for k, (_, t, frame, dets) in enumerate(chosen):
        name = f"keyframe-{k + 1}.jpg"
        save_jpg(os.path.join(out_dir, name), annotate(frame, dets))
        cars_here = [d for d in dets if d["class_name"] == "car"]
        keyframes.append({
            "src": f"/riser/{slug}/{name}",
            "t": round(t, 1),
            "cars": len(cars_here),
            "colours": sorted({d["colour_name"] for d in cars_here
                               if d.get("colour_name") not in (None, "uncertain", "unknown")}),
        })
    if chosen:
        save_jpg(os.path.join(out_dir, "cover.jpg"), chosen[0][2], width=1280)

    other_classes = [
        {"class": c, "screen_time": round(class_frames[c] / n, 3), "detections": class_dets[c]}
        for c in sorted(class_frames, key=lambda c: -class_frames[c])
    ]

    return {
        "slug": slug,
        "analysis": {
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "model": "RF-DETR Medium (fine-tuned, 40 epochs) + MobileNetV3 colour classifier",
            "device": M.DEVICE,
            "sample_fps": sample_fps,
            "frames_analysed": n,
            "video_duration_s": round(meta["duration_s"], 1),
            "resolution": f"{frame_w_h[0]}x{frame_w_h[1]}" if frame_w_h else None,
            "processing_s": round(elapsed, 1),
            "threshold": M.THRESHOLD,
        },
        "stats": {
            "car_screen_time": round(car_pct, 3),
            "car_seconds": round(len(car_frames) / sample_fps, 1),
            "longest_car_stretch_s": round(longest / sample_fps, 1),
            "avg_cars_when_present": round(float(np.mean([f["cars"] for f in car_frames])), 2) if car_frames else 0,
            "peak_cars_in_frame": max(f["cars"] for f in per_frame),
            "distinct_cars": len(distinct_cars),
            "distinct_vehicles": len(stable_tracks),
            "car_detections": class_dets["car"],
            "avg_car_frame_coverage": round(avg_area, 3),
            "prominence": prominence,
            "colours": colours,
            "classes": other_classes,
        },
        "timeline": {
            "bin_s": round(meta["duration_s"] / min(120, n), 2) if n else 0,
            "cars": downsample([f["cars"] for f in per_frame]),
        },
        "keyframes": keyframes,
        "cover": f"/riser/{slug}/cover.jpg" if chosen else None,
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--slug", required=True, help="creator slug, a key in riser/creators.json")
    ap.add_argument("--video", help="video path (default riser/videos/<slug>.mp4)")
    ap.add_argument("--fps", type=float, default=1.0, help="frames sampled per second of video")
    ap.add_argument("--max-frames", type=int, help="stop after N sampled frames (quick test)")
    args = ap.parse_args()

    with open(CREATORS_PATH) as f:
        creators = json.load(f)
    if args.slug not in creators:
        sys.exit(f"Unknown slug '{args.slug}'. Known: {', '.join(creators)}")

    video = args.video or os.path.join(VIDEOS_DIR, f"{args.slug}.mp4")
    if not os.path.isfile(video):
        sys.exit(f"Video not found: {video}")

    print(f"Analysing {video} at {args.fps} fps ...", flush=True)
    profile = build_profile(args.slug, video, args.fps, args.max_frames)
    profile["creator"] = creators[args.slug]

    out_path = os.path.join(OUT_ROOT, args.slug, "profile.json")
    with open(out_path, "w") as f:
        json.dump(profile, f, indent=2)

    s = profile["stats"]
    print(f"\nWrote {out_path}")
    print(f"  car screen time {s['car_screen_time']:.0%}, distinct cars {s['distinct_cars']}, "
          f"colours {[c['colour'] for c in s['colours']]}")
    print(f"  processed {profile['analysis']['frames_analysed']} frames in {profile['analysis']['processing_s']}s")


if __name__ == "__main__":
    main()
