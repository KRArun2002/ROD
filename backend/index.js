require('dotenv').config()

const app = require('./src/app')
const logger = require('./src/utils/logger')

const PORT = process.env.PORT || 3001

app.listen(PORT, () => logger.info({ port: PORT }, 'Server started'))

process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'Unhandled promise rejection')
})

process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception')
  process.exit(1)
})
