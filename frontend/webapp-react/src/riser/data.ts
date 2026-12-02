// RISER prototype: creator data, keywords and visual-match scoring.
//
// Real creators are profiles produced offline by inference-service/riser_profile.py
// and served from /public/riser/<slug>/profile.json. Mock creators are clearly
// flagged with `sample: true` and exist only so search filtering is visible.

export type ColourKey =
  | 'black' | 'blue' | 'brown' | 'green' | 'grey_silver' | 'orange'
  | 'pink' | 'purple' | 'red' | 'white' | 'yellow'

export interface ColourStat { colour: ColourKey; count: number; share: number }

export interface Keyframe { src: string; t: number; cars: number; colours: ColourKey[] }

export interface CreatorProfile {
  slug: string
  sample?: boolean
  creator: {
    name: string
    handle: string
    platform: string
    channel_url: string
    location: string
    niche: string[]
    bio: string
    followers: number | null
    avatar_initials: string
    video: { title: string; url: string; published: string }
  }
  analysis: {
    generated_at: string
    model: string
    device: string
    sample_fps: number
    frames_analysed: number
    video_duration_s: number
    resolution: string | null
    processing_s: number
    threshold: number
  }
  stats: {
    car_screen_time: number
    car_seconds: number
    longest_car_stretch_s: number
    avg_cars_when_present: number
    peak_cars_in_frame: number
    distinct_cars: number
    distinct_vehicles: number
    car_detections: number
    avg_car_frame_coverage: number
    prominence: { hero: number; featured: number; background: number }
    colours: ColourStat[]
    classes: { class: string; screen_time: number; detections: number }[]
  }
  timeline: { bin_s: number; cars: number[] }
  keyframes: Keyframe[]
  cover: string | null
}

export const REAL_SLUGS = ['carexpert', 'supercar-blondie']

export const COLOURS: { key: ColourKey; label: string; hex: string }[] = [
  { key: 'black', label: 'Black', hex: '#1d1d1f' },
  { key: 'white', label: 'White', hex: '#f4f4f2' },
  { key: 'grey_silver', label: 'Silver / grey', hex: '#a7abb0' },
  { key: 'red', label: 'Red', hex: '#d0312d' },
  { key: 'blue', label: 'Blue', hex: '#2f5fd0' },
  { key: 'green', label: 'Green', hex: '#2f8f4e' },
  { key: 'yellow', label: 'Yellow', hex: '#f2c230' },
  { key: 'orange', label: 'Orange', hex: '#ef7d22' },
  { key: 'brown', label: 'Brown', hex: '#7a4b2a' },
  { key: 'purple', label: 'Purple', hex: '#7b3fa0' },
  { key: 'pink', label: 'Pink', hex: '#e87fb4' },
]

export const colourInfo = (k: string) =>
  COLOURS.find(c => c.key === k) ?? { key: k as ColourKey, label: k, hex: '#999' }

/** Every keyword the detector can actually produce: the object class plus colours. */
export type Keyword = 'car' | ColourKey
export const KEYWORDS: Keyword[] = ['car', ...COLOURS.map(c => c.key)]
export const keywordLabel = (k: Keyword) =>
  k === 'car' ? 'Car' : `${colourInfo(k).label} car`

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

export interface Match {
  profile: CreatorProfile
  score: number           // 0..1
  reasons: string[]
}

/**
 * Visual match: "car" rewards car screen time; each colour rewards the share of
 * distinct cars in that colour. A creator must show at least one selected
 * keyword to be returned. With nothing selected everyone is returned unranked.
 */
export function rank(profiles: CreatorProfile[], selected: Keyword[]): Match[] {
  const colours = selected.filter(k => k !== 'car') as ColourKey[]
  const wantCar = selected.includes('car')

  const results: Match[] = []
  for (const p of profiles) {
    const s = p.stats
    const reasons: string[] = []
    if (!selected.length) {
      results.push({ profile: p, score: 0, reasons })
      continue
    }
    const hasCars = s.car_screen_time > 0
    // Colour keywords imply cars, so a creator with no cars never matches.
    if (!hasCars) continue

    const parts: number[] = []
    if (wantCar || colours.length) {
      // Saturates around 60% screen time: beyond that a creator is clearly car-centric.
      parts.push(Math.min(1, s.car_screen_time / 0.6))
      if (wantCar) reasons.push(`Cars on screen ${pct(s.car_screen_time)} of the time`)
    }
    if (colours.length) {
      const colourShare = colours.reduce(
        (sum, c) => sum + (s.colours.find(x => x.colour === c)?.share ?? 0), 0)
      if (colourShare === 0) continue
      parts.push(Math.min(1, colourShare / 0.5))
      const top = s.colours.filter(x => colours.includes(x.colour)).sort((a, b) => b.share - a.share)[0]
      if (top) reasons.push(`${pct(top.share)} of cars are ${colourInfo(top.colour).label.toLowerCase()}`)
    }
    const score = parts.reduce((a, b) => a + b, 0) / parts.length
    results.push({ profile: p, score, reasons })
  }
  return results
}

export const pct = (v: number) => `${Math.round(v * 100)}%`

export const formatFollowers = (n: number | null) =>
  n == null ? '—'
    : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`
    : n >= 1_000 ? `${Math.round(n / 1_000)}K` : `${n}`

export const formatDuration = (s: number) => {
  const m = Math.floor(s / 60)
  const sec = Math.round(s % 60)
  return m ? `${m}m ${sec.toString().padStart(2, '0')}s` : `${sec}s`
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

export async function loadRealProfiles(): Promise<CreatorProfile[]> {
  const out = await Promise.all(REAL_SLUGS.map(async slug => {
    try {
      const r = await fetch(`/riser/${slug}/profile.json`, { cache: 'no-store' })
      if (!r.ok) return null
      return (await r.json()) as CreatorProfile
    } catch {
      return null
    }
  }))
  return out.filter((p): p is CreatorProfile => p !== null)
}

export async function loadProfile(slug: string): Promise<CreatorProfile | null> {
  const mock = MOCK_PROFILES.find(p => p.slug === slug)
  if (mock) return mock
  const all = await loadRealProfiles()
  return all.find(p => p.slug === slug) ?? null
}

// ---------------------------------------------------------------------------
// Sample (mock) creators. Fictional, labelled "Sample data" everywhere.
// ---------------------------------------------------------------------------

interface MockSpec {
  slug: string; name: string; handle: string; platform: string; location: string
  niche: string[]; bio: string; followers: number; initials: string
  carTime: number; distinct: number; peak: number
  colours: [ColourKey, number][]
  prominence: [number, number, number]
  person: number
  cover: string            // CSS gradient used instead of a photo
}

const MOCKS: MockSpec[] = [
  {
    slug: 'sample-vanlife-oz', name: 'Van Life Oz', handle: '@vanlife.oz',
    platform: 'YouTube', location: 'Byron Bay, NSW', niche: ['Van life', 'Outdoors'],
    bio: 'Converted van builds and slow travel around Australia.', followers: 148_000, initials: 'VO',
    carTime: 0.18, distinct: 5, peak: 2, colours: [['white', 2], ['green', 2], ['blue', 1]],
    prominence: [0.20, 0.35, 0.45], person: 0.63,
    cover: 'linear-gradient(135deg,#0a3328 0%,#3f7d63 100%)',
  },
  {
    slug: 'sample-run-club-ren', name: 'Run Club Ren', handle: '@runclubren',
    platform: 'Instagram', location: 'Brisbane, QLD', niche: ['Running', 'Fitness'],
    bio: 'Dawn runs, race prep and gear reviews.', followers: 57_000, initials: 'RR',
    carTime: 0.04, distinct: 1, peak: 1, colours: [['black', 1]],
    prominence: [0, 0.2, 0.8], person: 0.92,
    cover: 'linear-gradient(135deg,#f1a983 0%,#dbbcda 100%)',
  },
  {
    slug: 'sample-kitchen-with-kai', name: 'Kitchen with Kai', handle: '@kitchenwithkai',
    platform: 'TikTok', location: 'Melbourne, VIC', niche: ['Food', 'Home cooking'],
    bio: '15-minute dinners for people who hate washing up.', followers: 390_000, initials: 'KK',
    carTime: 0, distinct: 0, peak: 0, colours: [],
    prominence: [0, 0, 0], person: 0.88,
    cover: 'linear-gradient(135deg,#f6d77a 0%,#e48a5b 100%)',
  },
  {
    slug: 'sample-glow-by-mia', name: 'Glow by Mia', handle: '@glowbymia',
    platform: 'Instagram', location: 'Perth, WA', niche: ['Beauty', 'Skincare'],
    bio: 'Honest skincare routines for sensitive skin.', followers: 126_000, initials: 'GM',
    carTime: 0, distinct: 0, peak: 0, colours: [],
    prominence: [0, 0, 0], person: 0.97,
    cover: 'linear-gradient(135deg,#dbbcda 0%,#633562 100%)',
  },
]

function mockTimeline(seed: number, carTime: number, bins = 60): number[] {
  // Deterministic pseudo-random runs so the chart looks like real footage.
  let x = seed
  const rnd = () => ((x = (x * 9301 + 49297) % 233280) / 233280)
  const out: number[] = []
  let on = false
  for (let i = 0; i < bins; i++) {
    if (rnd() < 0.18) on = rnd() < carTime * 1.2
    out.push(on ? 1 + Math.floor(rnd() * 2) : 0)
  }
  return out
}

export const MOCK_PROFILES: CreatorProfile[] = MOCKS.map((m, i) => {
  const total = m.colours.reduce((a, [, c]) => a + c, 0)
  return {
    slug: m.slug,
    sample: true,
    creator: {
      name: m.name, handle: m.handle, platform: m.platform, channel_url: '#',
      location: m.location, niche: m.niche, bio: m.bio, followers: m.followers,
      avatar_initials: m.initials,
      video: { title: 'Sample content (no real video analysed)', url: '#', published: '2026-10-28' },
    },
    analysis: {
      generated_at: '2026-11-06T00:00:00+00:00', model: 'Sample data — not a model output',
      device: '—', sample_fps: 1, frames_analysed: 60, video_duration_s: 60,
      resolution: null, processing_s: 0, threshold: 0.2,
    },
    stats: {
      car_screen_time: m.carTime,
      car_seconds: Math.round(m.carTime * 60),
      longest_car_stretch_s: Math.round(m.carTime * 22),
      avg_cars_when_present: m.peak ? Math.max(1, m.peak - 0.6) : 0,
      peak_cars_in_frame: m.peak,
      distinct_cars: m.distinct,
      distinct_vehicles: m.distinct,
      car_detections: Math.round(m.carTime * 60 * 1.3),
      avg_car_frame_coverage: m.prominence[0] * 0.4 + m.prominence[1] * 0.12,
      prominence: { hero: m.prominence[0], featured: m.prominence[1], background: m.prominence[2] },
      colours: m.colours.map(([colour, count]) => ({ colour, count, share: count / total })),
      classes: [
        { class: 'person', screen_time: m.person, detections: Math.round(m.person * 70) },
        ...(m.carTime ? [{ class: 'car', screen_time: m.carTime, detections: Math.round(m.carTime * 80) }] : []),
      ],
    },
    timeline: { bin_s: 1, cars: m.carTime ? mockTimeline(i + 7, m.carTime) : Array(60).fill(0) },
    keyframes: [],
    cover: m.cover,
  }
})
