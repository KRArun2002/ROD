const express = require("express");
const router  = express.Router();
const {
  startLiveInference,
  stopLiveInference,
  getLatestDetections,
  detectionEmitter,
} = require("../whep/liveInference");

// POST /api/live/start  — begin pulling from Cloudflare + running inference
router.post("/start", async (req, res) => {
  try {
    await startLiveInference();
    res.json({ status: "started" });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

// POST /api/live/stop
router.post("/stop", (req, res) => {
  try {
    stopLiveInference();
    res.json({ status: "stopped" });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

// GET /api/live/detections/stream  — Server-Sent Events: frontend subscribes,
// server pushes a `detections` event whenever a new inference result arrives.
router.get("/detections/stream", (req, res) => {
  res.set({
    "Content-Type":      "text/event-stream",
    "Cache-Control":     "no-cache, no-transform",
    "Connection":        "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();

  const send = (detections) => {
    res.write(`event: detections\ndata: ${JSON.stringify({ detections })}\n\n`);
  };

  // Replay latest snapshot so a freshly-connected client gets boxes immediately.
  send(getLatestDetections());

  const onDetections = (detections) => send(detections);
  detectionEmitter.on("detections", onDetections);

  // Periodic comment keeps the connection alive through proxies that timeout idle streams.
  const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), 15000);

  req.on("close", () => {
    clearInterval(heartbeat);
    detectionEmitter.off("detections", onDetections);
  });
});

module.exports = router;