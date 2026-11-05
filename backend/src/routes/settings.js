const express  = require('express')
const router   = express.Router()
const { whep } = require('../../config')

router.get('/whep-url', (req, res) => {
  if (!whep.url) return res.status(404).json({ error: 'WHEP_URL not configured' })
  res.json({ url: whep.url })
})

module.exports = router
