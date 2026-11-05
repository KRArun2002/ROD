// src/components/previews/LivePreview.tsx
import { useRef, useEffect, useState } from 'react'
import { useLiveDetections } from '../../../hooks/useLiveDetections'
import './LivePreview.css'
import { CLASS_ORDER, CLASS_COLORS, VEHICLE_CLASSES } from '../../../constants'
import { FiAlertTriangle } from "react-icons/fi";

const API_BASE      = import.meta.env.VITE_API_BASE_URL

export function LivePreview() {
  const videoRef     = useRef<HTMLVideoElement>(null)
  const canvasRef    = useRef<HTMLCanvasElement>(null)
  const pcRef        = useRef<RTCPeerConnection | null>(null)

  const [active, setActive]         = useState(false)
  const [status, setStatus]         = useState<'idle' | 'connecting' | 'live' | 'error'>('idle')
  const [whepUrl, setWhepUrl]       = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<React.ReactNode>(null)
  const [configLoaded, setConfigLoaded] = useState(false)

  const { detections, inferenceError } = useLiveDetections(active)
  const [seenTrackedObject, setSeenTrackedObject] = useState<Record<string, Set<number>>>({})

  // ── Fetch WHEP URL from backend on mount ─────────────────────────────────
  useEffect(() => {
    fetch(`${API_BASE}/api/config/whep-url`)
      .then((r) => r.json())
      .then((data) => { setWhepUrl(data.url); setConfigLoaded(true) })
      .catch(() => {
        setStatus('error')
        setErrorMessage('Could not load stream configuration from the server.')
        setConfigLoaded(true)
      })
  }, [])

  // ── Start/stop browser-side WHEP connection ──────────────────────────────
  // The browser pulls the live stream directly from Cloudflare via WebRTC.
  // This is the only WHEP connection — the backend no longer pulls its own copy.
  useEffect(() => {
    if (!active || !whepUrl) {
      if (!active) {
        pcRef.current?.close()
        pcRef.current = null
        setStatus('idle')
        setErrorMessage(null)
      }
      return
    }

    setStatus('connecting')
    setErrorMessage(null)

    const pc = new RTCPeerConnection()
    pcRef.current = pc

    pc.addTransceiver('video', { direction: 'recvonly' })

    pc.ontrack = (e) => {
      if (videoRef.current) {
        videoRef.current.srcObject = e.streams[0]
        setStatus('live')
      }
    }

    pc.oniceconnectionstatechange = () => {
      if (
        pc.iceConnectionState === 'failed' ||
        pc.iceConnectionState === 'disconnected'
      ) {
        setStatus('error')
        setErrorMessage('Stream connection lost, the live feed may be offline.')
      }
    }

    ;(async () => {
      try {
        const offer = await pc.createOffer()
        await pc.setLocalDescription(offer)

        const res = await fetch(whepUrl, {
          method:  'POST',
          headers: { 'Content-Type': 'application/sdp' },
          body:    offer.sdp,
        })

        if (!res.ok) {
          setStatus('error')
          setErrorMessage(<><FiAlertTriangle /> Stream server rejected the connection. Check that the WHEP endpoint is active.</>)
          return
        }

        const answerSdp = await res.text()
        await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp })
      } catch {
        setStatus('error')
        setErrorMessage('Failed to connect to the stream server.')
      }
    })()

    return () => {
      pc.close()
      pcRef.current = null
    }
  }, [active, whepUrl])

  // ── Sync canvas size to video element size ───────────────────────────────
  useEffect(() => {
    const video  = videoRef.current
    const canvas = canvasRef.current
    if (!video || !canvas) return

    const observer = new ResizeObserver(() => {
      canvas.width  = video.clientWidth
      canvas.height = video.clientHeight
    })
    observer.observe(video)
    return () => observer.disconnect()
  }, [])

  // ── Draw bounding boxes on the canvas overlay ─────────────────────────────
  // Coordinates returned by Python are in the original frame's pixel space.
  // We scale them to the canvas size here, accounting for any letterbox/pillarbox
  // introduced by CSS object-fit: contain.
  useEffect(() => {
    const canvas = canvasRef.current
    const video  = videoRef.current
    if (!canvas || !video) return

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.clearRect(0, 0, canvas.width, canvas.height)

    if (!detections.length) return

    if (canvas.width === 0 || canvas.height === 0) return

    if (video.videoWidth === 0 || video.videoHeight === 0) return

    const srcW = 640
    const srcH = 640

    const videoAspect  = video.videoWidth  / video.videoHeight
    const canvasAspect = canvas.width / canvas.height

    let drawW = canvas.width
    let drawH = canvas.height
    let offsetX = 0
    let offsetY = 0

    if (videoAspect > canvasAspect) {
      drawH   = canvas.width / videoAspect
      offsetY = (canvas.height - drawH) / 2
    } else {
      drawW   = canvas.height * videoAspect
      offsetX = (canvas.width - drawW) / 2
    }

    const scaleX = drawW / srcW
    const scaleY = drawH / srcH

    ctx.font      = '13px sans-serif'
    ctx.lineWidth = 2

    for (const det of detections) {
      const [x1, y1, x2, y2] = det.bbox
      const color = CLASS_COLORS[det.class_name] ?? '#ffffff'

      let label =
        det.track_id !== undefined && det.track_id !== null
          ? `#${det.track_id} ${det.class_name} ${det.score.toFixed(2)}`
          : `${det.class_name} ${det.score.toFixed(2)}`

      if (
        VEHICLE_CLASSES.has(det.class_name) &&
        det.colour_name &&
        det.colour_name !== 'unknown' &&
        det.colour_name !== 'uncertain'
      ) {
        const pct = det.colour_confidence != null
          ? ` ${Math.round(det.colour_confidence * 100)}%`
          : ''
        label += ` | ${det.colour_name}${pct}`
      }

      const sx1 = offsetX + x1 * scaleX
      const sy1 = offsetY + y1 * scaleY
      const sx2 = offsetX + x2 * scaleX
      const sy2 = offsetY + y2 * scaleY

      const boxW = sx2 - sx1
      const boxH = sy2 - sy1
      if (boxW <= 0 || boxH <= 0) continue

      ctx.strokeStyle = color
      ctx.strokeRect(sx1, sy1, boxW, boxH)

      const labelHeight = 18
      const labelWidth  = ctx.measureText(label).width + 6
      const labelX      = Math.min(sx1, canvas.width  - labelWidth)
      const labelY      = sy1 - labelHeight < 0 ? sy1 + boxH : sy1 - labelHeight

      ctx.fillStyle = color
      ctx.fillRect(labelX, labelY, labelWidth, labelHeight)

      ctx.fillStyle = '#000'
      ctx.fillText(label, labelX + 3, labelY + 14)
    }
  }, [detections])

  // ── Accumulate unique tracked objects seen this session ───────────────────
  useEffect(() => {
    if (!active) {
      setSeenTrackedObject({})
      return
    }

    if (!detections.length) return

    setSeenTrackedObject((prev) => {
      const next: Record<string, Set<number>> = {}

      for (const [className, ids] of Object.entries(prev)) {
        next[className] = new Set(ids)
      }

      for (const det of detections) {
        if (det.track_id === undefined || det.track_id === null) continue
        if (!next[det.class_name]) next[det.class_name] = new Set()
        next[det.class_name].add(det.track_id)
      }

      return next
    })
  }, [detections, active])

  // ── Summaries ─────────────────────────────────────────────────────────────
  const visibleClassCounts = detections.reduce<Record<string, number>>((acc, d) => {
    acc[d.class_name] = (acc[d.class_name] ?? 0) + 1
    return acc
  }, {})

  const coloredVehicles = detections.filter(
    (d) =>
      VEHICLE_CLASSES.has(d.class_name) &&
      d.colour_name &&
      d.colour_name !== 'unknown' &&
      d.colour_name !== 'uncertain'
  )

  const visibleClasses = CLASS_ORDER.filter((c) => visibleClassCounts[c])

  const uniqueTrackedClassCounts = Object.fromEntries(
    Object.entries(seenTrackedObject).map(([className, ids]) => [className, ids.size])
  )

  const uniqueTrackedClasses = CLASS_ORDER.filter((c) => uniqueTrackedClassCounts[c])

  return (
    <div className="vp-card">
      <div className="vp-header">
        <span className="vp-name">Live Feed</span>
        <span className={`lp-badge lp-badge--${status}`}>
          {status.toUpperCase()}
        </span>
      </div>

      <div className="vp-body">
        <div className="vp-video-col">
          <div className="vp-label">LIVE STREAM</div>

          <div className="lp-video-wrapper">
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className="vp-player"
            />
            <canvas ref={canvasRef} className="lp-canvas" />
          </div>

          <button
            className={`vp-btn ${active ? 'vp-btn--running' : ''}`}
            onClick={() => setActive((v) => !v)}
            disabled={!whepUrl}
          >
            {active ? (
              <><span className="vp-spinner" /> Stop</>
            ) : (
              '▶ Start Live Detection'
            )}
          </button>

          {status === 'error' && errorMessage && (
            <p className="lp-error-msg">{errorMessage}</p>
          )}
          {inferenceError && (
            <p className="lp-error-msg">{inferenceError}</p>
          )}
          {configLoaded && !whepUrl && status !== 'error' && (
            <p className="lp-hint">No live stream is configured on this server.</p>
          )}
        </div>

        <div className="vp-table-col">
          <div className="vp-label">DETECTED OBJECTS</div>

          <div className="vp-label">CURRENTLY VISIBLE</div>

          {visibleClasses.length === 0 ? (
            <p className="vp-empty">
              {active ? 'No visible detections' : 'Start detection to view objects'}
            </p>
          ) : (
            <table className="vp-table">
              <thead>
                <tr><th>Class</th><th>Visible</th></tr>
              </thead>
              <tbody>
                {visibleClasses.map((cls) => (
                  <tr key={cls} className="vp-row">
                    <td>{cls}</td>
                    <td className="vp-count">{visibleClassCounts[cls]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {active && coloredVehicles.length > 0 && (
            <>
              <div className="vp-label" style={{ marginTop: '1rem' }}>VEHICLE COLORS</div>
              <table className="vp-table">
                <thead>
                  <tr><th>Vehicle</th><th>Color</th></tr>
                </thead>
                <tbody>
                  {coloredVehicles.map((det, i) => (
                    <tr key={i} className="vp-row">
                      <td>
                        {det.track_id != null ? `#${det.track_id} ` : ''}
                        {det.class_name}
                      </td>
                      <td>
                        <span
                          className="lp-color-swatch"
                          style={{ background: det.colour_name! }}
                        />
                        {det.colour_name}
                        {det.colour_confidence != null && (
                          <span className="lp-color-conf">
                            {' '}{Math.round(det.colour_confidence * 100)}%
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          <div className="vp-label" style={{ marginTop: '1rem' }}>UNIQUE SEEN THIS SESSION</div>

          {uniqueTrackedClasses.length === 0 ? (
            <p className="vp-empty">
              {active ? 'No tracked objects yet' : 'Start detection to track objects'}
            </p>
          ) : (
            <table className="vp-table">
              <thead>
                <tr><th>Class</th><th>Unique</th></tr>
              </thead>
              <tbody>
                {uniqueTrackedClasses.map((cls) => (
                  <tr key={cls} className="vp-row">
                    <td>{cls}</td>
                    <td className="vp-count">{uniqueTrackedClassCounts[cls]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  )
}