const express = require('express')
const axios   = require('axios')
const { pythonApiUrl, detectionTimeoutMs } = require('../../config')

const router = express.Router()

/**
 * Description:
 *   Receives a video URL, sends it to a Python detection API,
 *   and returns the detection results.
 *
 * Input:
 *   videoUrl: string // URL of the video to process
 *
 * Returns:
 *   Returns detection results from the Python API
 */

router.post('/', async (req, res) => {
  const { videoUrl } = req.body
  const log = req.log

  if (!videoUrl) {
    log.warn('Missing videoUrl in request body')
    return res.status(400).json({ error: 'videoUrl is required' })
  }

  try {
    log.info({ videoUrl }, 'Forwarding video to inference service')
    const response = await axios.post(
      `${pythonApiUrl}/detect`,
      { video_url: videoUrl },
      {
        timeout: detectionTimeoutMs,
        maxContentLength: Infinity,
        maxBodyLength: Infinity,
      }
    )
    log.info(
      { frames: response.data?.frames?.length, status: response.data?.status },
      'Detection complete'
    )
    res.json(response.data)
  } catch (err) {
    log.error({ err, videoUrl }, 'Detection failed')
    res.status(500).json({ error: 'Detection failed', details: err.message })
  }
})

module.exports = router
