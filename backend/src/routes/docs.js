const express = require('express')
const { bucket, hasGcs } = require('../config/storage')

const router = express.Router()

router.get('/', async (req, res) => {
  const log = req.log

  if (!hasGcs) {
    log.info('GCS not configured, returning empty file list')
    return res.json({ files: [] })
  }

  try {
    const [files] = await bucket.getFiles({ prefix: 'docks/' })

    const fileList = await Promise.all(
      files.map(async (file) => {
        const [url] = await file.getSignedUrl({
          action: 'read',
          expires: Date.now() + 60 * 60 * 1000,
        })
        return {
          name: file.name,
          size: file.metadata.size,
          contentType: file.metadata.contentType,
          url,
        }
      })
    )

    log.info({ count: fileList.length }, 'Listed GCS docs')
    res.json({ files: fileList })
  } catch (err) {
    log.error({ err }, 'Failed to list GCS docs')
    res.status(500).json({ error: err.message })
  }
})

module.exports = router