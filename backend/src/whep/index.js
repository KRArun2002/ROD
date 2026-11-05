// Public re-exports for the WHEP module.
// See ./README.md and ../../docs/WhepIntegration.md for the full guide.

const { connectWhep, WhepConnection } = require('./whepClient')
const { ensureFfmpegInstalled, spawnFfmpeg } = require('./frameExtractor')
const { whep: config } = require('../../config')

module.exports = {
  // (onFrame: (jpeg: Buffer) => void, options?: { url?: string })
  //   => Promise<WhepConnection>
  // Connects to the WHEP endpoint, negotiates SDP, and calls onFrame
  // for each sampled JPEG frame. Throws if the connection fails.
  connectWhep,

  // EventEmitter subclass returned by connectWhep.
  // .stop() => Promise<void>  — closes the peer connection and ffmpeg.
  // emits 'error' (Error)     — fired on ICE/DTLS failure or ffmpeg exit;
  //                             connection is dead after this, call connectWhep again.
  WhepConnection,

  // () => void
  // Throws if ffmpeg is not installed or not on PATH. Call once at
  // startup so the failure is loud and early.
  ensureFfmpegInstalled,

  // ({ inputArgs: string[], sourceLabel?: string }) => EventEmitter
  // Lower-level factory: spawns an ffmpeg process with the given input
  // arguments and emits 'frame' (Buffer), 'exit' (code, signal), 'error' (Error).
  spawnFfmpeg,

  // Resolved WHEP config object (url, ffmpeg, pipeline settings).
  // Sourced from backend/config.js.
  config,
}
