// src/hooks/useLiveDetections.ts
import { useEffect, useState } from 'react'

const API_BASE = import.meta.env.VITE_API_BASE_URL
const PYTHON_BASE = import.meta.env.VITE_PYTHON_URL

export interface Detection {
  bbox:               [number, number, number, number]
  score:              number
  class_id:           number
  class_name:         string
  track_id?:          number | null
  colour_name?:       string | null
  colour_confidence?: number | null
}

export function useLiveDetections(active: boolean) {
  const [detections, setDetections] = useState<Detection[]>([])
  const [inferenceError, setInferenceError] = useState<string | null>(null)

  useEffect(() => {
    if (!active) {
      setDetections([])
      setInferenceError(null)
      return
    }

    let cancelled = false
    let source: EventSource | null = null

    const startLive = async () => {
      try {
        await fetch(`${API_BASE}/api/live/start`, { method: 'POST' })
      } catch (err) {
        console.error('[useLiveDetections] failed to start live stream:', err)
        setInferenceError('Could not reach the backend to start inference.')
        return
      }
      if (cancelled) return

      // SSE now comes directly from Python instead of Node
      source = new EventSource(`${PYTHON_BASE}/detections/stream`)

      source.addEventListener('detections', (evt) => {
        try {
          const data = JSON.parse((evt as MessageEvent).data)
          setDetections(data.detections ?? [])
          setInferenceError(null)
        } catch (err) {
          console.error('[useLiveDetections] bad SSE payload:', err)
        }
      })

      source.onerror = (err) => {
        console.error('[useLiveDetections] SSE error:', err)
        setInferenceError('Lost connection to the inference service.')
      }
    }
    startLive()

    return () => {
      cancelled = true
      source?.close()
      ;(async () => {
        try {
          await fetch(`${API_BASE}/api/live/stop`, { method: 'POST' })
        } catch (err) {
          console.error('[useLiveDetections] failed to stop live stream:', err)
        }
      })()
    }
  }, [active])

  return { detections, inferenceError }
}