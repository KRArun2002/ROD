// Frame extractor.
//
// Spawns ffmpeg to read a video source (H264, VP8, or VP9) and emit a
// concatenated MJPEG stream on stdout. We then scan stdout for JPEG SOI/EOI markers and
// emit each complete frame as a 'frame' event. Sampling (every Nth
// frame) is applied here so callers only see frames they should consume.
//
// Public surface:
//   ensureFfmpegInstalled()
//     Throws if ffmpeg is not on PATH.
//
//   spawnFfmpeg({ inputArgs, sourceLabel })
//     Stateless factory. Caller supplies the ffmpeg input arguments
//     (e.g. `-protocol_whitelist file,udp,rtp -f sdp -i …` for the
//     WHEP path). Returns an EventEmitter wrapping the child_process;
//     emits 'frame' (Buffer), 'exit' (code, signal), 'error' (Error).
//     Caller is responsible for restart-on-exit.

const { spawn, spawnSync } = require('node:child_process')
const { EventEmitter } = require('node:events')

const { whep: config } = require('../../config')
const logger = require('../utils/logger')

const log = logger.child({ module: 'whep/ffmpeg' })

const SOI_0 = 0xff
const SOI_1 = 0xd8
const EOI_0 = 0xff
const EOI_1 = 0xd9

const FFMPEG_PATH = process.env.FFMPEG_PATH || "ffmpeg";

function ensureFfmpegInstalled() {
  let result
  try {
    result = spawnSync(FFMPEG_PATH, ['-version'], { encoding: 'utf8' })
  } catch (err) {
    throw new Error(
      `ffmpeg is not installed or not on PATH (${err?.message || err}). ` +
        'Install it with: brew install ffmpeg'
    )
  }
  if (result.error || result.status !== 0) {
    throw new Error(
      'ffmpeg is not installed or not on PATH. Install it with: brew install ffmpeg'
    )
  }
  const firstLine = String(result.stdout || '').split('\n')[0]
  log.info({ version: firstLine }, 'ffmpeg detected')
}

// Stateful per stream; one instance per ffmpeg process. `emit` is
// invoked with each *sampled* JPEG Buffer.
class JpegBoundaryDetector {
  constructor(emit) {
    this.emit = emit
    this.buffer = Buffer.alloc(0)
    this.frameCount = 0
    this.sampledCount = 0
    this.totalBytes = 0
  }

  feed(chunk) {
    this.totalBytes += chunk.length
    this.buffer =
      this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk])

    const firstSoi = indexOfMarker(this.buffer, SOI_0, SOI_1, 0)
    if (firstSoi === -1) {
      // Cap buffer so a runaway stream can't OOM us.
      if (this.buffer.length > 1 << 20) this.buffer = this.buffer.slice(-1024)
      return
    }
    if (firstSoi > 0) this.buffer = this.buffer.slice(firstSoi)

    while (true) {
      const eoi = indexOfMarker(this.buffer, EOI_0, EOI_1, 2)
      if (eoi === -1) break

      const frame = this.buffer.slice(0, eoi + 2)
      this.buffer = this.buffer.slice(eoi + 2)

      const nextSoi = indexOfMarker(this.buffer, SOI_0, SOI_1, 0)
      if (nextSoi === -1) {
        this.buffer = Buffer.alloc(0)
      } else if (nextSoi > 0) {
        this.buffer = this.buffer.slice(nextSoi)
      }

      this._handleFrame(frame)
    }
  }

  _handleFrame(frame) {
    if (frame.length < 4 || frame[0] !== 0xff || frame[1] !== 0xd8) {
      log.warn(
        { length: frame.length, magic: [frame[0], frame[1]] },
        'dropping malformed frame'
      )
      return
    }

    this.frameCount += 1
    if (this.frameCount % config.pipeline.sampleEvery !== 0) return

    this.sampledCount += 1
    log.debug(
      { sampledCount: this.sampledCount, bytes: frame.length },
      'frame sampled'
    )
    this.emit(frame)
  }
}

function indexOfMarker(buf, b0, b1, startFrom) {
  for (let i = startFrom; i < buf.length - 1; i++) {
    if (buf[i] === b0 && buf[i + 1] === b1) return i
  }
  return -1
}

// Stateless factory: builds the ffmpeg command line, spawns it, and
// wires stdout into a JpegBoundaryDetector. Returns an EventEmitter
// that also exposes `.proc` and a `.stop()` helper.
//
// `inputArgs` is the array of ffmpeg arguments BEFORE the encoder
// options. We always append `-an -vf scale=… -f image2pipe -vcodec
// mjpeg -q:v … pipe:1` after them.
function spawnFfmpeg({ inputArgs, sourceLabel = 'input', stdin = 'ignore' } = {}) {
  if (!Array.isArray(inputArgs) || inputArgs.length === 0) {
    throw new TypeError('spawnFfmpeg: `inputArgs` must be a non-empty array')
  }

  const args = [
    '-hide_banner',
    '-loglevel', 'warning',
    '-fflags', 'nobuffer',
    '-flags', 'low_delay',
    ...inputArgs,
    '-an',
    '-vf', `scale=${config.ffmpeg.scale}:${config.ffmpeg.scale}`,
    '-f', 'image2pipe',
    '-vcodec', 'mjpeg',
    '-q:v', String(config.ffmpeg.quality),
    'pipe:1',
  ]

  log.info({ sourceLabel, args }, 'spawning ffmpeg')

  const proc = spawn('ffmpeg', args, { stdio: [stdin, 'pipe', 'pipe'] })
  const emitter = new EventEmitter()
  emitter.proc = proc
  emitter.stop = () => {
    try { proc.kill('SIGTERM') } catch {}
  }

  const detector = new JpegBoundaryDetector((frame) =>
    emitter.emit('frame', frame)
  )
  proc.stdout.on('data', (chunk) => detector.feed(chunk))

  proc.stderr.on('data', (chunk) => {
    const text = chunk.toString('utf8').trim()
    if (text) log.debug({ source: sourceLabel }, text)
  })

  proc.on('error', (err) => {
    log.error({ err }, 'ffmpeg process error')
    emitter.emit('error', err)
  })

  proc.on('exit', (code, signal) => {
    log.warn({ code, signal }, 'ffmpeg exited')
    emitter.proc = null
    emitter.emit('exit', code, signal)
  })

  return emitter
}

module.exports = {
  ensureFfmpegInstalled,
  spawnFfmpeg,
}
