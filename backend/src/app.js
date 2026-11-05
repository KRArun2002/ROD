const express = require('express')
const cors = require('cors')
const pinoHttp = require('pino-http')
const { randomUUID } = require('crypto')

const logger = require('./utils/logger')
const docsRouter = require('./routes/docs')
const detectRouter = require('./routes/detect')
const configRouter = require('./routes/settings')
const detectFramesRouter = require('./routes/detectFrame')
const liveDetectRouter   = require('./routes/liveDetect')

const app = express()

app.use(
  pinoHttp({
    logger,
    genReqId: (req, res) => {
      const existing = req.headers['x-request-id']
      const id = existing || randomUUID()
      res.setHeader('x-request-id', id)
      return id
    },
    customLogLevel: (_req, res, err) => {
      if (err || res.statusCode >= 500) return 'error'
      if (res.statusCode >= 400) return 'warn'
      return 'info'
    },
  })
)

app.use(cors())
app.use(express.json())

app.use('/api/list-docs', docsRouter)
app.use('/api/detect', detectRouter)
app.use('/api/config', configRouter)
app.use('/api/live', liveDetectRouter)

module.exports = app