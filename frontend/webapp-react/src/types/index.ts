export interface FileItem {
  name: string
  url: string
  contentType: string
  size: number
}

export interface FrameDetection {
  frame: number
  detections: Array<{
    bbox:               [number, number, number, number]
    score:              number
    class_id:           number
    class_name:         string
    track_id?:          number | null
    colour_name?:       string | null
    colour_confidence?: number | null
  }>
}

export interface DetectionResult {
  frames: FrameDetection[]
  annotated_video?: string   // base64 mp4
  fps?: number
}

export type DetectionsMap = Record<string, DetectionResult>