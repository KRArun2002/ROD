import './ImagePreview.css'

export const ImagePreview = ({ name, url }: { name: string; url: string }) => {
  return (
    <div className="image-preview">
      <p className="preview-title">{name}</p>
      <img src={url} alt={name} className="image-player" />
    </div>
  )
}