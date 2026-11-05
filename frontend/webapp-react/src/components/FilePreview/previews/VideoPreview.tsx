import { useRef, useState, useEffect, useCallback } from 'react'
import type { FrameDetection, DetectionResult } from '../../../types'
import './VideoPreview.css'

// ─── constants ────────────────────────────────────────────────────────────────

const CLASS_ORDER = [
  'person', 'car', 'truck', 'bus', 'van',
  'motor', 'bicycle', 'tricycle', 'awningtricycle',
  'boat', 'sealion', 'shark', 'objects',
]

const VEHICLE_CLASSES = new Set(['car', 'van', 'truck', 'bus'])

export const VideoPreview = ({
  name,
  url,
  detection,
  loading,
  error,
  onDetect,
}: {
  name: string
  url: string
  detection?: DetectionResult
  loading: boolean
  error?: string
  onDetect: (url: string, name: string) => void
}) => {
  const videoRef = useRef<HTMLVideoElement>(null)
  const rafRef = useRef<number | null>(null)
  const [currentFrame, setCurrentFrame] = useState(0)
  const [classCounts, setClassCounts] = useState<Record<string, number>>({})
  const [vehicleColors, setVehicleColors] = useState<Record<string, string[]>>({})
  const [annotatedUrl, setAnnotatedUrl] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)
  const prevLoadingRef = useRef(false)

  useEffect(() => {
    if (!detection?.annotated_video) {
      setAnnotatedUrl(null)
      return
    }
    const blob = base64ToBlob(detection.annotated_video, 'video/mp4')
    const objUrl = URL.createObjectURL(blob)
    setAnnotatedUrl(objUrl)
    return () => URL.revokeObjectURL(objUrl)
  }, [detection?.annotated_video])

  useEffect(() => {
    const wasLoading = prevLoadingRef.current
    prevLoadingRef.current = loading

    if (loading) {
      setSuccessMsg(null)
      return
    }
    if (wasLoading && detection) {
      const count = detection.frames?.length ?? 0
      setSuccessMsg(`Detection complete — ${count} frames processed`)
      const t = setTimeout(() => setSuccessMsg(null), 5000)
      return () => clearTimeout(t)
    }
  }, [loading, detection])

  // Sync table to video playback position
  const syncTable = useCallback(() => {
    const video = videoRef.current
    const frames = detection?.frames as FrameDetection[] | undefined
    if (!video || !frames?.length) return

    const fps = (detection as DetectionResult)?.fps ?? 25
    // Convert currentTime (seconds) to a frame index by multiplying by fps, flooring to an integer, and clamping within frames array bounds
    const idx = Math.min(Math.floor(video.currentTime * fps), frames.length - 1)
    const frame = frames[idx]

    if (frame) {
      setCurrentFrame(idx)
      const counts: Record<string, number> = {}
      for (const detection of frame.detections) {
        counts[detection.class_name] = (counts[detection.class_name] ?? 0) + 1
      }
      setClassCounts(counts)

      const colors: Record<string, string[]> = {}
      for (const det of frame.detections) {
        if (
          VEHICLE_CLASSES.has(det.class_name) &&
          det.colour_name &&
          det.colour_name !== 'unknown' &&
          det.colour_name !== 'uncertain'
        ) {
          if (!colors[det.class_name]) colors[det.class_name] = []
          colors[det.class_name].push(det.colour_name)
        }
      }
      setVehicleColors(colors)
    }

    rafRef.current = requestAnimationFrame(syncTable)
  }, [detection])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !annotatedUrl) return

    const start = () => { rafRef.current = requestAnimationFrame(syncTable) }
    const stop  = () => { if (rafRef.current) cancelAnimationFrame(rafRef.current) }

    video.addEventListener('play',  start)
    video.addEventListener('pause', stop)
    video.addEventListener('ended', stop)

    return () => {
      video.removeEventListener('play',  start)
      video.removeEventListener('pause', stop)
      video.removeEventListener('ended', stop)
      stop()
    }
  }, [annotatedUrl, syncTable])

  const activeClasses = CLASS_ORDER.filter(
    c => Object.prototype.hasOwnProperty.call(classCounts, c)
  )

  return (
    <div className="vp-card">
      {/* ── header ── */}
      <div className="vp-header">
        <span className="vp-name">{name}</span>
      </div>

      {/* ── body: video + table ── */}
      <div className="vp-body">

        {/* video column */}
        <div className="vp-video-col">
          {annotatedUrl ? (
            <>
              <div className="vp-label">ANNOTATED OUTPUT</div>
              <video
                ref={videoRef}
                src={annotatedUrl}
                controls
                className="vp-player"
              />
            </>
          ) : (
            <>
              <div className="vp-label">SOURCE</div>
              <video src={url} controls className="vp-player" />
            </>
          )}

          <button
            className={`vp-btn ${loading ? 'vp-btn--running' : ''}`}
            onClick={() => onDetect(url, name)}
            disabled={loading}
          >
            {loading ? (
              <><span className="vp-spinner" /> Processing…</>
            ) : (
              detection ? '↺ Re-run Detection' : '▶ Run Detection'
            )}
          </button>

          {error && <p className="vp-error-msg"> {error}</p>}
          {successMsg && <p className="vp-success-msg"> {successMsg}</p>}
        </div>

        {/* detected objects count column */}
        {detection && (
          <div className="vp-table-col">
            <div className="vp-label">
              DETECTIONS — FRAME&nbsp;
              <span className="vp-frame-num">{currentFrame}</span>
            </div>

            {activeClasses.length === 0 ? (
              <p className="vp-empty">No detections in this frame</p>
            ) : (
              <table className="vp-table">
                <thead>
                  <tr>
                    <th>Class</th>
                    <th>Count</th>
                  </tr>
                </thead>
                <tbody>
                  {CLASS_ORDER.map(cls => {
                    const count = classCounts[cls] ?? 0
                    if (count === 0) return null
                    const colorList = vehicleColors[cls] ?? []
                    const colorCounts = colorList.reduce<Record<string, number>>((acc, c) => {
                      acc[c] = (acc[c] ?? 0) + 1
                      return acc
                    }, {})
                    return (
                      <tr key={cls} className="vp-row">
                        <td>
                          {cls}
                          {Object.keys(colorCounts).length > 0 && (
                            <div className="vp-color-tags">
                              {Object.entries(colorCounts).map(([color, n]) => (
                                <span key={color} className="vp-color-tag">
                                  <span
                                    className="vp-color-swatch"
                                    style={{ background: color }}
                                  />
                                  {color}{n > 1 ? ` ×${n}` : ''}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="vp-count">{count}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// ─── helper ───────────────────────────────────────────────────────────────────

function base64ToBlob(b64: string, mime: string): Blob {
  const binary = atob(b64)
  const bytes  = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}