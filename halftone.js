// Halftone helper for the blog: decodes the site's 4-bit memory
// photos (176 × 132) and sets them as a 45° dot screen on a canvas.
//
//   const photo = await loadPhoto('falls')
//   drawHalftone(canvas, photo, {pitch: 6})
//   const stop = developIn(canvas, photo, {pitch: 6}, 420)
//
// Dots scale by area (sqrt), never get clipped at the frame edge when `edge` is
// set (they taper instead), and `develop` grows them in like settling sand.

export const PHOTOS = [
  'suit', 'crossing', 'falls', 'reaching', 'columns', 'neon',
  'pose', 'ceiling', 'mural', 'windows', 'towers', 'classroom',
]

const W = 176, H = 132
const cache = new Map()
const screenCache = new Map()
const stampCache = new Map()
const MAX_SCREENS = 18
const STAMP_BINS = 24
const TAU = Math.PI * 2
const clamp = x => x < 0 ? 0 : x > 1 ? 1 : x
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t) }
export const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

function hash(x, y) {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return h - Math.floor(h)
}

function noise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy)
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1)
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
}

export function loadPhoto(id) {
  if (!cache.has(id)) {
    const p = fetch(`/memories/${id}.bin`)
      .then(r => { if (!r.ok) throw Error(`Could not load ${id}`); return r.arrayBuffer() })
      .then(buffer => {
        const packed = new Uint8Array(buffer)
        if (packed.length !== W * H / 2) throw Error(`Incomplete photo ${id}`)
        const lum = new Float32Array(W * H)
        const hist = new Uint32Array(16)
        for (let i = 0; i < W * H; i++) {
          const level = (packed[i >> 1] >> (i % 2 * 4)) & 15
          hist[level]++
          lum[i] = level
        }
        // Stretch contrast between the 3rd and 97th percentile so every photo prints with real blacks.
        let lo = 0, hi = 15, acc = 0
        while (lo < 15 && (acc += hist[lo]) < W * H * .03) lo++
        acc = 0
        while (hi > lo + 1 && (acc += hist[hi]) < W * H * .03) hi--
        const span = Math.max(2, hi - lo)
        for (let i = 0; i < W * H; i++) lum[i] = clamp((lum[i] - lo) / span)
        return {id, w: W, h: H, lum}
      })
      .catch(err => {
        cache.delete(id)
        throw err
      })
    cache.set(id, p)
  }
  return cache.get(id)
}

// Bilinear luminance lookup, u/v in 0..1.
export function sample(photo, u, v) {
  const x = clamp(u) * (photo.w - 1), y = clamp(v) * (photo.h - 1)
  const x0 = x | 0, y0 = y | 0
  const x1 = Math.min(photo.w - 1, x0 + 1), y1 = Math.min(photo.h - 1, y0 + 1)
  const fx = x - x0, fy = y - y0, L = photo.lum, w = photo.w
  const a = L[y0 * w + x0], b = L[y0 * w + x1], c = L[y1 * w + x0], d = L[y1 * w + x1]
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy
}

// Tiny pre-rendered strip of anti-aliased circles so Canvas 2D stamps dots via
// GPU-batched drawImage instead of tessellating thousands of Bezier arcs per frame.
function getStamp(maxR, ink) {
  const cell = Math.ceil(maxR * 2) + 2
  const key = `${ink}|${cell}|${maxR.toFixed(2)}`
  const hit = stampCache.get(key)
  if (hit) return hit
  const sheet = document.createElement('canvas')
  sheet.width = cell * STAMP_BINS
  sheet.height = cell
  const g = sheet.getContext('2d')
  g.fillStyle = ink
  const half = cell * .5
  for (let i = 0; i < STAMP_BINS; i++) {
    const r = ((i + 1) / STAMP_BINS) * maxR
    g.beginPath()
    g.arc(i * cell + half, half, r, 0, TAU)
    g.fill()
  }
  const stamp = { sheet, cell, half }
  if (stampCache.size >= 12) stampCache.delete(stampCache.keys().next().value)
  stampCache.set(key, stamp)
  return stamp
}

// Precompute static dot positions, darkness, and develop start times once per
// (photo, canvas size, options) so develop animations only run flat array math.
function getScreen(photo, cw, ch, dpr, opts) {
  const {
    pitch = 6, angle = 45, edge = 0, ragged = 0, gain = 1, seed = 0, focusX = .5, focusY = .5,
  } = opts
  // Keep dot scale proportional on very wide desktop screens so dot count stays bounded.
  const effPitch = Math.max(pitch, cw / 78)
  const key = `${photo.id}|${cw}x${ch}|${dpr}|${effPitch.toFixed(2)}|${angle}|${edge}|${ragged}|${gain}|${seed}|${focusX}|${focusY}`
  const hit = screenCache.get(key)
  if (hit) return hit

  // Cover-fit the photo into the box, anchored at focusX/focusY.
  const pa = photo.w / photo.h, ba = cw / ch
  const su = ba > pa ? 1 : ba / pa
  const sv = ba > pa ? pa / ba : 1
  const u0 = (1 - su) * focusX, v0 = (1 - sv) * focusY

  const a = angle * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a)
  const n = Math.ceil(Math.hypot(cw, ch) / effPitch / 2) + 2
  const maxR = effPitch * .56 * dpr
  const minDark = (.35 / maxR) * (.35 / maxR)
  const raw = []

  for (let j = -n; j <= n; j++) {
    for (let i = -n; i <= n; i++) {
      const gx = i * effPitch, gy = j * effPitch
      const x = cw / 2 + gx * ca - gy * sa
      const y = ch / 2 + gx * sa + gy * ca
      if (x < -effPitch || y < -effPitch || x > cw + effPitch || y > ch + effPitch) continue
      let dark = clamp((1 - sample(photo, u0 + x / cw * su, v0 + y / ch * sv) - .5) * gain + .5)
      if (edge > 0) {
        // Dots shrink toward the frame; `ragged` wobbles that line so it never reads as a box.
        let d = Math.min(x, y, cw - x, ch - y)
        if (ragged) d += (noise(x / 64 + seed * 3.1, y / 64 - seed) - .5) * edge * ragged
        let k = smooth(0, edge, d)
        // Scatter dots inside the fade so the edge sifts away like sand instead of cutting.
        if (ragged && k > 0 && k < 1) k = clamp(k + (hash(i * 1.7 + seed, j * 2.3) - .5) * ragged * .9 * (1 - k))
        dark *= k
      }
      if (dark < minDark) continue
      const start = hash(i + seed * 17.3, j - seed * 9.1) * .55
      raw.push(x * dpr, y * dpr, dark, start)
    }
  }

  const screen = { data: Float32Array.from(raw), maxR }
  if (screenCache.size >= MAX_SCREENS) {
    screenCache.delete(screenCache.keys().next().value)
  }
  screenCache.set(key, screen)
  return screen
}

function paintScreen(canvas, screen, pw, ph, { ink = '#070709', paper = '#ffffff', develop = 1 }) {
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph }
  const g = canvas.getContext('2d')
  g.setTransform(1, 0, 0, 1, 0, 0)
  if (paper) { g.fillStyle = paper; g.fillRect(0, 0, pw, ph) } else g.clearRect(0, 0, pw, ph)
  if (develop <= 0) return

  const { data, maxR } = screen
  const { sheet, cell, half } = getStamp(maxR, ink)
  const len = data.length
  const minFrac = .35 / maxR
  if (develop >= 1) {
    for (let k = 0; k < len; k += 4) {
      const frac = Math.sqrt(data[k + 2])
      const bin = Math.min(STAMP_BINS - 1, Math.max(0, (frac * STAMP_BINS - .5) | 0))
      g.drawImage(sheet, bin * cell, 0, cell, cell, data[k] - half, data[k + 1] - half, cell, cell)
    }
  } else {
    for (let k = 0; k < len; k += 4) {
      const u = (develop - data[k + 3]) / .45
      if (u <= 0) continue
      const factor = u >= 1 ? 1 : u * u * (3 - 2 * u)
      const frac = Math.sqrt(data[k + 2] * factor)
      if (frac < minFrac) continue
      const bin = Math.min(STAMP_BINS - 1, Math.max(0, (frac * STAMP_BINS - .5) | 0))
      g.drawImage(sheet, bin * cell, 0, cell, cell, data[k] - half, data[k + 1] - half, cell, cell)
    }
  }
}

/**
 * Draw `photo` into `canvas` (sized by its CSS box) as a halftone.
 * Options: pitch (CSS px between dots), angle (deg), ink, paper (null = transparent),
 * develop (0..1 growth), edge (CSS px taper at the frame edge), ragged (0..1 organic
 * wobble of that taper), gain (contrast),
 * seed (varies the develop pattern), focusX/focusY (cover crop anchor 0..1).
 */
export function drawHalftone(canvas, photo, opts = {}) {
  const cw = canvas.clientWidth, ch = canvas.clientHeight
  if (!cw || !ch || !photo) return
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const pw = Math.round(cw * dpr), ph = Math.round(ch * dpr)
  const screen = getScreen(photo, cw, ch, dpr, opts)
  paintScreen(canvas, screen, pw, ph, opts)
}

/** Animate `develop` from 0 to 1 over `ms`. Returns a cancel function. */
export function developIn(canvas, photo, opts = {}, ms = 420) {
  if (reducedMotion.matches) {
    drawHalftone(canvas, photo, {...opts, develop: 1})
    return () => {}
  }
  const cw = canvas.clientWidth, ch = canvas.clientHeight
  if (!cw || !ch || !photo) return () => {}
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const pw = Math.round(cw * dpr), ph = Math.round(ch * dpr)
  const screen = getScreen(photo, cw, ch, dpr, opts)
  let raf = 0
  const start = performance.now()
  const step = now => {
    const k = Math.min(1, (now - start) / ms)
    paintScreen(canvas, screen, pw, ph, {...opts, develop: 1 - (1 - k) ** 3})
    if (k < 1) raf = requestAnimationFrame(step)
  }
  raf = requestAnimationFrame(step)
  return () => cancelAnimationFrame(raf)
}
