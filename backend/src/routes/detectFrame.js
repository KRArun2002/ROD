const express = require('express')
const FormData = require('form-data')
const fetch = require('node-fetch')
const { detectionEmitter } = require('../whep/liveInference')

const router = express.Router()

router.post('/', async (req, res) => {
  try {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const bodyBuffer = Buffer.concat(chunks)

    const contentType = req.headers['content-type'] ?? ''

    const upstreamRes = await fetch(
      `${process.env.PYTHON_API_URL}/detect-frame`,
      {
        method: 'POST',
        body: bodyBuffer,
        headers: { 'content-type': contentType },
        signal: AbortSignal.timeout(5000),
      }
    )

    const data = await upstreamRes.json()

    if (data.status === 'success' && Array.isArray(data.detections)) {
      detectionEmitter.emit('detections', data.detections)
    }

    res.json(data)
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message })
  }
})

module.exports = router