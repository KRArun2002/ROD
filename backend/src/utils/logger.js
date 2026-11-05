const fs = require('fs')
const path = require('path')
const pino = require('pino')

const LOG_LEVEL = process.env.LOG_LEVEL || 'info'
const LOG_CONSOLE_LEVEL = process.env.LOG_CONSOLE_LEVEL || LOG_LEVEL
const LOG_DIR = process.env.LOG_DIR
  ? path.resolve(process.env.LOG_DIR)
  : path.resolve(__dirname, '../../logs')
const LOG_FILE = process.env.LOG_FILE || 'app.log'
const LOG_FORMAT =
  process.env.LOG_FORMAT ||
  (process.env.NODE_ENV === 'production' ? 'json' : 'pretty')

fs.mkdirSync(LOG_DIR, { recursive: true })

const fileDestination = pino.destination({
  dest: path.join(LOG_DIR, LOG_FILE),
  mkdir: true,
  sync: false,
})

let consoleStream
if (LOG_FORMAT === 'pretty') {
  const pretty = require('pino-pretty')
  consoleStream = pretty({
    colorize: true,
    translateTime: 'SYS:standard',
    singleLine: false,
  })
} else {
  consoleStream = pino.destination({ dest: 1, sync: false })
}

const streams = [
  { level: LOG_LEVEL, stream: fileDestination },
  { level: LOG_CONSOLE_LEVEL, stream: consoleStream },
]

const logger = pino(
  {
    level: LOG_LEVEL,
    base: { service: 'backend' },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ level: label.toUpperCase() }),
    },
  },
  pino.multistream(streams)
)

// Flush async destinations on exit so we never lose tail-end logs.
const flushAndExit = (code) => {
  try {
    fileDestination.flushSync()
  } catch {}
  if (consoleStream && typeof consoleStream.flushSync === 'function') {
    try {
      consoleStream.flushSync()
    } catch {}
  }
  process.exit(code)
}
process.on('beforeExit', () => {
  try {
    fileDestination.flushSync()
  } catch {}
})
process.on('SIGINT', () => flushAndExit(130))
process.on('SIGTERM', () => flushAndExit(143))

module.exports = logger
