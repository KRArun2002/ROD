const { EventEmitter } = require("events");
const { connectWhep, ensureFfmpegInstalled } = require("./index");
const FormData = require("form-data");
const fetch    = require("node-fetch");
const logger   = require("../utils/logger");

const PYTHON_API_URL = process.env.PYTHON_API_URL || "http://localhost:8000";

let conn        = null;
let busy        = false;   // back-pressure flag — drop frames while Python is busy
let lastResults = [];      // latest detections, read by the Express route

const detectionEmitter = new EventEmitter();
detectionEmitter.setMaxListeners(0);  // we may have many SSE clients

async function postFrame(jpegBuffer) {

  const form = new FormData();
  form.append("file", jpegBuffer, {
    filename:    "frame.jpg",
    contentType: "image/jpeg",
  });

  const res  = await fetch(`${PYTHON_API_URL}/detect-frame`, {
    method:  "POST",
    body:    form,
    headers: form.getHeaders(),
    // abort if Python takes longer than 5 s — prevents queue build-up
    signal:  AbortSignal.timeout(5000),
  });

  if (!res.ok) {
    throw new Error(`Python returned ${res.status}`)
  }
}

async function startLiveInference() {
  if (conn) return;   // already running

  ensureFfmpegInstalled();

  conn = await connectWhep(async (jpegBuffer) => {
    // Drop this frame if we're still waiting on Python for the last one
    if (busy) return;

    busy = true;
    try {
      await postFrame(jpegBuffer);
    } catch (err) {
      logger.error({ err: err.message }, "[liveInference] postFrame error");
    } finally {
      busy = false;
    }
  });

  conn.on("error", (err) => {
    logger.error({ err: err.message }, "[liveInference] connection error");
    conn        = null;
    busy        = false;
    lastResults = [];
    detectionEmitter.emit("detections", lastResults);
  });

  logger.info("[liveInference] WHEP connection started");
}

async function stopLiveInference() {
  if (!conn) return;

  try {
    await conn.stop();
    logger.info("[liveInference] WHEP connection stopped");
  } catch (err) {
    logger.error({ err: err.message }, "[liveInference] error stopping connection");
  } finally {
    conn        = null;
    busy        = false;
    lastResults = [];
    detectionEmitter.emit("detections", lastResults);
  }
}

function getLatestDetections() {
  return lastResults;
}

module.exports = { startLiveInference, stopLiveInference, getLatestDetections, detectionEmitter };