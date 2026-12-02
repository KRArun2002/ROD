import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { FiSearch, FiX, FiCheck, FiYoutube, FiInstagram, FiMusic } from 'react-icons/fi'
import {
  COLOURS, KEYWORDS, MOCK_PROFILES, colourInfo, formatFollowers, keywordLabel,
  loadRealProfiles, pct, rank,
  type CreatorProfile, type Keyword, type Match,
} from './data'
import { Avatar, Cover } from './RiserLayout'

export function PlatformIcon({ platform }: { platform: string }) {
  if (platform === 'YouTube') return <FiYoutube aria-hidden />
  if (platform === 'Instagram') return <FiInstagram aria-hidden />
  return <FiMusic aria-hidden />
}

export function ColourStrip({ profile }: { profile: CreatorProfile }) {
  const cs = profile.stats.colours
  if (!cs.length) return <div className="rz-colour-strip is-empty" aria-hidden />
  return (
    <div className="rz-colour-strip" role="img"
      aria-label={cs.map(c => `${colourInfo(c.colour).label} ${pct(c.share)}`).join(', ')}>
      {cs.map(c => (
        <span key={c.colour} style={{ flexGrow: c.share, background: colourInfo(c.colour).hex }}
          title={`${colourInfo(c.colour).label} · ${pct(c.share)}`} />
      ))}
    </div>
  )
}

export function SearchPage() {
  const [params, setParams] = useSearchParams()
  const selected = useMemo(
    () => (params.get('k')?.split(',').filter(k => KEYWORDS.includes(k as Keyword)) ?? []) as Keyword[],
    [params],
  )
  const [real, setReal] = useState<CreatorProfile[] | null>(null)
  const [query, setQuery] = useState('')
  const [focused, setFocused] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => { loadRealProfiles().then(setReal) }, [])

  const setSelected = (next: Keyword[]) => {
    const p = new URLSearchParams(params)
    if (next.length) p.set('k', next.join(','))
    else p.delete('k')
    setParams(p, { replace: true })
  }
  const toggle = (k: Keyword) =>
    setSelected(selected.includes(k) ? selected.filter(x => x !== k) : [...selected, k])

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    return KEYWORDS.filter(k => !selected.includes(k) &&
      (keywordLabel(k).toLowerCase().includes(q) || k.includes(q.replace(/\s+/g, '_'))))
  }, [query, selected])

  // Ranked by visual match; with no filter, live creators first, then by car screen time.
  const matches: Match[] = useMemo(() => {
    const order = (m: Match) =>
      selected.length ? m.score : (m.profile.sample ? 0 : 1) + m.profile.stats.car_screen_time
    return rank([...(real ?? []), ...MOCK_PROFILES], selected).sort((a, b) => order(b) - order(a))
  }, [real, selected])

  return (
    <main>
      <section className="rz-hero">
        <h1 className="rz-h1">Find creators whose content <em>already</em> features your product.</h1>
        <p className="rz-lede">
          We run object detection over each creator's latest content and index what's actually on
          screen. Pick what your brand needs to see.
        </p>

        <div className={`rz-search ${focused ? 'is-focused' : ''}`} onClick={() => inputRef.current?.focus()}>
          <FiSearch className="rz-search-icon" aria-hidden />
          {selected.map(k => (
            <span key={k} className="rz-token">
              {k !== 'car' && <i className="rz-swatch" style={{ background: colourInfo(k).hex }} />}
              {keywordLabel(k)}
              <button type="button" aria-label={`Remove ${keywordLabel(k)}`}
                onClick={e => { e.stopPropagation(); toggle(k) }}><FiX /></button>
            </span>
          ))}
          <input
            ref={inputRef}
            value={query}
            placeholder={selected.length ? 'Add another keyword…' : 'Try “car”, “red”, “white car”…'}
            onChange={e => setQuery(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setTimeout(() => setFocused(false), 120)}
            onKeyDown={e => {
              if (e.key === 'Enter' && suggestions[0]) { toggle(suggestions[0]); setQuery('') }
              if (e.key === 'Backspace' && !query && selected.length) setSelected(selected.slice(0, -1))
            }}
            aria-label="Search detected objects"
          />
          {selected.length > 0 && (
            <button type="button" className="rz-clear" onClick={e => { e.stopPropagation(); setSelected([]) }}>
              Clear
            </button>
          )}
          {focused && suggestions.length > 0 && (
            <ul className="rz-suggest" role="listbox">
              {suggestions.map(k => (
                <li key={k} role="option" aria-selected={false}
                  onMouseDown={e => { e.preventDefault(); toggle(k); setQuery('') }}>
                  {k === 'car'
                    ? <span className="rz-suggest-kind">Object</span>
                    : <i className="rz-swatch" style={{ background: colourInfo(k).hex }} />}
                  {keywordLabel(k)}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rz-chip-groups">
          <div className="rz-chip-group">
            <span className="rz-chip-label">Objects</span>
            <button type="button" className={`rz-chip ${selected.includes('car') ? 'is-on' : ''}`}
              aria-pressed={selected.includes('car')} onClick={() => toggle('car')}>
              {selected.includes('car') && <FiCheck aria-hidden />} Car
            </button>
            <span className="rz-chip rz-chip-soon" title="Needs a detector trained on these classes">Sneakers · Coffee machine · Logos — soon</span>
          </div>
          <div className="rz-chip-group">
            <span className="rz-chip-label">Car colour</span>
            {COLOURS.map(c => {
              const on = selected.includes(c.key)
              return (
                <button key={c.key} type="button" className={`rz-chip ${on ? 'is-on' : ''}`}
                  aria-pressed={on} onClick={() => toggle(c.key)}>
                  <i className="rz-swatch" style={{ background: c.hex }} />{c.label}
                </button>
              )
            })}
          </div>
        </div>
      </section>

      <section className="rz-results">
        <p className="rz-count" aria-live="polite">
          {matches.length} creator{matches.length === 1 ? '' : 's'}{selected.length ? ' match' : ''}
        </p>

        {real === null ? (
          <div className="rz-grid">{[0, 1, 2].map(i => <div key={i} className="rz-card is-skeleton" />)}</div>
        ) : matches.length === 0 ? (
          <div className="rz-empty">
            <h2>No creators show that combination yet.</h2>
            <p>Try removing a colour, or search for “car” on its own.</p>
            <button type="button" className="rz-btn" onClick={() => setSelected(['car'])}>Search “car”</button>
          </div>
        ) : (
          <div className="rz-grid">
            {matches.map((m, i) => <CreatorCard key={m.profile.slug} match={m} selected={selected}
              index={i} query={params.toString()} />)}
          </div>
        )}
        {real !== null && real.length === 0 && (
          <p className="rz-note">
            No live profiles found yet. Run <code>python riser_profile.py --slug carexpert</code> in
            <code>inference-service/</code> to generate them.
          </p>
        )}
      </section>
    </main>
  )
}

function CreatorCard({ match, selected, index, query }: { match: Match; selected: Keyword[]; index: number; query: string }) {
  const ranked = selected.length > 0
  const showCarStats = selected.includes('car')
  const showColourStats = selected.some(k => k !== 'car')
  const p = match.profile
  const c = p.creator
  const topColour = p.stats.colours[0]
  return (
    <Link to={`/riser/creator/${p.slug}${query ? `?${query}` : ''}`}
      className={`rz-card ${p.sample ? 'is-sample' : 'is-live'}`}
      style={{ animationDelay: `${Math.min(index, 8) * 45}ms` }}>
      <Cover profile={p} className="rz-card-cover">
        {c.niche[0] && (
          <div className="rz-labels"><span className="rz-label">{c.niche[0]}</span></div>
        )}
        {ranked && (
          <span className="rz-match" aria-label={`Visual match ${pct(match.score)}`}>
            <svg viewBox="0 0 36 36" aria-hidden>
              <circle cx="18" cy="18" r="15.5" className="rz-match-track" />
              <circle cx="18" cy="18" r="15.5" className="rz-match-fill"
                strokeDasharray={`${match.score * 97.4} 97.4`} />
            </svg>
            <b>{Math.round(match.score * 100)}</b>
          </span>
        )}
      </Cover>
      <div className="rz-card-body">
        <div className="rz-card-id">
          <Avatar profile={p} />
          <div>
            <h3>{c.name}</h3>
            <p className="rz-handle"><PlatformIcon platform={c.platform} /> {c.handle}</p>
          </div>
          <span className="rz-followers">{formatFollowers(c.followers)}<small>followers</small></span>
        </div>
        {(showCarStats || showColourStats) && (
          <dl className="rz-mini">
            {showCarStats && <>
              <div><dt>Cars on screen</dt><dd>{pct(p.stats.car_screen_time)}</dd></div>
              <div><dt>Distinct cars</dt><dd>{p.stats.distinct_cars}</dd></div>
            </>}
            {showColourStats && (
              <div><dt>Top colour</dt><dd>{topColour ? colourInfo(topColour.colour).label : '—'}</dd></div>
            )}
          </dl>
        )}
        {showColourStats && <ColourStrip profile={p} />}
        {match.reasons.length > 0 && (
          <ul className="rz-reasons">{match.reasons.map(r => <li key={r}><FiCheck aria-hidden />{r}</li>)}</ul>
        )}
        <span className="rz-card-link">View profile →</span>
      </div>
    </Link>
  )
}
