// backend/scripts/whep-probe.js
const path = require('path')
require('dotenv').config({ path: path.resolve(__dirname, '../.env') })
const { connectWhep, ensureFfmpegInstalled } = require('../src/whep')
const logger = require('../src/utils/logger')

;(async () => {
  ensureFfmpegInstalled()
  const conn = await connectWhep((jpeg) => {
    logger.info({ bytes: jpeg.length }, 'frame received')
  })

  conn.on('error', (err) => {
    logger.error({ err: err.message }, 'whep error')
    process.exit(1)
  })

  // Gracefully stop the connection and ffmpeg on Ctrl+C
  process.on('SIGINT', async () => {
    logger.info('stopping...')
    await conn.stop()
    process.exit(0)
  })
})()
