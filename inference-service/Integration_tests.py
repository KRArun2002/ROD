import os
import pytest
import numpy as np
import model as m
from model import app
import asyncio
from httpx import AsyncClient, ASGITransport
@pytest.fixture
def frame():
    return np.zeros((640, 640, 3), dtype=np.uint8)


def test_full_pipeline_real_model(frame):
    detections = m.run_inference(frame)

    assert isinstance(detections, list)

    for d in detections:
        assert "bbox" in d
        assert "score" in d
        assert "class_id" in d
        assert len(d["bbox"]) == 4

    sv = m.detections_to_supervision(detections)
    assert sv is not None

    tracked = m.supervision_to_detection_dicts(sv)
    assert isinstance(tracked, list)

    final = m.add_colour_to_vehicle_detections(frame, tracked)

    assert isinstance(final, list)

    for d in final:
        assert "bbox" in d
        assert "class_name" in d
        assert "colour_name" in d
        assert "colour_confidence" in d


def test_letterbox_pipeline(frame):
    lb, scale, pad_left, pad_top = m.letterbox_frame(frame, 640)

    assert lb.shape == (640, 640, 3)

    dets = m.run_inference(lb)
    dets = m.unletterbox_detections(dets, scale, pad_left, pad_top)

    assert isinstance(dets, list)


def test_colour_cache_integration(frame):
    m._track_colour_cache.clear()

    det = [
        {
            "bbox": [100, 100, 200, 200],
            "score": 0.9,
            "class_id": 1,
            "class_name": "vehicle",
            "track_id": 10,
        }
    ]

    out1 = m.add_colour_to_vehicle_detections(frame, det)
    out2 = m.add_colour_to_vehicle_detections(frame, det)

    assert out1[0]["colour_name"] == out2[0]["colour_name"]


def test_detect_frame_api():
    img = np.zeros((640, 640, 3), dtype=np.uint8)

    import cv2
    _, buffer = cv2.imencode(".jpg", img)

    async def run():
        transport = ASGITransport(app=app)

        async with AsyncClient(transport=transport, base_url="http://test") as ac:
            resp = await ac.post(
                "/detect-frame",
                files={"file": ("frame.jpg", buffer.tobytes(), "image/jpeg")},
            )
            assert resp.status_code == 204

    asyncio.run(run())
###
@pytest.mark.asyncio
async def test_sse_pipeline():
    received = []

    transport = ASGITransport(app=app)

    async with AsyncClient(transport=transport, base_url="http://test") as client:

        async def collect():
            async with client.stream("GET", "/detections/stream") as resp:
                assert resp.status_code == 200

                async for line in resp.aiter_lines():
                    received.append(line)

                    if len(received) > 5:
                        break

        try:
            await asyncio.wait_for(collect(), timeout=5)
        except asyncio.TimeoutError:
            pass

    assert isinstance(received, list)