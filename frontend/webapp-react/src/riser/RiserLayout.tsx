import { useEffect, useState, type ReactNode } from 'react'
import { Link, Outlet } from 'react-router-dom'
import type { CreatorProfile } from './data'
import './riser.css'

export function coverStyle(cover: string | null): React.CSSProperties {
  if (!cover) return { background: 'linear-gradient(135deg,#dbbcda,#633562)' }
  return cover.startsWith('linear-gradient')
    ? { background: cover }
    : { backgroundImage: `url(${cover})`, backgroundSize: 'cover', backgroundPosition: 'center' }
}

const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp']

/**
 * Finds an image you dropped into public/riser/<slug>/ named <name>.jpg|jpeg|png|webp.
 * Returns null when there isn't one, so callers fall back to the generated image.
 */
function useUserImage(slug: string, name: string, enabled: boolean): string | null {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    setSrc(null)
    if (!enabled) return
    let cancelled = false
    ;(async () => {
      for (const ext of IMAGE_EXTS) {
        const url = `/riser/${slug}/${name}.${ext}`
        const ok = await new Promise<boolean>(res => {
          const img = new Image()
          img.onload = () => res(true)
          img.onerror = () => res(false)
          img.src = url
        })
        if (ok) { if (!cancelled) setSrc(url); return }
      }
    })()
    return () => { cancelled = true }
  }, [slug, name, enabled])
  return src
}

/** Creator thumbnail: thumbnail.* in public/riser/<slug>/ if present, otherwise the generated cover. */
export function Cover({ profile, className, children }: { profile: CreatorProfile; className: string; children?: ReactNode }) {
  const custom = useUserImage(profile.slug, 'thumbnail', true)
  return <div className={className} style={coverStyle(custom ?? profile.cover)}>{children}</div>
}

/** Profile picture: avatar.* in public/riser/<slug>/ if present, otherwise initials. */
export function Avatar({ profile, large }: { profile: CreatorProfile; large?: boolean }) {
  const src = useUserImage(profile.slug, 'avatar', true)
  // Wide images (e.g. a wordmark logo) are shown whole on white instead of cropped.
  const [isLogo, setIsLogo] = useState(false)
  return (
    <span className={`rz-avatar ${large ? 'rz-avatar-lg' : ''} ${src && isLogo ? 'is-logo' : ''}`}>
      {src
        ? <img src={src} alt="" onLoad={e => {
            const img = e.currentTarget
            setIsLogo(img.naturalWidth / img.naturalHeight > 1.3)
          }} />
        : profile.creator.avatar_initials}
    </span>
  )
}

export function RiserLayout() {
  // The rest of the app constrains #root to a centred column; RISER is full-bleed.
  useEffect(() => {
    const root = document.getElementById('root')
    root?.classList.add('riser-root')
    const prevTitle = document.title
    document.title = 'RISER · Creator Discovery'
    return () => {
      root?.classList.remove('riser-root')
      document.title = prevTitle
    }
  }, [])

  return (
    <div className="riser">
      <header className="rz-topbar">
        <Link to="/riser" className="rz-logo" aria-label="RISER home">
          RISER<span className="rz-logo-dot">.</span>
        </Link>
        <nav className="rz-nav" aria-label="Platform">
          <span className="rz-nav-item">Campaigns</span>
          <Link to="/riser" className="rz-nav-item is-active">Creator discovery</Link>
          <span className="rz-nav-item">Content</span>
          <span className="rz-nav-item">Reporting</span>
        </nav>
      </header>
      <Outlet />
    </div>
  )
}
