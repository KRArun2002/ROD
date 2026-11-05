// WHEP client.
//
// Pulls video (H264, VP8, or VP9) from a WHEP endpoint (e.g. Cloudflare Stream)
// over real WebRTC using `werift` as a Node.js WebRTC peer, then
// pipes the SRTP-decrypted RTP into ffmpeg via the standard "UDP
// loopback + SDP file" trick:
//
//     werift  --(rtp.serialize())-->  dgram socket  -->  ffmpeg
//                                                       (-protocol_whitelist
//                                                         -f sdp -i sdp.txt)
//
// We let ffmpeg do the video -> MJPEG conversion and reuse the
// JPEG-boundary detection in frameExtractor.js (`spawnFfmpeg`).
//
// Lifecycle: `connectWhep(onFrame)` returns a handle exposing
// `stop()` and emitting 'error' on ICE/DTLS failure or ffmpeg exit.
// The caller is responsible for restart-on-error.

const { EventEmitter } = require('node:events')
const dgram = require('node:dgram')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const { RTCPeerConnection, RTCRtpCodecParameters } = require('werift')

const { whep: config } = require('../../config')
const { spawnFfmpeg } = require('./frameExtractor')
const logger = require('../utils/logger')

const log = logger.child({ module: 'whep/client' })

// Video codecs werift will offer to the WHEP server.
// Cloudflare Stream advertises VP8 (PT 120), VP9 (PT 121), H264 (PT 126), and AV1 (PT 99).
// We offer H264 (two profiles), VP8, and VP9 so negotiation succeeds regardless
// of which codec the upstream stream is encoded as.
function buildVideoCodecs() {
  const rtcpFeedback = [
    { type: 'goog-remb' },
    { type: 'ccm', parameter: 'fir' },
    { type: 'nack' },
    { type: 'nack', parameter: 'pli' },
  ]
  return [
    // H264 Constrained Baseline 4.1
    new RTCRtpCodecParameters({
      mimeType: 'video/H264',
      clockRate: 90_000,
      rtcpFeedback,
      parameters:
        'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f',
    }),
    // H264 High 4.1
    new RTCRtpCodecParameters({
      mimeType: 'video/H264',
      clockRate: 90_000,
      rtcpFeedback,
      parameters:
        'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640029',
    }),
    // VP8
    new RTCRtpCodecParameters({
      mimeType: 'video/VP8',
      clockRate: 90_000,
      rtcpFeedback,
    }),
    // VP9
    new RTCRtpCodecParameters({
      mimeType: 'video/VP9',
      clockRate: 90_000,
      rtcpFeedback,
    }),
  ]
}

// Build an SDP file for the ffmpeg UDP loopback using the codec that was
// actually negotiated. mimeType is e.g. 'video/H264', 'video/VP8', 'video/VP9'.
function writeSdpFile({ port, payloadType, mimeType }) {
  const codecName = mimeType.split('/')[1].toUpperCase()

  const lines = [
    'v=0',
    'o=- 0 0 IN IP4 127.0.0.1',
    's=WHEP-relay',
    'c=IN IP4 127.0.0.1',
    't=0 0',
    `m=video ${port} RTP/AVP ${payloadType}`,
    `a=rtpmap:${payloadType} ${codecName}/90000`,
  ]

  // H264 requires a packetization-mode fmtp line; VP8 and VP9 do not.
  if (codecName === 'H264') {
    lines.push(`a=fmtp:${payloadType} packetization-mode=1`)
  }

  lines.push('a=recvonly', '')

  const file = path.join(os.tmpdir(), `whep-${process.pid}-${Date.now()}.sdp`)
  fs.writeFileSync(file, lines.join('\n'))
  return file
}

// Allocate a free UDP/IPv4 port by binding to :0, reading the
// assigned port, then closing.
function allocLocalUdpPort() {
  return new Promise((resolve, reject) => {
    const probe = dgram.createSocket('udp4')
    probe.once('error', reject)
    probe.bind(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })
}

class WhepConnection extends EventEmitter {
  constructor(url) {
    super()
    this.url = url
    this.pc = null
    this.ffmpeg = null
    this.dgram = null
    this.sdpFile = null
    this._stopped = false
  }

  async _bail(reason, err) {
    if (this._stopped) return
    this._stopped = true
    log.warn({ reason }, 'connection lost')
    this.emit('error', err || new Error(reason))
    await this.stop()
  }

  async stop() {
    this._stopped = true
    try { this.ffmpeg?.stop() } catch {}
    try { this.dgram?.close() } catch {}
    try { await this.pc?.close() } catch {}
    this.ffmpeg = null
    this.dgram = null
    this.pc = null
    if (this.sdpFile) {
      try { fs.unlinkSync(this.sdpFile) } catch {}
      this.sdpFile = null
    }
  }

  async connect(onFrame) {
    log.info({ url: this.url }, 'connecting')

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      codecs: { video: buildVideoCodecs() },
    })
    this.pc = pc

    pc.iceConnectionStateChange.subscribe((state) => {
      log.info({ state }, 'ICE state change')
      if (state === 'failed' || state === 'disconnected' || state === 'closed') {
        this._bail(`ICE ${state}`).catch(() => {})
      }
    })

    pc.onTrack.subscribe((track) => this._onTrack(track, onFrame))

    pc.addTransceiver('video', { direction: 'recvonly' })

    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)

    let res
    try {
      res = await fetch(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/sdp' },
        body: offer.sdp,
      })
    } catch (err) {
      throw new Error(`WHEP POST failed: ${err.message}`)
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new Error(`WHEP POST failed: HTTP ${res.status} ${body}`)
    }

    const answerSdp = await res.text()
    log.debug('SDP answer received')

    await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp })
  }

  async _onTrack(track, onFrame) {
    if (track.kind !== 'video') return

    if (!track.codec) {
      // Without a negotiated codec we cannot build a valid SDP for ffmpeg.
      // Cloudflare Stream known payload types: VP8=120, VP9=121, H264=126, AV1=99.
      log.warn(
        'RTP video track has no negotiated codec — cannot build ffmpeg SDP. ' +
        'Expected one of: H264 (PT 126), VP8 (PT 120), VP9 (PT 121).'
      )
      this._bail('no negotiated codec on video track').catch(() => {})
      return
    }

    const payloadType = track.codec.payloadType
    const mimeType    = track.codec.mimeType
    const port        = await allocLocalUdpPort()
    this.sdpFile = writeSdpFile({ port, payloadType, mimeType })

    log.info(
      { payloadType, mimeType, port },
      'RTP track received, piping to ffmpeg'
    )

    const sock = dgram.createSocket('udp4')
    this.dgram = sock

    sock.on('error', (err) => {
      log.error({ err: err.message }, 'dgram error')
      this._bail('dgram error', err).catch(() => {})
    })

    const ff = spawnFfmpeg({
      inputArgs: [
        '-protocol_whitelist', 'file,udp,rtp',
        '-f', 'sdp',
        '-i', this.sdpFile,
      ],
      sourceLabel: 'whep',
    })
    this.ffmpeg = ff

    ff.on('frame', (frame) => {
      log.debug({ bytes: frame.length }, 'JPEG frame emitted')
      onFrame(frame)
    })

    ff.on('exit', (code, signal) => {
      this._bail(`ffmpeg exit code=${code} signal=${signal}`).catch(() => {})
    })
    ff.on('error', (err) => {
      this._bail('ffmpeg error', err).catch(() => {})
    })
    let rtpCount = 0

    track.onReceiveRtp.subscribe((rtp) => {
      rtpCount += 1
      if (rtpCount % 30 === 0) {
        log.debug({ rtpCount }, 'RTP packets received')
      }
      if (this._stopped) return
      try {
        const buf = rtp.serialize()
        sock.send(buf, port, '127.0.0.1')
      } catch (err) {
        this._bail('rtp serialize/send failed', err).catch(() => {})
      }
    })
  }
}

/**
 * Connects to a WHEP endpoint, pulls video RTP (H264, VP8, or VP9),
 * decodes via ffmpeg, and invokes `onFrame(buffer)` per sampled JPEG.
 *
 * Returns a WhepConnection so the caller can `.stop()` it and listen
 * for `'error'` events to drive its own retry/restart loop.
 *
 * @param {(frame: Buffer) => void} onFrame
 * @param {{ url?: string }} [options] - optional override for WHEP_URL.
 * @returns {Promise<WhepConnection>}
 */
async function connectWhep(onFrame, options = {}) {
  if (typeof onFrame !== 'function') {
    throw new TypeError('connectWhep(onFrame): onFrame must be a function')
  }
  const url = options.url || config.url
  if (!url) {
    throw new Error(
      'WHEP URL is not configured. Set WHEP_URL in backend/.env or pass `options.url`.'
    )
  }
  const conn = new WhepConnection(url)
  try {
    await conn.connect(onFrame)
  } catch (err) {
    await conn.stop()
    throw err
  }
  return conn
}

module.exports = {
  connectWhep,
  WhepConnection,
}