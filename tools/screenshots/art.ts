/**
 * Pictures for the screenshots: posters, channel logos and what is "on air".
 *
 * All of it is drawn here, from shapes. A screenshot in a README is published,
 * and a real poster, logo or broadcast in one would be somebody else's work.
 */

export interface Palette {
  /** Sky, from the top down. */
  sky: [string, string, string]
  sun: string
  /** The layers of land, from the horizon to the front. */
  far: string
  near: string
}

export type Setting = 'mountains' | 'sea' | 'city' | 'forest' | 'dunes' | 'space'
export type Prop = 'lighthouse' | 'boat' | 'train' | 'balloon' | 'figure' | 'cabin' | 'rocket' | 'kites'

export interface Picture {
  setting: Setting
  palette: Palette
  props: Prop[]
  seed: number
}

type Random = () => number

/** Small and repeatable: the same seed draws the same picture every time. */
function random(seed: number): Random {
  let state = seed * 2_654_435_761
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

function mix(a: string, b: string, amount: number): string {
  const part = (hex: string, i: number): number => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)
  const channel = (i: number): string =>
    Math.round(part(a, i) + (part(b, i) - part(a, i)) * amount)
      .toString(16)
      .padStart(2, '0')
  return `#${channel(0)}${channel(1)}${channel(2)}`
}

const n = (value: number): string => value.toFixed(1)

export function escape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;')
}

/** A skyline by midpoint displacement, as heights from 0 to 1. */
function ridge(next: Random, roughness: number): number[] {
  let points = [next(), next()]
  let spread = 0.5
  for (let i = 0; i < 7; i++) {
    const finer: number[] = []
    points.forEach((point, j) => {
      finer.push(point)
      const after = points[j + 1]
      if (after !== undefined) finer.push((point + after) / 2 + (next() - 0.5) * spread)
    })
    points = finer
    spread *= roughness
  }
  const low = Math.min(...points)
  const high = Math.max(...points)
  return points.map((point) => (point - low) / (high - low || 1))
}

function land(heights: number[], base: number, rise: number, w: number, h: number, fill: string): string {
  const step = w / (heights.length - 1)
  const line = heights.map((height, i) => `L${n(i * step)} ${n(base - height * rise)}`).join('')
  return `<path d="M0 ${h}${line}L${w} ${h}Z" fill="${fill}"/>`
}

function stars(next: Random, w: number, h: number, count: number): string {
  return Array.from({ length: count }, () => {
    const size = 0.5 + next() ** 4 * 2.4
    return `<circle cx="${n(next() * w)}" cy="${n(next() * h)}" r="${n(size * (w / 1000 + 0.4))}" fill="#fff" opacity="${n(0.25 + next() * 0.7)}"/>`
  }).join('')
}

function pines(next: Random, base: number, size: number, w: number, h: number, fill: string): string {
  let out = ''
  for (let x = -size; x < w + size; x += size * (0.22 + next() * 0.3)) {
    const tall = size * (0.7 + next() * 0.8)
    const wide = tall * 0.24
    let tree = ''
    for (let i = 0; i < 5; i++) {
      const top = base - tall + (tall * i) / 6
      const half = wide * (0.3 + i * 0.19)
      tree += `M${n(x)} ${n(top)}L${n(x + half)} ${n(top + tall * 0.3)}L${n(x - half)} ${n(top + tall * 0.3)}Z`
    }
    out += tree
  }
  return `<path d="${out}M0 ${n(base - size * 0.12)}H${w}V${h}H0Z" fill="${fill}"/>`
}

function towers(next: Random, base: number, tallest: number, w: number, h: number, fill: string, lights: string | null): string {
  let out = ''
  let windows = ''
  for (let x = -20; x < w; ) {
    const wide = tallest * (0.12 + next() * 0.16)
    const tall = tallest * (0.3 + next() ** 1.6 * 0.7)
    out += `M${n(x)} ${h}V${n(base - tall)}H${n(x + wide)}V${h}Z`
    if (next() > 0.7) out += `M${n(x + wide / 2 - 1.5)} ${n(base - tall)}v${n(-tall * 0.16)}h3v${n(tall * 0.16)}Z`
    if (lights !== null) {
      const pitch = tallest * 0.028
      for (let wy = base - tall + pitch; wy < base; wy += pitch * 1.5) {
        for (let wx = x + pitch * 0.7; wx < x + wide - pitch; wx += pitch * 1.2) {
          if (next() > 0.62) windows += `M${n(wx)} ${n(wy)}h${n(pitch * 0.55)}v${n(pitch * 0.75)}h${n(-pitch * 0.55)}Z`
        }
      }
    }
    x += wide + tallest * 0.01 * next()
  }
  return `<path d="${out}" fill="${fill}"/>` + (windows ? `<path d="${windows}" fill="${lights}" opacity=".78"/>` : '')
}

const PROPS: Record<Prop, (x: number, y: number, s: number, dark: string, glow: string) => string> = {
  lighthouse: (x, y, s, dark, glow) =>
    `<path d="M${n(x)} ${n(y - s * 0.93)}L${n(x + s * 3)} ${n(y - s * 1.5)}V${n(y - s * 0.6)}Z" fill="${glow}" opacity=".22"/>` +
    `<path d="M${n(x)} ${n(y - s * 0.93)}L${n(x - s * 3)} ${n(y - s * 1.35)}V${n(y - s * 0.7)}Z" fill="${glow}" opacity=".12"/>` +
    `<path d="M${n(x - s * 0.9)} ${n(y + s * 0.3)}Q${n(x - s * 0.4)} ${n(y - s * 0.12)} ${n(x)} ${n(y - s * 0.08)}T${n(x + s)} ${n(y + s * 0.3)}Z" fill="${dark}"/>` +
    `<path d="M${n(x - s * 0.11)} ${n(y)}L${n(x - s * 0.07)} ${n(y - s * 0.84)}H${n(x + s * 0.07)}L${n(x + s * 0.11)} ${n(y)}Z" fill="${mix(dark, '#ffffff', 0.82)}"/>` +
    `<path d="M${n(x - s * 0.098)} ${n(y - s * 0.26)}L${n(x - s * 0.085)} ${n(y - s * 0.5)}H${n(x + s * 0.085)}L${n(x + s * 0.098)} ${n(y - s * 0.26)}Z" fill="#b8433a"/>` +
    `<rect x="${n(x - s * 0.06)}" y="${n(y - s * 0.99)}" width="${n(s * 0.12)}" height="${n(s * 0.13)}" fill="${glow}"/>` +
    `<path d="M${n(x - s * 0.09)} ${n(y - s * 0.98)}L${n(x)} ${n(y - s * 1.1)}L${n(x + s * 0.09)} ${n(y - s * 0.98)}ZM${n(x - s * 0.1)} ${n(y - s * 0.87)}h${n(s * 0.2)}v${n(s * 0.03)}h${n(-s * 0.2)}Z" fill="${dark}"/>`,
  boat: (x, y, s, dark, glow) =>
    `<path d="M${n(x)} ${n(y - s * 0.95)}Q${n(x + s * 0.5)} ${n(y - s * 0.45)} ${n(x + s * 0.42)} ${n(y - s * 0.16)}H${n(x)}Z" fill="${mix(glow, '#ffffff', 0.55)}"/>` +
    `<path d="M${n(x - s * 0.03)} ${n(y - s * 0.8)}Q${n(x - s * 0.32)} ${n(y - s * 0.4)} ${n(x - s * 0.34)} ${n(y - s * 0.16)}H${n(x - s * 0.03)}Z" fill="${mix(glow, '#ffffff', 0.2)}"/>` +
    `<path d="M${n(x - s * 0.46)} ${n(y - s * 0.12)}H${n(x + s * 0.52)}L${n(x + s * 0.36)} ${n(y + s * 0.06)}H${n(x - s * 0.34)}Z" fill="${dark}"/>`,
  train: (x, y, s, dark, glow) => {
    let out = `<path d="M${n(x - s * 6)} ${n(y)}H${n(x + s * 6)}v${n(s * 0.06)}H${n(x - s * 6)}Z" fill="${dark}"/>`
    for (let i = -5; i <= 5; i++) out += `<path d="M${n(x + i * s * 1.1)} ${n(y)}l${n(s * 0.09)} ${n(s * 4)}h${n(-s * 0.18)}Z" fill="${dark}"/>`
    for (let i = 0; i < 4; i++) {
      const left = x - s * 2 + i * s
      out += `<rect x="${n(left)}" y="${n(y - s * 0.4)}" width="${n(s * 0.95)}" height="${n(s * 0.36)}" rx="${n(s * 0.06)}" fill="${dark}"/>`
      for (let j = 0; j < 4; j++) out += `<rect x="${n(left + s * (0.1 + j * 0.2))}" y="${n(y - s * 0.3)}" width="${n(s * 0.13)}" height="${n(s * 0.13)}" fill="${glow}"/>`
    }
    return out
  },
  balloon: (x, y, s, dark, glow) =>
    `<path d="M${n(x)} ${n(y - s)}C${n(x + s * 0.62)} ${n(y - s)} ${n(x + s * 0.5)} ${n(y - s * 0.3)} ${n(x + s * 0.12)} ${n(y)}H${n(x - s * 0.12)}C${n(x - s * 0.5)} ${n(y - s * 0.3)} ${n(x - s * 0.62)} ${n(y - s)} ${n(x)} ${n(y - s)}Z" fill="#c9503f"/>` +
    `<path d="M${n(x)} ${n(y - s)}C${n(x + s * 0.26)} ${n(y - s)} ${n(x + s * 0.22)} ${n(y - s * 0.3)} ${n(x + s * 0.05)} ${n(y)}H${n(x - s * 0.05)}C${n(x - s * 0.22)} ${n(y - s * 0.3)} ${n(x - s * 0.26)} ${n(y - s)} ${n(x)} ${n(y - s)}Z" fill="${mix(glow, '#ffffff', 0.4)}"/>` +
    `<path d="M${n(x - s * 0.1)} ${n(y)}L${n(x - s * 0.06)} ${n(y + s * 0.16)}M${n(x + s * 0.1)} ${n(y)}L${n(x + s * 0.06)} ${n(y + s * 0.16)}" stroke="${dark}" stroke-width="${n(s * 0.012)}"/>` +
    `<rect x="${n(x - s * 0.08)}" y="${n(y + s * 0.15)}" width="${n(s * 0.16)}" height="${n(s * 0.12)}" rx="${n(s * 0.02)}" fill="${dark}"/>`,
  figure: (x, y, s, dark) =>
    `<circle cx="${n(x)}" cy="${n(y - s * 0.9)}" r="${n(s * 0.09)}" fill="${dark}"/>` +
    `<path d="M${n(x - s * 0.1)} ${n(y - s * 0.78)}Q${n(x)} ${n(y - s * 0.84)} ${n(x + s * 0.1)} ${n(y - s * 0.78)}L${n(x + s * 0.19)} ${n(y - s * 0.26)}H${n(x + s * 0.08)}L${n(x + s * 0.09)} ${n(y)}H${n(x + s * 0.02)}L${n(x)} ${n(y - s * 0.24)}L${n(x - s * 0.03)} ${n(y)}H${n(x - s * 0.1)}L${n(x - s * 0.08)} ${n(y - s * 0.26)}H${n(x - s * 0.18)}Z" fill="${dark}"/>`,
  cabin: (x, y, s, dark, glow) =>
    `<path d="M${n(x - s * 0.5)} ${n(y)}V${n(y - s * 0.4)}H${n(x + s * 0.5)}V${n(y)}Z" fill="${dark}"/>` +
    `<path d="M${n(x - s * 0.62)} ${n(y - s * 0.36)}L${n(x)} ${n(y - s * 0.82)}L${n(x + s * 0.62)} ${n(y - s * 0.36)}ZM${n(x + s * 0.22)} ${n(y - s * 0.9)}h${n(s * 0.12)}v${n(s * 0.34)}h${n(-s * 0.12)}Z" fill="${mix(dark, '#000000', 0.25)}"/>` +
    `<path d="M${n(x - s * 0.32)} ${n(y - s * 0.3)}h${n(s * 0.2)}v${n(s * 0.16)}h${n(-s * 0.2)}ZM${n(x + s * 0.1)} ${n(y - s * 0.3)}h${n(s * 0.2)}v${n(s * 0.16)}h${n(-s * 0.2)}Z" fill="${glow}"/>`,
  rocket: (x, y, s, _dark, glow) =>
    `<path d="M${n(x - s * 0.07)} ${n(y)}Q${n(x)} ${n(y + s * 1.6)} ${n(x + s * 0.07)} ${n(y)}Z" fill="${glow}" opacity=".85"/>` +
    `<path d="M${n(x)} ${n(y - s)}Q${n(x + s * 0.19)} ${n(y - s * 0.7)} ${n(x + s * 0.12)} ${n(y)}H${n(x - s * 0.12)}Q${n(x - s * 0.19)} ${n(y - s * 0.7)} ${n(x)} ${n(y - s)}Z" fill="#e8e6e1"/>` +
    `<path d="M${n(x + s * 0.13)} ${n(y - s * 0.3)}L${n(x + s * 0.27)} ${n(y + s * 0.04)}L${n(x + s * 0.12)} ${n(y)}ZM${n(x - s * 0.13)} ${n(y - s * 0.3)}L${n(x - s * 0.27)} ${n(y + s * 0.04)}L${n(x - s * 0.12)} ${n(y)}Z" fill="#c9503f"/>` +
    `<circle cx="${n(x)}" cy="${n(y - s * 0.6)}" r="${n(s * 0.06)}" fill="#24405e"/>`,
  kites: (x, y, s, dark) =>
    [
      [0, 0, 1, '#d9573f'],
      [1.3, -0.7, 0.7, '#e7b344'],
      [-1.2, -0.9, 0.6, '#4f9d8f']
    ]
      .map(([dx, dy, k, fill]) => {
        const kx = x + (dx as number) * s
        const ky = y + (dy as number) * s
        const ks = s * (k as number)
        return (
          `<path d="M${n(kx)} ${n(ky + ks * 0.5)}Q${n(kx - ks * 0.5)} ${n(ky + ks * 1.5)} ${n(kx + ks * 0.3)} ${n(ky + ks * 2.6)}" stroke="${dark}" stroke-width="${n(ks * 0.03)}" fill="none" opacity=".6"/>` +
          `<path d="M${n(kx)} ${n(ky - ks * 0.6)}L${n(kx + ks * 0.4)} ${n(ky)}L${n(kx)} ${n(ky + ks * 0.6)}L${n(kx - ks * 0.4)} ${n(ky)}Z" fill="${fill}"/>`
        )
      })
      .join('')
}

/** Where a prop stands, as shares of the picture: x, y and size. */
const PLACES: Record<Prop, [number, number, number]> = {
  lighthouse: [0.68, 0.66, 0.34],
  boat: [0.36, 0.76, 0.2],
  train: [0.5, 0.6, 0.12],
  balloon: [0.62, 0.36, 0.24],
  figure: [0.4, 0.86, 0.2],
  cabin: [0.34, 0.79, 0.15],
  rocket: [0.56, 0.44, 0.26],
  kites: [0.5, 0.32, 0.14]
}

/** The picture itself, without a frame or a title. */
export function scene(picture: Picture, w: number, h: number): string {
  const { palette, setting, seed } = picture
  const next = random(seed)
  const id = `s${seed}`
  const unit = Math.min(w, h)
  const horizon = h * 0.6
  const night = setting === 'space' || setting === 'city'
  const sunX = w * (0.25 + next() * 0.5)
  const sunY = horizon - h * (0.06 + next() * 0.2)
  const sunR = unit * (setting === 'space' ? 0.3 : 0.1)

  let body =
    `<defs><linearGradient id="${id}a" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${palette.sky[0]}"/><stop offset=".45" stop-color="${palette.sky[1]}"/><stop offset=".72" stop-color="${palette.sky[2]}"/></linearGradient>` +
    `<radialGradient id="${id}b"><stop offset="0" stop-color="${palette.sun}" stop-opacity=".75"/><stop offset=".3" stop-color="${palette.sun}" stop-opacity=".3"/><stop offset="1" stop-color="${palette.sun}" stop-opacity="0"/></radialGradient>` +
    `<radialGradient id="${id}c" cx=".35" cy=".3"><stop offset="0" stop-color="${mix(palette.sun, '#ffffff', 0.35)}"/><stop offset=".6" stop-color="${palette.sun}"/><stop offset="1" stop-color="${mix(palette.sun, palette.sky[0], 0.75)}"/></radialGradient>` +
    `<filter id="${id}d" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${n(unit * 0.02)}"/></filter></defs>` +
    `<rect width="${w}" height="${h}" fill="url(#${id}a)"/>`

  if (night || seed % 3 === 0) body += stars(next, w, night ? h : h * 0.4, setting === 'space' ? 220 : 90)

  if (setting === 'space') {
    const [px, py] = [w * 0.6, h * 0.36]
    body +=
      `<circle cx="${n(px)}" cy="${n(py)}" r="${n(sunR * 2.1)}" fill="url(#${id}b)" opacity=".5"/>` +
      `<g transform="rotate(-18 ${n(px)} ${n(py)})"><ellipse cx="${n(px)}" cy="${n(py)}" rx="${n(sunR * 1.9)}" ry="${n(sunR * 0.4)}" fill="none" stroke="${palette.sun}" stroke-width="${n(sunR * 0.1)}" opacity=".55"/>` +
      `<circle cx="${n(px)}" cy="${n(py)}" r="${n(sunR)}" fill="url(#${id}c)"/>` +
      `<path d="M${n(px - sunR * 1.9)} ${n(py)}A${n(sunR * 1.9)} ${n(sunR * 0.4)} 0 0 0 ${n(px + sunR * 1.9)} ${n(py)}" fill="none" stroke="${mix(palette.sun, '#ffffff', 0.4)}" stroke-width="${n(sunR * 0.1)}" opacity=".85"/></g>`
  } else {
    body +=
      `<circle cx="${n(sunX)}" cy="${n(sunY)}" r="${n(sunR * 6)}" fill="url(#${id}b)"/>` +
      `<circle cx="${n(sunX)}" cy="${n(sunY)}" r="${n(sunR)}" fill="${mix(palette.sun, '#ffffff', 0.45)}"/>`
    for (let i = 0; i < 6; i++) {
      const cy = h * (0.12 + next() * 0.36)
      body += `<ellipse cx="${n(next() * w)}" cy="${n(cy)}" rx="${n(w * (0.12 + next() * 0.2))}" ry="${n(h * (0.006 + next() * 0.012))}" fill="${mix(palette.sky[2], '#ffffff', 0.35)}" opacity=".35" filter="url(#${id}d)"/>`
    }
  }

  const shade = (amount: number): string => mix(palette.far, palette.near, amount)
  const haze = (y: number): string =>
    `<ellipse cx="${n(w / 2)}" cy="${n(y)}" rx="${w}" ry="${n(h * 0.035)}" fill="${palette.sky[2]}" opacity=".3" filter="url(#${id}d)"/>`

  const props = (): string =>
    picture.props
      .map((prop) => {
        const [x, y, size] = PLACES[prop]
        return PROPS[prop](w * x, h * y, h * size * Math.min(1, (w / h) * 1.15), mix(palette.near, '#000000', 0.25), mix(palette.sun, '#ffe9b0', 0.5))
      })
      .join('')

  const layers = 5
  if (setting === 'mountains' || setting === 'forest' || setting === 'space') {
    for (let i = 0; i < layers; i++) {
      const amount = i / (layers - 1)
      const base = horizon + h * 0.36 * amount * (setting === 'space' ? 0.7 : 1) + h * (setting === 'space' ? 0.14 : 0.04)
      if (i === layers - 1) body += props()
      body +=
        setting === 'forest' && i > 1
          ? pines(next, base, h * (0.1 + amount * 0.16), w, h, shade(amount))
          : land(ridge(next, 0.52), base, h * (0.3 - amount * 0.19), w, h, shade(amount))
      if (i < layers - 1) body += haze(base)
    }
  } else if (setting === 'dunes') {
    for (let i = 0; i < layers; i++) {
      const amount = i / (layers - 1)
      const phase = next() * 9
      const smooth = Array.from({ length: 80 }, (_, j) => 0.5 + 0.5 * Math.sin(j / (13 + i * 4) + phase))
      const base = horizon + h * 0.34 * amount + h * 0.05
      if (i === layers - 1) body += props()
      body += land(smooth, base, h * 0.13, w, h, shade(amount))
    }
  } else if (setting === 'city') {
    body += towers(next, h * 0.8, h * 0.4, w, h, shade(0.1), null) + haze(h * 0.7)
    body += towers(next, h * 0.86, h * 0.44, w, h, shade(0.55), palette.sun) + haze(h * 0.84)
    body += props() + towers(next, h, h * 0.36, w, h, shade(1), palette.sun)
  } else {
    body += land(ridge(next, 0.5), horizon + 2, h * 0.09, w, h, shade(0.1))
    body += `<rect y="${n(horizon)}" width="${w}" height="${n(h - horizon)}" fill="${shade(0.45)}"/>`
    for (let i = 0; i < 150; i++) {
      const depth = next() ** 1.4
      const y = horizon + depth * (h - horizon)
      const wide = w * (0.01 + depth * 0.07) * (0.5 + next())
      const x = sunX + (next() - 0.5) * w * (0.12 + depth * 0.5)
      body += `<rect x="${n(x - wide / 2)}" y="${n(y)}" width="${n(wide)}" height="${n(1 + depth * h * 0.005)}" rx="2" fill="${palette.sun}" opacity="${n(0.7 - depth * 0.45)}"/>`
    }
    for (let i = 0; i < 60; i++) {
      const depth = next()
      body += `<rect x="${n(next() * w)}" y="${n(horizon + depth * (h - horizon))}" width="${n(w * (0.03 + depth * 0.1))}" height="${n(1 + depth * h * 0.004)}" rx="2" fill="${shade(0.95)}" opacity=".35"/>`
    }
    body += props()
  }

  return body
}

/** Grain and darker edges, so flat shapes read as a printed picture. */
function finish(id: string, w: number, h: number): string {
  return (
    `<defs><filter id="${id}g"><feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2" seed="4"/><feColorMatrix values="0 0 0 0 .5  0 0 0 0 .5  0 0 0 0 .5  0 0 0 .5 0"/></filter>` +
    `<radialGradient id="${id}v" cx=".5" cy=".45" r=".8"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".5"/></radialGradient></defs>` +
    `<rect width="${w}" height="${h}" filter="url(#${id}g)" opacity=".16" style="mix-blend-mode:overlay"/>` +
    `<rect width="${w}" height="${h}" fill="url(#${id}v)"/>`
  )
}

export function svg(w: number, h: number, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${body}</svg>`
}

export function still(picture: Picture, w = 1920, h = 1080): string {
  return svg(w, h, scene(picture, w, h) + finish('f', w, h))
}

export type Lettering = 'poster' | 'classic' | 'modern' | 'thin'

const LETTERING: Record<Lettering, { font: string; weight: number; spacing: number; size: number; upper: boolean }> = {
  poster: { font: "Anton, Impact, 'Arial Narrow', sans-serif", weight: 400, spacing: 1, size: 88, upper: true },
  classic: { font: "Lora, Georgia, 'Times New Roman', serif", weight: 600, spacing: 0, size: 68, upper: false },
  modern: { font: "Montserrat, 'Segoe UI', Arial, sans-serif", weight: 800, spacing: -1, size: 62, upper: true },
  thin: { font: "Montserrat, 'Segoe UI Light', Arial, sans-serif", weight: 300, spacing: 9, size: 50, upper: true }
}

/** A film poster: the picture, a title over as many lines as it was given. */
export function poster(picture: Picture, lines: string[], tagline: string, lettering: Lettering, atTop: boolean): string {
  const [w, h] = [600, 900]
  const style = LETTERING[lettering]
  const longest = Math.max(...lines.map((line) => line.length))
  // Rough, but a title only has to stay inside the poster.
  const share = lettering === 'poster' ? 0.46 : lettering === 'classic' ? 0.54 : 0.76
  const size = Math.min(style.size * 1.25, (w - 76) / (longest * share + (longest * style.spacing) / 90))
  const leading = size * 1.08
  const first = atTop ? 60 + size * 0.85 : h - 78 - leading * (lines.length - 1)

  const title = lines
    .map(
      (line, i) =>
        `<text x="300" y="${n(first + i * leading)}" text-anchor="middle" font-family="${style.font}" font-weight="${style.weight}" font-size="${n(size)}" letter-spacing="${style.spacing}" fill="#fff">${escape(style.upper ? line.toUpperCase() : line)}</text>`
    )
    .join('')
  const small = (y: number, text: string, spacing: number): string =>
    `<text x="300" y="${n(y)}" text-anchor="middle" font-family="Montserrat, 'Segoe UI', Arial, sans-serif" font-weight="500" font-size="17" letter-spacing="${spacing}" fill="#fff" opacity=".82">${escape(text.toUpperCase())}</text>`

  return svg(
    w,
    h,
    scene(picture, w, h) +
      finish('f', w, h) +
      `<defs><linearGradient id="t" x1="0" y1="${atTop ? 1 : 0}" x2="0" y2="${atTop ? 0 : 1}"><stop offset=".5" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".72"/></linearGradient></defs>` +
      `<rect width="${w}" height="${h}" fill="url(#t)"/>` +
      title +
      small(atTop ? first + leading * (lines.length - 1) + 44 : h - 36, tagline, 3)
  )
}

export type Mark = 'peak' | 'wave' | 'globe' | 'bars' | 'star' | 'crest' | 'bolt' | 'dots'

const MARKS: Record<Mark, string> = {
  peak: '<path d="M22 86L50 34L64 60L74 44L98 86Z"/>',
  wave: '<path d="M16 50C30 28 46 28 60 46S90 64 104 42V58C90 82 74 80 60 62S30 46 16 68Z"/><path d="M16 78C30 58 46 58 60 74S90 92 104 72V84C90 106 74 104 60 88S30 74 16 94Z" opacity=".6"/>',
  globe: '<g fill="none" stroke="#fff" stroke-width="7"><circle cx="60" cy="60" r="35"/><ellipse cx="60" cy="60" rx="15" ry="35"/><path d="M27 48H93M27 72H93"/></g>',
  bars: '<rect x="26" y="56" width="14" height="32" rx="3"/><rect x="46" y="40" width="14" height="48" rx="3"/><rect x="66" y="28" width="14" height="60" rx="3"/><rect x="86" y="50" width="10" height="38" rx="3" opacity=".6"/>',
  star: '<path d="M60 22L70 48L98 50L76 67L84 95L60 79L36 95L44 67L22 50L50 48Z"/>',
  crest: '<path d="M30 28H90V62Q90 84 60 96Q30 84 30 62Z"/>',
  bolt: '<path d="M68 20L32 66H56L50 100L88 50H64Z"/>',
  dots: '<circle cx="40" cy="42" r="14"/><circle cx="80" cy="42" r="14" opacity=".7"/><circle cx="40" cy="80" r="14" opacity=".7"/><circle cx="80" cy="80" r="14"/>'
}

/** A channel logo: a mark on a colour, and a number where the channel has one. */
export function logo(mark: Mark, colour: string, suffix: string): string {
  const wide = suffix === '' ? 120 : 164
  return svg(
    wide,
    120,
    `<defs><linearGradient id="l" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${mix(colour, '#ffffff', 0.18)}"/><stop offset="1" stop-color="${mix(colour, '#000000', 0.25)}"/></linearGradient></defs>` +
      `<rect width="${wide}" height="120" rx="20" fill="url(#l)"/><g fill="#fff">${MARKS[mark]}</g>` +
      (suffix === ''
        ? ''
        : `<text x="130" y="84" text-anchor="middle" font-family="Montserrat, 'Segoe UI', Arial, sans-serif" font-weight="800" font-size="66" fill="#fff">${escape(suffix)}</text>`)
  )
}

const LABEL = "font-family=\"Montserrat, 'Segoe UI', Arial, sans-serif\""

/** The channel's own mark in the corner of its picture. */
function bug(mark: Mark, text: string): string {
  return (
    `<g transform="translate(1660 56)" fill="#fff" opacity=".88"><g transform="scale(.62)">${MARKS[mark]}</g>` +
    `<text x="82" y="50" ${LABEL} font-weight="700" font-size="34">${escape(text)}</text></g>`
  )
}

/** A football match from the main stand. */
export function match(): string {
  const [w, h] = [1920, 1080]
  const next = random(77)
  const top = 372
  // The pitch in perspective: x and y from 0 to 1 become a place on screen.
  const at = (x: number, y: number): [number, number, number] => {
    const depth = 0.52 + 0.62 * y ** 1.25
    return [w / 2 + (x - 0.5) * 2150 * depth, top + 700 * y ** 1.3, depth]
  }
  const line = (points: [number, number][]): string =>
    `<polyline points="${points.map(([x, y]) => at(x, y).slice(0, 2).map((v) => n(v as number)).join(',')).join(' ')}" fill="none" stroke="#fff" stroke-width="4" opacity=".75"/>`
  const arc = (cx: number, cy: number, rx: number, ry: number, from = 0, to = 1): [number, number][] =>
    Array.from({ length: 41 }, (_, i) => {
      const angle = (from + ((to - from) * i) / 40) * Math.PI * 2
      return [cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry]
    })

  let body = `<rect width="${w}" height="${h}" fill="#0b1424"/><rect y="40" width="${w}" height="290" fill="#16233a"/>`
  let crowd = ''
  const shirts = ['#d8dde6', '#c4473c', '#e0b04a', '#5b7fb0', '#8a93a5', '#2f3e58', '#b9c2d2']
  for (let row = 0; row < 15; row++) {
    for (let x = (row % 2) * 8; x < w; x += 16) {
      if (next() < 0.09) continue
      crowd += `<circle cx="${n(x + next() * 4)}" cy="${n(58 + row * 18 + next() * 4)}" r="6.6" fill="${shirts[Math.floor(next() * shirts.length)]}" opacity="${n(0.32 + row * 0.035)}"/>`
    }
  }
  body += crowd
  body += `<rect y="326" width="${w}" height="46" fill="#0d1a2e"/>`
  const boards = ['ALTO SPORTS', 'HARBOUR LEAGUE', 'VALE NEWS', 'LUMEN CINEMA', 'CREST MUSIC', 'ORION ONE']
  boards.forEach((text, i) => {
    body +=
      `<rect x="${i * 320 + 3}" y="329" width="314" height="40" fill="${['#1d7f68', '#173d6e', '#8f2f2f', '#57357f', '#a36a1c', '#24506b'][i]}"/>` +
      `<text x="${i * 320 + 160}" y="358" text-anchor="middle" ${LABEL} font-weight="800" font-size="24" fill="#fff" opacity=".92">${text}</text>`
  })

  body += `<rect y="${top}" width="${w}" height="${h - top}" fill="#2f7d3b"/>`
  for (let i = 0; i < 14; i += 2) {
    const corners = [at(i / 14, 0), at((i + 1) / 14, 0), at((i + 1) / 14, 1.2), at(i / 14, 1.2)]
    body += `<polygon points="${corners.map(([x, y]) => `${n(x)},${n(y)}`).join(' ')}" fill="#378a44"/>`
  }
  body +=
    line([[0.02, 0.05], [0.98, 0.05], [0.98, 1.1]]) + line([[0.02, 0.05], [0.02, 1.1]]) + line([[0.5, 0.05], [0.5, 1.1]]) +
    line(arc(0.5, 0.52, 0.1, 0.2)) +
    line([[0.02, 0.22], [0.17, 0.22], [0.17, 0.84], [0.02, 0.84]]) + line([[0.98, 0.22], [0.83, 0.22], [0.83, 0.84], [0.98, 0.84]]) +
    line(arc(0.17, 0.53, 0.035, 0.13, 0.75, 1.25)) + line(arc(0.83, 0.53, 0.035, 0.13, 0.25, 0.75))

  const player = (x: number, y: number, shirt: string, shorts: string, stride: number): string => {
    const [px, py, depth] = at(x, y)
    const s = depth * 104
    const skin = ['#e3b48e', '#a56b46', '#c98d62', '#6f4630'][Math.floor(next() * 4)]
    const leg = stride * s * 0.16
    return (
      `<ellipse cx="${n(px + s * 0.16)}" cy="${n(py)}" rx="${n(s * 0.34)}" ry="${n(s * 0.06)}" fill="#0d2a12" opacity=".45"/>` +
      `<path d="M${n(px - s * 0.05)} ${n(py - s * 0.44)}L${n(px - leg - s * 0.03)} ${n(py)}M${n(px + s * 0.05)} ${n(py - s * 0.44)}L${n(px + leg + s * 0.03)} ${n(py - s * 0.03)}" stroke="${shirt}" stroke-width="${n(s * 0.075)}" stroke-linecap="round"/>` +
      `<path d="M${n(px - s * 0.11)} ${n(py - s * 0.78)}L${n(px - s * 0.19 + leg * 0.4)} ${n(py - s * 0.52)}M${n(px + s * 0.11)} ${n(py - s * 0.78)}L${n(px + s * 0.19 - leg * 0.4)} ${n(py - s * 0.54)}" stroke="${skin}" stroke-width="${n(s * 0.055)}" stroke-linecap="round"/>` +
      `<rect x="${n(px - s * 0.12)}" y="${n(py - s * 0.52)}" width="${n(s * 0.24)}" height="${n(s * 0.17)}" rx="${n(s * 0.03)}" fill="${shorts}"/>` +
      `<rect x="${n(px - s * 0.135)}" y="${n(py - s * 0.83)}" width="${n(s * 0.27)}" height="${n(s * 0.36)}" rx="${n(s * 0.06)}" fill="${shirt}"/>` +
      `<circle cx="${n(px)}" cy="${n(py - s * 0.92)}" r="${n(s * 0.08)}" fill="${skin}"/><path d="M${n(px - s * 0.08)} ${n(py - s * 0.93)}a${n(s * 0.08)} ${n(s * 0.08)} 0 0 1 ${n(s * 0.16)} 0Z" fill="#2a1c14"/>`
    )
  }
  const home: [number, number][] = [[0.93, 0.5], [0.45, 0.24], [0.56, 0.4], [0.35, 0.36], [0.62, 0.62], [0.41, 0.58], [0.3, 0.7], [0.7, 0.33], [0.51, 0.83]]
  const away: [number, number][] = [[0.05, 0.52], [0.26, 0.3], [0.39, 0.46], [0.24, 0.55], [0.48, 0.55], [0.37, 0.8], [0.55, 0.28], [0.65, 0.5], [0.6, 0.78]]
  const players = [
    ...home.map(([x, y]) => ({ x, y, shirt: '#e9ecf1', shorts: '#1c2c4c' })),
    ...away.map(([x, y]) => ({ x, y, shirt: '#c33b34', shorts: '#f0f0f0' }))
  ].sort((a, b) => a.y - b.y)
  body += players.map((p) => player(p.x, p.y, p.shirt, p.shorts, 0.4 + next())).join('')
  const [bx, by] = at(0.447, 0.6)
  body += `<ellipse cx="${n(bx + 5)}" cy="${n(by)}" rx="12" ry="4" fill="#0d2a12" opacity=".5"/><circle cx="${n(bx)}" cy="${n(by - 9)}" r="9.5" fill="#fff"/><path d="M${n(bx - 3)} ${n(by - 13)}h6l2 5l-5 4l-5 -4Z" fill="#26303f"/>`

  body +=
    `<g transform="translate(64 60)" ${LABEL} font-weight="800" font-size="36"><rect width="540" height="66" rx="8" fill="#0d1628" opacity=".94"/><rect width="10" height="66" rx="4" fill="#e9ecf1"/>` +
    `<text x="34" y="46" fill="#fff">HAR</text><rect x="134" width="126" height="66" fill="#1d9a7b"/><text x="197" y="46" text-anchor="middle" fill="#fff">2 – 1</text>` +
    `<text x="286" y="46" fill="#fff">VAL</text><rect x="376" width="6" height="66" fill="#c33b34"/><text x="462" y="46" text-anchor="middle" fill="#dfe6f0" font-weight="600">67:12</text></g>`
  return svg(w, h, body + bug('bolt', 'ALTO 1') + finish('f', w, h))
}

/** A news studio. */
export function news(): string {
  const [w, h] = [1920, 1080]
  const next = random(12)
  let body =
    `<defs><linearGradient id="n" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0c2348"/><stop offset=".55" stop-color="#14407a"/><stop offset="1" stop-color="#0a1a36"/></linearGradient>` +
    `<linearGradient id="d" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e8edf5"/><stop offset=".12" stop-color="#9fb2cc"/><stop offset="1" stop-color="#22375a"/></linearGradient></defs>` +
    `<rect width="${w}" height="${h}" fill="url(#n)"/>`
  for (let i = 0; i < 9; i++) body += `<path d="M${n(next() * w)} 0l${n(140 + next() * 200)} 0l-520 ${h}l-${n(140 + next() * 160)} 0Z" fill="#7fb2ff" opacity=".05"/>`
  // The screen behind the presenter shows tonight's harbour.
  const harbour = scene(
    { setting: 'sea', seed: 21, props: ['boat'], palette: { sky: ['#27466f', '#c0785c', '#f3bd7d'], sun: '#ffd792', far: '#5b5668', near: '#1a2a45' } },
    820, 470
  )
  body += `<g transform="translate(980 130)"><rect x="-14" y="-14" width="848" height="498" rx="10" fill="#081327"/><svg width="820" height="470" viewBox="0 0 820 470">${harbour}</svg></g>`
  body +=
    // Presenter, without a face: nobody in particular.
    `<g transform="translate(610 250)"><path d="M-250 560Q-250 330 -110 300L0 270L110 300Q250 330 250 560Z" fill="#1c2638"/>` +
    `<path d="M-62 286L0 420L62 286L40 250H-40Z" fill="#f2f4f8"/><path d="M-14 300H14L22 410L0 444L-22 410Z" fill="#1d9a7b"/>` +
    `<path d="M-62 286L0 420L-34 470L-104 300ZM62 286L0 420L34 470L104 300Z" fill="#141c2b"/>` +
    `<rect x="-40" y="190" width="80" height="90" rx="30" fill="#c08a62"/><ellipse cx="0" cy="126" rx="80" ry="100" fill="#d39c72"/>` +
    `<path d="M-86 130Q-96 0 0 4Q96 0 86 130Q74 70 30 58Q-30 74 -66 66Q-80 90 -86 130Z" fill="#33231b"/></g>` +
    `<path d="M0 800H${w}V${h}H0Z" fill="url(#d)"/><path d="M0 800H${w}v10H0Z" fill="#fff" opacity=".7"/>`
  body +=
    `<g ${LABEL}><rect x="100" y="850" width="1300" height="92" fill="#f4f6fa"/><rect x="100" y="850" width="196" height="92" fill="#c33b34"/><text x="198" y="911" text-anchor="middle" font-weight="800" font-size="40" fill="#fff">LIVE</text>` +
    `<text x="326" y="911" font-weight="700" font-size="40" fill="#14233d">Harbour bridge reopens after two years</text>` +
    `<rect x="100" y="942" width="1300" height="56" fill="#14233d"/><text x="126" y="980" font-weight="500" font-size="28" fill="#dfe8f5">Weather: a clear evening on the coast, wind easing overnight</text></g>`
  return svg(w, h, body + bug('globe', 'VALE') + finish('f', w, h))
}

/** A concert, seen from the crowd. */
export function concert(): string {
  const [w, h] = [1920, 1080]
  const next = random(31)
  let body = `<rect width="${w}" height="${h}" fill="#12081f"/><defs><filter id="b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="16"/></filter></defs>`
  const beams = ['#ff4f8b', '#7d5cff', '#36c6ff', '#ffb545', '#ff4f8b', '#7d5cff', '#36c6ff']
  beams.forEach((colour, i) => {
    const x = 190 + i * 256
    const lean = (next() - 0.5) * 620
    body += `<path d="M${x - 12} 60L${n(x + lean - 170)} 900H${n(x + lean + 170)}L${x + 12} 60Z" fill="${colour}" opacity=".3" filter="url(#b)" style="mix-blend-mode:screen"/><circle cx="${x}" cy="60" r="20" fill="${mix(colour, '#ffffff', 0.6)}"/>`
  })
  body += `<rect y="34" width="${w}" height="14" fill="#2b1c42"/><ellipse cx="960" cy="800" rx="900" ry="150" fill="#ff7db0" opacity=".28" filter="url(#b)"/><rect y="780" width="${w}" height="60" fill="#1b0f2c"/>`
  const player = (x: number, s: number, extra: string): string =>
    `<g transform="translate(${x} 786) scale(${s})" fill="#0b0514"><circle cy="-262" r="30"/><path d="M-46 -222Q0 -244 46 -222L40 -110H30L42 0H12L0 -104L-14 0H-44L-30 -110H-42Z"/>${extra}</g>`
  const guitar = '<path d="M-70 -120q-30 34 6 52q34 12 46 -22l120 -72l-10 -16l-122 62q-22 -20 -40 -4Z"/>'
  body +=
    player(960, 1.12, '<path d="M50 0h8v-226h-8Z"/><path d="M30 -240L56 -230V-216L24 -220Z"/><path d="M-40 -214L-110 -330L-96 -338L-22 -226Z"/>') +
    player(560, 1, guitar) + player(1370, 1, guitar) +
    `<g fill="#0b0514"><rect x="1030" y="690" width="230" height="96" rx="20" opacity=".92"/><circle cx="1144" cy="740" r="56"/><path d="M1040 640h90v10h-90ZM1190 620h90v10h-90Z"/></g>`
  let crowd = ''
  for (let row = 0; row < 3; row++) {
    for (let x = -40; x < w + 40; x += 74 + next() * 34) {
      const y = 900 + row * 74 + next() * 26
      const s = 34 + row * 9
      crowd += `<g fill="${mix('#3a1c4d', '#070310', 0.35 + row * 0.32)}"><circle cx="${n(x)}" cy="${n(y)}" r="${s}"/><rect x="${n(x - s * 1.5)}" y="${n(y + s * 0.8)}" width="${s * 3}" height="400" rx="${s}"/>`
      if (next() > 0.55) crowd += `<path d="M${n(x + s)} ${n(y + s * 1.4)}L${n(x + s * 1.5)} ${n(y - s * 2.6)}h${n(s * 0.5)}L${n(x + s * 1.9)} ${n(y + s * 1.4)}Z"/>`
      crowd += '</g>'
    }
  }
  return svg(w, h, body + crowd + bug('bars', 'CREST') + finish('f', w, h))
}

/** Balloons over the hills, for a documentary. */
export function nature(): string {
  const picture: Picture = {
    setting: 'mountains', seed: 10, props: [],
    palette: { sky: ['#3f6fa8', '#9cc0d8', '#fbe3bd'], sun: '#ffe2a0', far: '#8fa9bd', near: '#1d3a34' }
  }
  const balloon = (x: number, y: number, s: number): string => PROPS.balloon(x, y, s, '#2a2522', '#f3c868')
  return svg(
    1920, 1080,
    scene(picture, 1920, 1080) + balloon(620, 470, 300) + balloon(1190, 330, 170) + balloon(1480, 520, 110) + bug('wave', 'LUMEN') + finish('f', 1920, 1080)
  )
}
