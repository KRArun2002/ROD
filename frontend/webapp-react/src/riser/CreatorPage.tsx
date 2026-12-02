import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { FiArrowLeft, FiExternalLink, FiPlus, FiCheck, FiX, FiMapPin } from 'react-icons/fi'
import {
  colourInfo, formatDuration, formatFollowers, loadProfile, pct, type CreatorProfile,
} from './data'
import { Avatar, Cover } from './RiserLayout'
import { PlatformIcon } from './SearchPage'

export function CreatorPage() {
  const { slug = '' } = useParams()
  const { search } = useLocation()
  const [profile, setProfile] = useState<CreatorProfile | null | undefined>(undefined)
  const [shortlisted, setShortlisted] = useState(false)
  const [lightbox, setLightbox] = useState<number | null>(null)

  useEffect(() => {
    window.scrollTo(0, 0)
    loadProfile(slug).then(setProfile)
  }, [slug])

  useEffect(() => {
    if (lightbox === null || !profile) return
    const n = profile.keyframes.length
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightbox(null)
      if (e.key === 'ArrowRight') setLightbox(i => (i! + 1) % n)
      if (e.key === 'ArrowLeft') setLightbox(i => (i! - 1 + n) % n)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightbox, profile])

  const back = `/riser${search}`

  if (profile === undefined) return <main className="rz-profile"><div className="rz-card is-skeleton rz-skel-tall" /></main>
  if (profile === null) {
    return (
      <main className="rz-profile">
        <div className="rz-empty">
          <h2>We haven't analysed this creator yet.</h2>
          <Link className="rz-btn" to={back}>Back to search</Link>
        </div>
      </main>
    )
  }

  const { creator: c, stats: s, analysis: a } = profile
  return (
    <main className="rz-profile">
      <Link to={back} className="rz-back"><FiArrowLeft aria-hidden /> Back to results</Link>

      <section className="rz-pheader">
        <Cover profile={profile} className="rz-pcover" />
        <div className="rz-pheader-body">
          <Avatar profile={profile} large />
          <div className="rz-pid">
            <div className="rz-ptitle">
              <h1>{c.name}</h1>
              {profile.sample && <span className="rz-tag rz-tag-sample">Sample data</span>}
            </div>
            <p className="rz-pmeta">
              <span><PlatformIcon platform={c.platform} /> {c.handle}</span>
              <span><FiMapPin aria-hidden /> {c.location}</span>
              <span><b>{formatFollowers(c.followers)}</b> followers</span>
            </p>
            <p className="rz-bio">{c.bio}</p>
            <div className="rz-tags">{c.niche.map(n => <span key={n}>{n}</span>)}</div>
          </div>
          <div className="rz-pactions">
            <button type="button" className={`rz-btn ${shortlisted ? 'is-done' : ''}`}
              onClick={() => setShortlisted(v => !v)} aria-pressed={shortlisted}>
              {shortlisted ? <><FiCheck aria-hidden /> Shortlisted</> : <><FiPlus aria-hidden /> Add to shortlist</>}
            </button>
            {!profile.sample && (
              <a className="rz-btn rz-btn-ghost" href={c.channel_url} target="_blank" rel="noreferrer">
                View channel <FiExternalLink aria-hidden />
              </a>
            )}
          </div>
        </div>
      </section>

      <Insights profile={profile} />

      <section className="rz-tiles" aria-label="Key numbers">
        <Tile label="Car screen time" value={pct(s.car_screen_time)}
          sub={`${formatDuration(s.car_seconds)} of ${formatDuration(a.video_duration_s)}`} />
        <Tile label="Distinct cars (est.)" value={String(s.distinct_cars)}
          sub={`tracked across frames · ${s.car_detections} detections`} />
        <Tile label="Peak cars in one frame" value={String(s.peak_cars_in_frame)}
          sub={`avg ${s.avg_cars_when_present} when cars are on screen`} />
        <Tile label="Longest car stretch" value={formatDuration(s.longest_car_stretch_s)}
          sub="continuous time with a car in shot" />
      </section>

      <div className="rz-panels">
        <section className="rz-panel rz-panel-wide">
          <header>
            <h2>Cars on screen across the video</h2>
            <p>Cars detected per sampled frame, {a.sample_fps} frame{a.sample_fps === 1 ? '' : 's'}/sec</p>
          </header>
          <Timeline profile={profile} />
        </section>

        <section className="rz-panel">
          <header>
            <h2>Car colours</h2>
            <p>Share of {s.distinct_cars} distinct cars, majority vote per tracked car</p>
          </header>
          <ColourBars profile={profile} />
        </section>

        <section className="rz-panel">
          <header>
            <h2>How prominent are the cars?</h2>
            <p>Size of the biggest car in frame, across frames with a car</p>
          </header>
          <Prominence profile={profile} />
        </section>
      </div>

      {profile.keyframes.length > 0 && (
        <section className="rz-panel rz-gallery-panel">
          <header>
            <h2>What the model saw</h2>
            <p>Highest-confidence moments, with the detector's boxes and colour labels drawn on</p>
          </header>
          <div className={`rz-gallery ${isPortrait(a.resolution) ? 'is-portrait' : ''}`}>
            {profile.keyframes.map((k, i) => (
              <button type="button" key={k.src} className="rz-shot" onClick={() => setLightbox(i)}>
                <img src={k.src} alt={`Frame at ${formatDuration(k.t)} with ${k.cars} car${k.cars === 1 ? '' : 's'} detected`} loading="lazy" />
                <span className="rz-shot-meta">
                  <b>{formatDuration(k.t)}</b>
                  {k.cars} car{k.cars === 1 ? '' : 's'}
                  {k.colours.map(col => <i key={col} className="rz-swatch" style={{ background: colourInfo(col).hex }} title={colourInfo(col).label} />)}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {lightbox !== null && (
        <div className="rz-lightbox" role="dialog" aria-modal="true" onClick={() => setLightbox(null)}>
          <button type="button" className="rz-lightbox-close" aria-label="Close"><FiX /></button>
          <img src={profile.keyframes[lightbox].src} alt="" onClick={e => e.stopPropagation()} />
          <p>{formatDuration(profile.keyframes[lightbox].t)} · {lightbox + 1} / {profile.keyframes.length} · use ← → keys</p>
        </div>
      )}
    </main>
  )
}

function isPortrait(resolution: string | null) {
  const [w, h] = (resolution ?? '').split('x').map(Number)
  return Boolean(w && h && h > w)
}

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rz-tile">
      <span className="rz-tile-label">{label}</span>
      <span className="rz-tile-value">{value}</span>
      <span className="rz-tile-sub">{sub}</span>
    </div>
  )
}

function Insights({ profile }: { profile: CreatorProfile }) {
  const s = profile.stats
  const lines = useMemo(() => {
    const out: string[] = []
    if (s.car_screen_time === 0) {
      out.push('No cars detected in the analysed content: not a fit for automotive briefs.')
      return out
    }
    out.push(`Cars appear in ${pct(s.car_screen_time)} of the video.`)
    const top2 = s.colours.slice(0, 2)
    if (top2.length) {
      const share = top2.reduce((a, c) => a + c.share, 0)
      const names = top2.map((c, i) => i ? colourInfo(c.colour).label.toLowerCase() : colourInfo(c.colour).label)
      out.push(`${names.join(' and ')} cars make up ${pct(share)} of the cars shown.`)
    }
    const p = s.prominence
    const lead = (Object.entries(p) as [keyof typeof p, number][]).sort((a, b) => b[1] - a[1])[0]
    out.push({
      hero: `Cars are usually the hero of the shot (${pct(p.hero)} of car frames are close-ups).`,
      featured: `Cars are usually featured mid-frame (${pct(p.featured)} of car frames).`,
      background: `Cars mostly sit in the background (${pct(p.background)} of car frames).`,
    }[lead[0]])
    const person = s.classes.find(c => c.class === 'person')
    if (person && person.screen_time > 0.3) out.push(`A person is on screen ${pct(person.screen_time)} of the time: presenter-led content.`)
    return out
  }, [s])

  return (
    <section className="rz-insights" aria-label="Visual profile summary">
      <h2>Visual profile</h2>
      <ul>{lines.map(l => <li key={l}>{l}</li>)}</ul>
    </section>
  )
}

/** Smooth SVG path through points without overshoot (Fritsch–Carlson monotone cubic). */
function monotonePath(pts: [number, number][]): string {
  const n = pts.length
  if (n < 2) return n ? `M${pts[0][0]},${pts[0][1]}` : ''
  const dx: number[] = [], m: number[] = []
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1][0] - pts[i][0])
    m.push((pts[i + 1][1] - pts[i][1]) / dx[i])
  }
  const t: number[] = [m[0]]
  for (let i = 1; i < n - 1; i++) t.push(m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2)
  t.push(m[n - 2])
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue }
    const a = t[i] / m[i], b = t[i + 1] / m[i], h = a * a + b * b
    if (h > 9) { const k = 3 / Math.sqrt(h); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i] }
  }
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], h = dx[i] / 3
    d += `C${(x0 + h).toFixed(1)},${(y0 + t[i] * h).toFixed(1)} ${(x1 - h).toFixed(1)},${(y1 - t[i + 1] * h).toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`
  }
  return d
}

function Timeline({ profile }: { profile: CreatorProfile }) {
  const data = profile.timeline.cars
  const [hover, setHover] = useState<number | null>(null)
  const W = 720, H = 150, PAD_B = 22, PAD_L = 26
  const max = Math.max(1, ...data)
  const n = data.length
  const x = (i: number) => PAD_L + (i / Math.max(1, n - 1)) * (W - PAD_L - 6)
  const y = (v: number) => 8 + (1 - v / max) * (H - PAD_B - 8)
  const line = monotonePath(data.map((v, i) => [x(i), y(v)] as [number, number]))
  const area = `${line}L${x(n - 1)},${y(0)}L${x(0)},${y(0)}Z`
  const binS = profile.analysis.video_duration_s / Math.max(1, n)
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => Math.round(f * (n - 1)))

  return (
    <div className="rz-timeline">
      <svg viewBox={`0 0 ${W} ${H}`} role="img"
        aria-label={`Cars per frame over ${formatDuration(profile.analysis.video_duration_s)}, peaking at ${max}`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={e => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
          const px = ((e.clientX - r.left) / r.width) * W
          setHover(Math.max(0, Math.min(n - 1, Math.round(((px - PAD_L) / (W - PAD_L - 6)) * (n - 1)))))
        }}>
        <defs>
          <linearGradient id="rzArea" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#3b82f6" stopOpacity="0.18" />
            <stop offset="1" stopColor="#3b82f6" stopOpacity="0" />
          </linearGradient>
        </defs>
        {Array.from({ length: max + 1 }, (_, v) => (
          <g key={v}>
            <line x1={PAD_L} x2={W - 6} y1={y(v)} y2={y(v)} className="rz-grid-line" />
            <text x={PAD_L - 8} y={y(v) + 4} className="rz-axis" textAnchor="end">{v}</text>
          </g>
        ))}
        <path d={area} fill="url(#rzArea)" />
        <path d={line} className="rz-line" />
        {ticks.map(i => (
          <text key={i} x={x(i)} y={H - 4} className="rz-axis" textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>
            {formatDuration(i * binS)}
          </text>
        ))}
        {hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={8} y2={y(0)} className="rz-crosshair" />
            <circle cx={x(hover)} cy={y(data[hover])} r="5" className="rz-dot" />
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className="rz-tooltip" style={{ left: `${(x(hover) / W) * 100}%` }}>
          <b>{formatDuration(hover * binS)}</b>
          {data[hover]} car{data[hover] === 1 ? '' : 's'}
        </div>
      )}
    </div>
  )
}

function ColourBars({ profile }: { profile: CreatorProfile }) {
  const cs = profile.stats.colours
  if (!cs.length) return <p className="rz-muted">No car colours to report.</p>
  const max = Math.max(...cs.map(c => c.share))
  return (
    <ul className="rz-bars">
      {cs.map(c => {
        const info = colourInfo(c.colour)
        return (
          <li key={c.colour} title={`${info.label}: ${c.count} car${c.count === 1 ? '' : 's'}`}>
            <span className="rz-bar-label"><i className="rz-swatch" style={{ background: info.hex }} />{info.label}</span>
            <span className="rz-bar-track">
              <span className="rz-bar-fill" style={{ width: `${(c.share / max) * 100}%`, background: info.hex }} />
            </span>
            <span className="rz-bar-value">{pct(c.share)}<small>{c.count}</small></span>
          </li>
        )
      })}
    </ul>
  )
}

function Prominence({ profile }: { profile: CreatorProfile }) {
  const p = profile.stats.prominence
  const [active, setActive] = useState<string | null>(null)
  const rows = [
    { key: 'hero', label: 'Hero', desc: 'Car fills ≥25% of the frame', v: p.hero, cls: 'is-hero' },
    { key: 'featured', label: 'Featured', desc: 'Car fills 6–25% of the frame', v: p.featured, cls: 'is-featured' },
    { key: 'background', label: 'Background', desc: 'Car fills under 6% of the frame', v: p.background, cls: 'is-bg' },
  ]
  if (profile.stats.car_screen_time === 0) return <p className="rz-muted">No cars detected.</p>

  // Donut: one segment per prominence level, 2px surface gap between segments.
  const R = 62, C = 2 * Math.PI * R, GAP = 3
  let offset = 0
  const segments = rows.map(r => {
    const len = r.v * C
    const seg = { ...r, dash: Math.max(0, len - (r.v > 0 && r.v < 1 ? GAP : 0)), offset }
    offset += len
    return seg
  })
  const lead = [...rows].sort((a, b) => b.v - a.v)[0]
  const shown = rows.find(r => r.key === active) ?? lead

  return (
    <div className="rz-prom">
      <div className="rz-donut">
        <svg viewBox="0 0 160 160" role="img" aria-label={rows.map(r => `${r.label} ${pct(r.v)}`).join(', ')}>
          <circle cx="80" cy="80" r={R} className="rz-donut-track" />
          {segments.filter(sg => sg.v > 0).map(sg => (
            <circle key={sg.key} cx="80" cy="80" r={R}
              className={`rz-donut-seg ${sg.cls} ${active && active !== sg.key ? 'is-dim' : ''}`}
              strokeDasharray={`${sg.dash} ${C}`} strokeDashoffset={-sg.offset}
              onMouseEnter={() => setActive(sg.key)} onMouseLeave={() => setActive(null)}>
              <title>{`${sg.label}: ${pct(sg.v)}`}</title>
            </circle>
          ))}
        </svg>
        <div className="rz-donut-centre">
          <b>{pct(shown.v)}</b>
          <span>{shown.label}</span>
        </div>
      </div>
      <ul className="rz-legend">
        {rows.map(r => (
          <li key={r.key} className={active === r.key ? 'is-active' : ''}
            onMouseEnter={() => setActive(r.key)} onMouseLeave={() => setActive(null)}>
            <i className={r.cls} />
            <div><b>{r.label}</b><small>{r.desc}</small></div>
            <span className="rz-legend-value">{pct(r.v)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
