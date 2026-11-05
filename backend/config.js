// Single source of truth for all backend configuration.
// Reads from process.env — dotenv is loaded by index.js before this module
// is first required, so all values are available at import time.

function asInt(value, fallback) {
  const n = Number.parseInt(value, 10)
  return Number.isFinite(n) ? n : fallback
}

const gcsProjectId  = process.env.GOOGLE_CLOUD_PROJECT_ID
const gcsClientEmail = process.env.GCS_CLIENT_EMAIL
const gcsPrivateKey  = process.env.GCS_PRIVATE_KEY
const gcsBucketName  = process.env.GCS_BUCKET_NAME

module.exports = {
  // Python inference service
  pythonApiUrl:        process.env.PYTHON_API_URL || 'http://localhost:8000',
  detectionTimeoutMs:  asInt(process.env.DETECTION_TIMEOUT_MS, 600_000),

  // Google Cloud Storage
  gcs: {
    hasGcs:      !!(gcsProjectId && gcsClientEmail && gcsPrivateKey && gcsBucketName),
    projectId:   gcsProjectId,
    clientEmail: gcsClientEmail,
    privateKey:  gcsPrivateKey,
    bucketName:  gcsBucketName,
  },

  // WHEP live-stream module
  whep: {
    url: process.env.WHEP_URL || '',

    ffmpeg: {
      quality: asInt(process.env.FFMPEG_QUALITY, 5),
      scale:   asInt(process.env.FRAME_SCALE, 640),
    },

    pipeline: {
      sampleEvery:      asInt(process.env.SAMPLE_EVERY, 5),
      retryDelayMs:     asInt(process.env.RETRY_DELAY_MS, 2_000),
      retryMaxAttempts: asInt(process.env.RETRY_MAX_ATTEMPTS, 5),
      restartDelayMs:   asInt(process.env.RESTART_DELAY_MS, 5_000),
    },
  },
}
