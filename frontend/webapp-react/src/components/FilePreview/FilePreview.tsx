import { useEffect, useState } from 'react'
import type { FileItem, DetectionsMap } from '../../types'
import { VideoPreview } from './previews/VideoPreview'
import { ImagePreview } from './previews/ImagePreview'
const API_BASE = import.meta.env.VITE_API_BASE_URL
import './FilePreview.css'

export function FilePreview() {
  const [files, setFiles] = useState<FileItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [detections, setDetections] = useState<DetectionsMap>({})
  const [loadingDetection, setLoadingDetection] = useState<string | null>(null)
  const [detectionErrors, setDetectionErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    fetch(`${API_BASE}/api/list-docs`)
      .then(r => r.json())
      .then(data => {
        setFiles(data.files)
        setLoading(false)
      })
      .catch(() => {
        setError('Could not load files. Check that the backend service is running.')
        setLoading(false)
      })
  }, [])

  const runDetection = async (url: string, name: string) => {
    setLoadingDetection(name)
    setDetectionErrors(prev => { const next = { ...prev }; delete next[name]; return next })
    try {
      const res = await fetch(`${API_BASE}/api/detect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoUrl: url })
      })
      const data = await res.json()
      if (data.status === 'error') {
        setDetectionErrors(prev => ({ ...prev, [name]: data.message || 'Detection failed.' }))
      } else {
        setDetections(prev => ({ ...prev, [name]: data }))
      }
    } catch {
      setDetectionErrors(prev => ({
        ...prev,
        [name]: 'Could not reach the detection service. Make sure all services are running.',
      }))
    }
    setLoadingDetection(null)
  }

  if (loading) return <p>Loading...</p>
  if (error) return <p>Error: {error}</p>

  return (
    <div className="file-preview-list">
      {files.map(file => {
        const type = file.contentType || ''
        const name = file.name.split('/').pop()!

        if (type.startsWith('video/') || file.name.endsWith('.mp4')) {
          return (
            <VideoPreview
              key={file.name}
              name={name}
              url={file.url}
              detection={detections[name]}
              loading={loadingDetection === name}
              error={detectionErrors[name]}
              onDetect={runDetection}
            />
          )
        }

        if (type.startsWith('image/') || file.name.match(/\.(jpe?g|png|gif|webp)$/i)) {
          return <ImagePreview key={file.name} name={name} url={file.url} />
        }

        return null
      })}
    </div>
  )
}