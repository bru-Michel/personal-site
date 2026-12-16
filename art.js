import lyrics from './lyrics.txt?raw'
import {memoryField, sampleMemoryField} from './memories.js'

const stage = document.querySelector('#art')
const stageBox = document.querySelector('#stage')
const video = document.querySelector('video')
const ctx = stage.getContext('2d', {alpha: false})
const sampler = document.createElement('canvas').getContext('2d', {willReadFrequently: true})

const opening = new Image()
opening.onload = () => { if (video.readyState < 2) paint(0) }
opening.src = '/opening.webp'

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

// --- Flowing song text substrate (zero slash separators) ---
const rawLines = lyrics.trim().split(/\r?\n/).map(s => s.trim())
const lineGroups = [
  [0,2],[3],[4,5],[6],[7],[8],[9],[10],[11],[12],[13],[14],
  [15],[16],[17],[18],[19],[20],[21],[22],[23],[24],
]
const phrases = lineGroups.map(([a, b = a]) => rawLines.slice(a, b + 1).join(' ').toUpperCase())
const LYRIC_TAPE = phrases.join('   ') + '   '
const UNIQUE_CHARS = Array.from(new Set(LYRIC_TAPE)).filter(ch => ch !== ' ')
const CHAR_MAP = new Map(UNIQUE_CHARS.map((ch, i) => [ch, i]))
const TAPE_INDICES = Int16Array.from(LYRIC_TAPE, ch => ch === ' ' ? -1 : CHAR_MAP.get(ch))
const TAPE_LEN = TAPE_INDICES.length
const MICRO_CHARS = [...UNIQUE_CHARS.filter(ch => /[A-Z]/.test(ch)), '+', '·', ':']

// --- Daniel Shubin vibrant algorithmic accent palette (sampled from reference pin) ---
const SHUBIN_PALETTE = [
  {bg: '#e42498', ink: '#ffffff'}, // electric magenta
  {bg: '#1cd8e8', ink: '#070709'}, // vivid cyan
  {bg: '#4ce028', ink: '#070709'}, // acid lime
  {bg: '#2a4ae6', ink: '#ffffff'}, // cobalt blue
  {bg: '#7c2ae0', ink: '#ffffff'}, // deep violet
  {bg: '#e02446', ink: '#ffffff'}, // crimson
  {bg: '#18b858', ink: '#ffffff'}, // emerald
  {bg: '#e49a24', ink: '#070709'}, // ochre gold
  {bg: '#e86276', ink: '#ffffff'}, // coral pink
  {bg: '#349488', ink: '#ffffff'}, // slate teal
  {bg: '#86e8c6', ink: '#070709'}, // pastel mint
  {bg: '#7888f0', ink: '#ffffff'}, // periwinkle
  {bg: '#b4e028', ink: '#070709'}, // chartreuse
  {bg: '#d644c2', ink: '#ffffff'}, // orchid
  {bg: '#3c90f0', ink: '#ffffff'}, // cerulean
  {bg: '#b47e36', ink: '#ffffff'}, // warm bronze
  {bg: '#5c368e', ink: '#ffffff'}, // plum
  {bg: '#44c678', ink: '#070709'}, // jade
]
const CORD_PALETTE = [
  {bg: '#ff5a14', ink: '#ffffff'},
  {bg: '#ff7a18', ink: '#ffffff'},
  {bg: '#ff9624', ink: '#070709'},
  {bg: '#eb4418', ink: '#ffffff'},
]

// Token enum for the compiled text matrix
const T_EMPTY = 0
const T_SOLID = 1
const T_PUNCH_DOT = 2
const T_PUNCH_RING = 3
const T_PUNCH_CHAR = 4
const T_STIPPLE = 5
const T_COLOR = 6
const T_CORD = 7
const T_DOT = 8
const T_LYRIC_BOLD = 9
const T_LYRIC = 10
const T_PLUS = 11
const T_DASH = 12
const T_GHOST_LYRIC = 13
const T_GHOST_PLUS = 14
const T_GHOST_DASH = 15

const TOKEN_ASCII = [' ', '█', '◉', '▣', '▓', '▒', '■', '◆', '●', 'A', 'a', '+', '—', '.', '+', '-']

let width = 0, height = 0, scale = 1, album = [], lastPaint = 0, lastStepNow = 0
let frameWidth = 0, frameHeight = 0, frameX = 0, frameY = 0
let cell = 13, cols = 0, rows = 0, offX = 0, offY = 0
let sampW = 0, sampH = 0
let cachedSource = null, cachedTime = -1

// Per-cell semantic buffers
let fgBuf, prevFgBuf, lumaBuf, warmBuf, gradBuf, motionBuf
let cellHash, rowPhase, rowStyle
// Compiled text-matrix frame buffers (the engine literally compiles & renders from text!)
let tokBuf, chBuf, colBuf, alphaBuf
// Hover sand-sifting field buffers (on grid cells)
let revBuf, dispXBuf, dispYBuf, velXBuf, velYBuf, grainBuf

// Pre-rendered Retina typographic sprite sheet
let atlas = null

// Album crossfade state (unveiled on accelerated sand-sift hover)
let photoIdxA = 0, photoIdxB = 0, photoMix = 1, photoFadeStart = -99, photoFadeDur = 1.4
let nextAutoSwitch = 14, idleHandle = 0

// Interactive pointer, character-only hover inversion & acceleration-gated sand-sift state
let ptrX = -999, ptrY = -999, ptrPrevX = -999, ptrPrevY = -999
let ptrVX = 0, ptrVY = 0, ptrSpeed = 0, ptrActive = false, ptrPresence = 0, ptrIsTouch = false
let glowX = -999, glowY = -999, glowPresence = 0
let siftEnergy = 0, stillTime = 0, sandEnergy = 0
let inverted = false, invertHold = 0
let userInteracted = false

const clamp = x => Math.max(0, Math.min(1, x))
function smooth(a, b, value) {
  const x = clamp((value - a) / (b - a))
  return x * x * (3 - 2 * x)
}
function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123
  return s - Math.floor(s)
}
function hash3(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123
  return s - Math.floor(s)
}
function noise2(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y)
  const fx = x - xi, fy = y - yi
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy)
  const a = hash3(xi, yi, z), b = hash3(xi + 1, yi, z)
  const c = hash3(xi, yi + 1, z), d = hash3(xi + 1, yi + 1, z)
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy
}

// Build crisp Retina typographic sprite atlas:
// solid blocks, white-punched circles/rings/lyrics, 100% micro-text stipple, colored lyric tiles,
// bold dots, Swiss +, edge-to-edge joining —, and full song alphabet in 3 weights/tones.
function buildAtlas() {
  const dpr = Math.min(2, Math.max(1, scale))
  const tile = Math.max(8, Math.round(cell * dpr))
  const nChars = UNIQUE_CHARS.length
  const nStipple = 16
  const nCols = Math.max(nChars, nStipple, SHUBIN_PALETTE.length, 8)
  const nRows = 8
  const c = document.createElement('canvas')
  c.width = nCols * tile
  c.height = nRows * tile
  const g = c.getContext('2d')
  g.textAlign = 'center'
  g.textBaseline = 'middle'

  const cx = col => col * tile + tile * .5
  const cy = row => row * tile + tile * .5

  // Row 0: Core geometric & Swiss typographic primitives
  // 0: SOLID jet-black block
  g.fillStyle = '#060608'
  g.fillRect(0, 0, tile, tile)

  // 1: PUNCH_DOT (black block with crisp white circle punched out — iconic pin texture!)
  g.fillStyle = '#060608'
  g.fillRect(tile, 0, tile, tile)
  g.fillStyle = '#ffffff'
  g.beginPath()
  g.arc(cx(1), cy(0), tile * .34, 0, Math.PI * 2)
  g.fill()

  // 2: PUNCH_RING (black block with crisp white square/ring punch)
  g.fillStyle = '#060608'
  g.fillRect(tile * 2, 0, tile, tile)
  g.strokeStyle = '#ffffff'
  g.lineWidth = Math.max(1.2, tile * .11)
  const pad = tile * .24
  g.strokeRect(tile * 2 + pad, pad, tile - pad * 2, tile - pad * 2)

  // 3: DOT (crisp jet-black filled circle)
  g.fillStyle = '#070709'
  g.beginPath()
  g.arc(cx(3), cy(0), tile * .35, 0, Math.PI * 2)
  g.fill()

  // 4: PLUS (razor-clean Swiss crosshair +)
  const arm = Math.max(2, Math.round(tile * .27))
  const lw = Math.max(1, Math.round(tile * .085))
  g.fillStyle = '#08080c'
  g.fillRect(Math.round(cx(4) - arm), Math.round(cy(0) - lw * .5), arm * 2, lw)
  g.fillRect(Math.round(cx(4) - lw * .5), Math.round(cy(0) - arm), lw, arm * 2)

  // 5: DASH (edge-to-edge horizontal rule — joins seamlessly into scanlines —————)
  g.fillStyle = '#08080c'
  g.fillRect(tile * 5, Math.round(cy(0) - lw * .5), tile, lw)

  // 6: GHOST_PLUS
  g.fillStyle = '#8b909e'
  g.fillRect(Math.round(cx(6) - arm), Math.round(cy(0) - lw * .5), arm * 2, lw)
  g.fillRect(Math.round(cx(6) - lw * .5), Math.round(cy(0) - arm), lw, arm * 2)

  // 7: GHOST_DASH
  g.fillStyle = '#8b909e'
  g.fillRect(tile * 7, Math.round(cy(0) - lw * .5), tile, lw)

  // Row 1: PUNCH_CHAR (jet-black block with crisp knocked-out WHITE song lyric character)
  const punchSize = Math.round(tile * .72)
  g.font = `780 ${punchSize}px "Inter Variable", sans-serif`
  for (let i = 0; i < nChars; i++) {
    g.fillStyle = '#060608'
    g.fillRect(i * tile, tile, tile, tile)
    g.fillStyle = '#ffffff'
    g.fillText(UNIQUE_CHARS[i], cx(i), cy(1) + tile * .04)
  }

  // Row 2: STIPPLE (16 dense microscopic lyric-text clusters — 100% built from tiny characters!)
  const microSize = Math.max(4, Math.round(tile * .30))
  g.font = `820 ${microSize}px "Inter Variable", sans-serif`
  g.fillStyle = '#060608'
  for (let v = 0; v < nStipple; v++) {
    const ox = v * tile, oy = 2 * tile
    const count = 24 + ((v * 5) % 10)
    for (let k = 0; k < count; k++) {
      const rx = hash3(v + 1, k * 3.1, 1.7)
      const ry = hash3(v + 1, k * 5.7, 9.3)
      const px = ox + 1.4 + rx * (tile - 2.8)
      const py = oy + 1.4 + ry * (tile - 2.8)
      const ch = MICRO_CHARS[(v * 7 + k * 3) % MICRO_CHARS.length]
      g.fillText(ch, px, py)
    }
  }

  // Row 3: CHAR_BOLD (jet-black Inter 760)
  const boldSize = Math.round(tile * .75)
  g.font = `760 ${boldSize}px "Inter Variable", sans-serif`
  g.fillStyle = '#070709'
  for (let i = 0; i < nChars; i++) {
    g.fillText(UNIQUE_CHARS[i], cx(i), cy(3) + tile * .04)
  }

  // Row 4: CHAR_REG (jet-black Inter 540 — clean Swiss weight matching + and —)
  const regSize = Math.round(tile * .72)
  g.font = `540 ${regSize}px "Inter Variable", sans-serif`
  g.fillStyle = '#08080c'
  for (let i = 0; i < nChars; i++) {
    g.fillText(UNIQUE_CHARS[i], cx(i), cy(4) + tile * .04)
  }

  // Row 5: CHAR_GHOST (crisp slate-graphite Inter 540 for clean slow-hover lyrics & wake)
  g.font = `540 ${regSize}px "Inter Variable", sans-serif`
  g.fillStyle = '#4c505e'
  for (let i = 0; i < nChars; i++) {
    g.fillText(UNIQUE_CHARS[i], cx(i), cy(5) + tile * .04)
  }

  // Row 6: SHUBIN_PALETTE solid color blocks
  for (let i = 0; i < SHUBIN_PALETTE.length; i++) {
    g.fillStyle = SHUBIN_PALETTE[i].bg
    g.fillRect(i * tile, 6 * tile, tile, tile)
  }

  // Row 7: CORD_PALETTE vibrant orange/vermilion cord blocks
  for (let i = 0; i < CORD_PALETTE.length; i++) {
    g.fillStyle = CORD_PALETTE[i].bg
    g.fillRect(i * tile, 7 * tile, tile, tile)
  }

  atlas = {canvas: c, tile, dpr}
}

function prewarmAlbum(images) {
  if (idleHandle) {
    if (typeof cancelIdleCallback === 'function') cancelIdleCallback(idleHandle)
    else clearTimeout(idleHandle)
    idleHandle = 0
  }
  let idx = 0
  const next = () => {
    if (idx >= images.length || album !== images) return
    memoryField(images[idx++])
    if (idx < images.length) {
      idleHandle = typeof requestIdleCallback === 'function'
        ? requestIdleCallback(next, {timeout: 250})
        : setTimeout(next, 16)
    }
  }
  if (images.length) {
    memoryField(images[0])
    idx = 1
    if (idx < images.length) {
      idleHandle = typeof requestIdleCallback === 'function'
        ? requestIdleCallback(next, {timeout: 250})
        : setTimeout(next, 16)
    }
  }
}

export function setAlbum(images, t = lastPaint) {
  album = images
  photoIdxA = 0
  photoIdxB = 0
  photoMix = 1
  photoFadeStart = -99
  nextAutoSwitch = t + 14
  prewarmAlbum(images)
}

export function setPointer(x, y, active, isTouch = false) {
  ptrIsTouch = isTouch
  if (active) {
    userInteracted = true
    if (!ptrActive || ptrPrevX < -500) {
      ptrPrevX = x
      ptrPrevY = y
      glowX = x
      glowY = y
      stillTime = 0
    }
    ptrX = x
    ptrY = y
    ptrActive = true
  } else {
    ptrActive = false
    ptrVX *= .4
    ptrVY *= .4
  }
}

export function isMeshActive() {
  return ptrActive || ptrPresence > .005 || glowPresence > .005 || sandEnergy > .004 ||
    inverted || invertHold > 0 || (photoMix < 1)
}

export function resize() {
  const w = stageBox.clientWidth, h = stageBox.clientHeight
  const ratio = Math.min(devicePixelRatio, 2, 1920 / Math.max(w, h))
  if (!w || !h || (width === w && height === h && scale === ratio)) return false
  width = w
  height = h
  scale = ratio
  stage.width = Math.round(w * ratio)
  stage.height = Math.round(h * ratio)

  const portrait = h > w
  const small = w <= 760 || h < 540
  // Bold graphic cell pitch matching the reference pin's ~45-65 cell silhouette density.
  cell = small ? (portrait ? 8 : 10) : Math.max(12, Math.min(14, Math.round(Math.min(w, h) / 68)))
  cols = Math.ceil(w / cell)
  rows = Math.ceil(h / cell)
  offX = Math.floor((w - cols * cell) * .5)
  offY = Math.floor((h - rows * cell) * .5)

  // Heroic framing with generous stark white gallery margins around Nagara & Mizuho.
  frameWidth = portrait
    ? Math.min(h * 16 / 9, w / .58)
    : Math.min(h * 16 / 9 * .96, w * 1.06)
  frameHeight = frameWidth * 9 / 16
  frameX = (w - frameWidth) * .5
  frameY = portrait ? (h - frameHeight) * .52 : (h - frameHeight) * .5

  // 2x supersampled video sampler so thin features (cord, eyes, hands) stay crisp.
  sampW = Math.max(64, Math.min(360, Math.round(frameWidth / (cell * .5))))
  sampH = Math.max(36, Math.round(sampW * 9 / 16))
  sampler.canvas.width = sampW
  sampler.canvas.height = sampH

  const n = cols * rows
  fgBuf = new Float32Array(n)
  prevFgBuf = new Float32Array(n)
  lumaBuf = new Float32Array(n)
  warmBuf = new Float32Array(n)
  gradBuf = new Float32Array(n)
  motionBuf = new Float32Array(n)
  cellHash = new Float32Array(n)
  grainBuf = new Float32Array(n)
  tokBuf = new Uint8Array(n)
  chBuf = new Int16Array(n)
  colBuf = new Uint8Array(n)
  alphaBuf = new Float32Array(n)
  revBuf = new Float32Array(n)
  dispXBuf = new Float32Array(n)
  dispYBuf = new Float32Array(n)
  velXBuf = new Float32Array(n)
  velYBuf = new Float32Array(n)

  rowPhase = new Float32Array(rows)
  rowStyle = new Uint8Array(rows)
  for (let r = 0; r < rows; r++) {
    rowPhase[r] = Math.floor(hash2(r * 13.7, 4.1) * TAPE_LEN)
    // Group into clean 2-3 row Swiss ribbons: readable lyric rows, + crosshair grids, — scanlines.
    const band = Math.floor(r / 2)
    const rn = hash2(band * 7.3, 2.9)
    rowStyle[r] = rn < .44 ? 0 : rn < .76 ? 1 : 2 // 0: lyric run, 1: + grid, 2: — scanline band
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c
      cellHash[i] = hash2(c * 1.13 + 7, r * 1.71 + 3)
      grainBuf[i] = hash2(c * 19.3 + 2, r * 31.7 + 5)
    }
  }

  cachedSource = null
  cachedTime = -1
  buildAtlas()
  return true
}

document.fonts?.addEventListener('loadingdone', () => {
  if (!width) return
  buildAtlas()
  paint(lastPaint)
})

// Downsample the running video onto the semantic text-grid cells with clean blue-key
// separation (immune to dark-navy sky corners) and camera-cut detection (zero ghost trails).
function sampleVideoGrid(source, isTimeJump) {
  sampler.drawImage(source, 0, 0, sampW, sampH)
  const px = sampler.getImageData(0, 0, sampW, sampH).data

  prevFgBuf.set(fgBuf)
  fgBuf.fill(0)
  lumaBuf.fill(1)
  warmBuf.fill(0)
  gradBuf.fill(0)

  const sx = sampW / frameWidth
  const sy = sampH / frameHeight

  let fgCells = 0, flippedCells = 0

  for (let r = 0; r < rows; r++) {
    const cy = offY + (r + .5) * cell
    const v = (cy - frameY) * sy
    if (v < 0 || v >= sampH) continue
    const y0 = Math.max(0, Math.floor((offY + r * cell - frameY) * sy))
    const y1 = Math.min(sampH - 1, Math.floor((offY + (r + 1) * cell - frameY) * sy))
    const rowOff = r * cols

    for (let c = 0; c < cols; c++) {
      const cx = offX + (c + .5) * cell
      const u = (cx - frameX) * sx
      if (u < 0 || u >= sampW) continue
      const x0 = Math.max(0, Math.floor((offX + c * cell - frameX) * sx))
      const x1 = Math.min(sampW - 1, Math.floor((offX + (c + 1) * cell - frameX) * sx))

      let fgSum = 0, fgCnt = 0, fgLumSum = 0, total = 0, warmSum = 0
      for (let yy = y0; yy <= y1; yy++) {
        let p = (yy * sampW + x0) * 4
        for (let xx = x0; xx <= x1; xx++, p += 4) {
          const R = px[p], G = px[p + 1], B = px[p + 2]
          const light = (.25 * R + .57 * G + .18 * B) / 255
          const blueKey = B - Math.max(R, G * .74)
          // Reject pure saturated dark-cobalt sky corners while keeping Nagara's charcoal-navy blazer intact.
          const isDarkNavySky = B > R * 1.55 + 14 && B > G * 1.32 + 10 && (B - R) > 26 && R < 44 && G < 54
          const fg = isDarkNavySky ? 0 : 1 - smooth(20, 44, blueKey) * smooth(30, 52, B)
          total++
          fgSum += fg
          if (fg >= .46) {
            fgCnt++
            fgLumSum += light
            const wVal = R > G && G > B ? smooth(62, 120, R - B) * smooth(108, 178, R) : 0
            warmSum += wVal
          }
        }
      }

      if (!total) continue
      const idx = rowOff + c
      const fgAvg = fgSum / total
      fgBuf[idx] = fgAvg
      if (fgCnt > 0) {
        lumaBuf[idx] = fgLumSum / fgCnt
        warmBuf[idx] = warmSum / fgCnt
      }
      if (fgAvg >= .4) fgCells++
      if ((fgAvg >= .4) !== (prevFgBuf[idx] >= .4)) flippedCells++
    }
  }

  // Clear kinetic wake on seeks or abrupt video camera cuts so old angles never ghost.
  const isCut = isTimeJump || (fgCells > 20 && flippedCells / fgCells > .32)
  if (isCut) {
    motionBuf.fill(0)
    prevFgBuf.set(fgBuf)
  }

  // Compute Sobel gradient (silhouette + internal contrast) and smooth kinetic wake.
  for (let r = 1; r < rows - 1; r++) {
    const ro = r * cols
    for (let c = 1; c < cols - 1; c++) {
      const i = ro + c
      const dfx = fgBuf[i + 1] - fgBuf[i - 1]
      const dfy = fgBuf[i + cols] - fgBuf[i - cols]
      const fgEdge = Math.hypot(dfx, dfy)

      const dlx = lumaBuf[i + 1] - lumaBuf[i - 1]
      const dly = lumaBuf[i + cols] - lumaBuf[i - cols]
      const lumEdge = Math.hypot(dlx, dly)

      if (fgBuf[i] >= .22) {
        gradBuf[i] = clamp(Math.max(fgEdge * 1.05, lumEdge * 1.20))
      }

      if (!isCut) {
        const diff = Math.abs(fgBuf[i] - prevFgBuf[i])
        motionBuf[i] = Math.max(motionBuf[i] * .72, diff * .95)
        if (motionBuf[i] < .04) motionBuf[i] = 0
      }
    }
  }
}

// Step acceleration-gated sand-sifting hover field.
function stepDynamics(t) {
  const nowMs = performance.now()
  const dt = lastStepNow ? Math.min(.033, Math.max(.004, (nowMs - lastStepNow) / 1000)) : .016
  lastStepNow = nowMs

  // Auto-cycle hidden background memory gently every 14 seconds.
  const nowSec = nowMs / 1000
  if (album.length > 1 && t >= nextAutoSwitch && photoMix >= 1) {
    photoIdxA = photoIdxB
    photoIdxB = (photoIdxB + 1) % album.length
    photoMix = 0
    photoFadeStart = nowSec
    photoFadeDur = 1.4
    nextAutoSwitch = t + 14
  }
  if (photoMix < 1) {
    photoMix = clamp((nowSec - photoFadeStart) / photoFadeDur)
  }

  const small = width <= 760 || height < 540
  const activeX = ptrX, activeY = ptrY, activeNow = ptrActive

  if (activeNow) {
    if (ptrPrevX < -500) {
      ptrPrevX = activeX
      ptrPrevY = activeY
    }
    const rawDist = Math.hypot(activeX - ptrPrevX, activeY - ptrPrevY)
    // Ignore giant single-frame cursor teleports (e.g. re-entering viewport) so slow hovers never spike siftEnergy.
    const isTeleport = rawDist > 260
    const stepDist = isTeleport ? 0 : rawDist
    const instSpeed = stepDist / dt
    const rawVX = isTeleport ? 0 : (activeX - ptrPrevX) / dt
    const rawVY = isTeleport ? 0 : (activeY - ptrPrevY) / dt
    const maxV = 1500
    const vLen = Math.hypot(rawVX, rawVY)
    const sc = vLen > maxV ? maxV / vLen : 1
    ptrVX += (rawVX * sc - ptrVX) * Math.min(1, dt * 16)
    ptrVY += (rawVY * sc - ptrVY) * Math.min(1, dt * 16)

    const prevSpeed = ptrSpeed
    const nextSpeed = ptrSpeed + (Math.min(maxV, instSpeed) - ptrSpeed) * Math.min(1, dt * 8)
    const accel = Math.max(0, (nextSpeed - prevSpeed) / dt)
    ptrSpeed = nextSpeed

    ptrPrevX = activeX
    ptrPrevY = activeY
    ptrPresence = Math.min(1, ptrPresence + dt * 7.0)

    const follow = isTeleport ? 1 : (1 - Math.exp(-18 * dt))
    glowX += (activeX - glowX) * follow
    glowY += (activeY - glowY) * follow

    const speedThresh = small ? 150 : 260
    const accelThresh = small ? 340 : 540
    const fastExcess = Math.max(0, ptrSpeed - speedThresh)
    const accelExcess = ptrSpeed > speedThresh * .65 ? Math.max(0, accel - accelThresh) : 0
    const siftDrive = (fastExcess / (small ? 280 : 420) + accelExcess / 1800) * dt * 3.0

    if (siftDrive > 0) {
      siftEnergy = Math.min(1, siftEnergy + siftDrive)
      stillTime = 0
    } else {
      stillTime += dt
      const trickleRate = .42 + .78 * smooth(.08, 1.6, stillTime)
      siftEnergy = Math.max(0, siftEnergy * Math.exp(-trickleRate * dt) - .018 * dt)
    }

    const targetGlow = stepDist > .4 ? 1.0 : (.32 + .68 * Math.exp(-Math.max(0, stillTime - .6) * .55))
    glowPresence += (targetGlow * ptrPresence - glowPresence) * Math.min(1, dt * 8)
  } else {
    ptrVX *= Math.exp(-10 * dt)
    ptrVY *= Math.exp(-10 * dt)
    ptrSpeed *= Math.exp(-12 * dt)
    ptrPresence = Math.max(0, ptrPresence - dt * 3.0)
    glowPresence = Math.max(0, glowPresence - dt * 3.2)
    stillTime += dt
    siftEnergy = Math.max(0, siftEnergy * Math.exp(-1.5 * dt))
  }

  // Detect cursor hovering directly over the running characters (3x3 cell neighborhood + 120ms hysteresis
  // so small gaps between limbs never chatter) and toggle crisp character-only negative inversion.
  let overRunner = false
  if (ptrActive && cols > 0 && rows > 0) {
    const pc = Math.floor((ptrX - offX) / cell)
    const pr = Math.floor((ptrY - offY) / cell)
    for (let dr = -1; dr <= 1 && !overRunner; dr++) {
      const rr = pr + dr
      if (rr < 0 || rr >= rows) continue
      const ro = rr * cols
      for (let dc = -1; dc <= 1; dc++) {
        const cc = pc + dc
        if (cc >= 0 && cc < cols && fgBuf[ro + cc] >= .34) {
          overRunner = true
          break
        }
      }
    }
  }
  if (overRunner) {
    invertHold = .12
  } else if (invertHold > 0) {
    invertHold = Math.max(0, invertHold - dt)
  }
  inverted = overRunner || invertHold > 0

  // Update per-cell sand-sifting reveal & critically damped displacement field.
  const maxR = Math.min(width, height) * (small ? .26 : .22)
  const siftShape = Math.pow(siftEnergy, .72)
  const curR = maxR * (.14 + .86 * siftShape)
  const siftPresence = ptrPresence * smooth(.04, .26, siftEnergy)
  const motionScale = reducedMotion.matches ? .2 : 1.0
  const riseRate = 1 - Math.exp(-22 * dt)
  const baseDecay = ptrIsTouch ? 1.05 : 1.60
  const kHome = 60, damp = 17.5
  const maxDisp = cell * 1.15

  let maxE = 0
  if (siftPresence > .001 || sandEnergy > .002) {
    const outerLimit = curR * 1.45
    const outerSq = outerLimit * outerLimit
    for (let r = 0; r < rows; r++) {
      const py = offY + (r + .5) * cell
      const ro = r * cols
      for (let c = 0; c < cols; c++) {
        const i = ro + c
        const px = offX + (c + .5) * cell
        const g = grainBuf[i]

        let targetRev = 0
        let fx = -kHome * dispXBuf[i] - damp * velXBuf[i]
        let fy = -kHome * dispYBuf[i] - damp * velYBuf[i]

        if (siftPresence > .001 && album.length) {
          const ox = px - activeX
          const oy = py - activeY
          const d2 = ox * ox + oy * oy
          if (d2 < outerSq) {
            const d = Math.sqrt(d2)
            const ang = Math.atan2(oy, ox)
            const rMod = curR * (1 + .08 * Math.sin(ang * 3 + t * 1.15) + .045 * Math.cos(ang * 5 - t * 1.65) + (g - .5) * .10)
            const normD = d / rMod
            targetRev = (1 - smooth(.34, 1.04, normD)) * siftPresence
            if (d > 1) {
              const rim = Math.sin(clamp((normD - .10) / 1.05) * Math.PI)
              const push = rim * rim * (120 + 340 * siftShape) * siftPresence * motionScale
              fx += (ox / d) * push
              fy += (oy / d) * push
            }
            const drag = 1 - smooth(.10, 1.25, normD)
            fx += ptrVX * drag * .62 * siftPresence * motionScale
            fy += ptrVY * drag * .62 * siftPresence * motionScale
          }
        }

        let rev = revBuf[i]
        if (targetRev > rev) rev += (targetRev - rev) * riseRate
        else rev = targetRev + (rev - targetRev) * Math.exp(-baseDecay * (.68 + .64 * g) * dt)
        if (rev < .002) rev = 0
        revBuf[i] = rev

        velXBuf[i] += fx * dt
        velYBuf[i] += fy * dt
        let ndx = dispXBuf[i] + velXBuf[i] * dt
        let ndy = dispYBuf[i] + velYBuf[i] * dt
        const dm = Math.hypot(ndx, ndy)
        if (dm > maxDisp) { ndx *= maxDisp / dm; ndy *= maxDisp / dm }
        if (Math.abs(ndx) < .01 && Math.abs(velXBuf[i]) < .05) { ndx = 0; velXBuf[i] = 0 }
        if (Math.abs(ndy) < .01 && Math.abs(velYBuf[i]) < .05) { ndy = 0; velYBuf[i] = 0 }
        dispXBuf[i] = ndx
        dispYBuf[i] = ndy

        const e = Math.max(rev, dm / 16)
        if (e > maxE) maxE = e
      }
    }
  }
  sandEnergy = maxE
}

function coverUV(u, v, aspect) {
  const stageAspect = width / height
  if (stageAspect > aspect) {
    const sy = aspect / stageAspect
    return [u, v * sy + (1 - sy) * .45]
  }
  const sx = stageAspect / aspect
  return [u * sx + (1 - sx) * .5, v]
}

// Compile the entire frame into a pure 2D Text-Token Matrix (tokBuf, chBuf, colBuf, alphaBuf).
// Zero raster pixels: every form—runners, punch-card cavities, micro-text stipple,
// chroma mosaics, flowing lyric phrases, Swiss +/— fields, and sand-sifted memories—runs from text.
const memSampleA = {luma: 1, grad: 0}
const memSampleB = {luma: 1, grad: 0}

function compileTextMatrix(t) {
  // Single cohesive gentle reading flow left-to-right so song phrases read naturally.
  const scrollCells = Math.floor(t * 2.0)
  const slowTick = Math.floor(t * .65)
  const fieldA = album.length ? memoryField(album[photoIdxA % album.length]) : null
  const fieldB = album.length ? memoryField(album[photoIdxB % album.length]) : null
  const hasGlow = glowPresence > .01
  const hasSand = sandEnergy > .01 && fieldA
  const glowR = Math.min(width, height) * (width <= 760 ? .22 : .16)
  const glowR2 = glowR * glowR

  for (let r = 0; r < rows; r++) {
    const ro = r * cols
    const py = offY + (r + .5) * cell
    const rPhase = rowPhase[r]
    const rStyle = rowStyle[r]
    const rowShift = scrollCells + rPhase

    for (let c = 0; c < cols; c++) {
      const i = ro + c
      const px = offX + (c + .5) * cell
      const h = cellHash[i]
      const g = grainBuf[i]
      const tapePos = ((c + rowShift) % TAPE_LEN + TAPE_LEN) % TAPE_LEN
      const charIdx = TAPE_INDICES[tapePos]

      tokBuf[i] = T_EMPTY
      chBuf[i] = charIdx
      colBuf[i] = 0
      alphaBuf[i] = 1

      const fg = fgBuf[i]

      // === LAYER 1: FOREGROUND RUNNERS (Nagara & Mizuho) ===
      if (fg >= .36) {
        const warm = warmBuf[i]
        const luma = lumaBuf[i]
        const dark = 1 - luma
        const grad = gradBuf[i]

        // Glowing orange cord linking Nagara & Mizuho's hands
        if (warm >= .18) {
          tokBuf[i] = T_CORD
          colBuf[i] = Math.floor(h * CORD_PALETTE.length) % CORD_PALETTE.length
          continue
        }

        // Coherent spatial fields (exact Daniel Shubin clustering — never random salt-and-pepper)
        const pocket = noise2(c * .16, r * .16, 1.2 + Math.floor(t * .2) * .08)
        const chroma = noise2(c * .24 + 11.4, r * .24 - 6.2, 3.7 + slowTick * .05)

        // Band 0: Deepest ink core (hair, pants, dark skirts, vests)
        if (dark >= .82) {
          // Sweeping coherent punch-card cavities inside broad dark masses (like frame_26!)
          if (pocket > .57 && grad < .34) {
            if (h < .54) tokBuf[i] = T_PUNCH_DOT
            else if (h < .64) tokBuf[i] = T_PUNCH_RING
            else tokBuf[i] = charIdx >= 0 ? T_PUNCH_CHAR : T_PUNCH_DOT
          } else {
            tokBuf[i] = T_SOLID
          }
          continue
        }

        // Band 1: Dark structural mass & punch-card edges
        if (dark >= .62) {
          if (chroma > .56 && grad > .10) {
            tokBuf[i] = T_COLOR
            colBuf[i] = Math.floor(hash3(c, r, Math.floor(t * .3)) * SHUBIN_PALETTE.length) % SHUBIN_PALETTE.length
          } else if (pocket > .45) {
            if (h < .50) tokBuf[i] = T_PUNCH_DOT
            else if (h < .60) tokBuf[i] = T_PUNCH_RING
            else tokBuf[i] = charIdx >= 0 ? T_PUNCH_CHAR : T_PUNCH_DOT
          } else if (h < .38) {
            tokBuf[i] = T_SOLID
          } else {
            tokBuf[i] = T_STIPPLE
            colBuf[i] = Math.floor(h * 16) & 15
          }
          continue
        }

        // Band 2: Signature Shubin transition — dense micro-text stipple + vivid color mosaics!
        if (dark >= .40 || (dark >= .24 && grad > .26)) {
          if (chroma > .50) {
            tokBuf[i] = T_COLOR
            colBuf[i] = Math.floor(hash3(c, r, Math.floor(t * .28)) * SHUBIN_PALETTE.length) % SHUBIN_PALETTE.length
          } else if (dark >= .46 || h < .56) {
            tokBuf[i] = T_STIPPLE
            colBuf[i] = Math.floor(h * 16) & 15
          } else if (h < .80) {
            tokBuf[i] = T_DOT
          } else {
            tokBuf[i] = charIdx >= 0 ? T_LYRIC_BOLD : T_DOT
          }
          continue
        }

        // Band 3: Midtone form (faces, shaded folds, sleeves, legs, shoes)
        if (dark >= .22) {
          if (chroma > .68 && grad > .14) {
            tokBuf[i] = T_COLOR
            colBuf[i] = Math.floor(hash3(c, r, Math.floor(t * .28)) * SHUBIN_PALETTE.length) % SHUBIN_PALETTE.length
          } else if (h < .30) {
            tokBuf[i] = T_DOT
          } else if (rStyle === 0 && charIdx >= 0) {
            tokBuf[i] = T_LYRIC_BOLD
          } else if (rStyle === 2) {
            tokBuf[i] = T_DASH
          } else {
            tokBuf[i] = charIdx >= 0 && h > .56 ? T_LYRIC : T_PLUS
          }
          continue
        }

        // Band 4: Bright sunlit white shirts, arms, faces, hands, socks!
        // Sculpt every bright limb/shirt contour cleanly with readable song lyrics, +, and —
        // while keeping small sunlit interior highlight pockets airy white like poster.jpg.
        if (grad > .10) {
          if (chroma > .74 && h > .58) {
            tokBuf[i] = T_COLOR
            colBuf[i] = Math.floor(h * SHUBIN_PALETTE.length) % SHUBIN_PALETTE.length
          } else if (grad > .32 && h < .38) {
            tokBuf[i] = T_DOT
          } else if (rStyle === 0 && charIdx >= 0) {
            tokBuf[i] = T_LYRIC
          } else if (rStyle === 2) {
            tokBuf[i] = T_DASH
          } else {
            tokBuf[i] = charIdx >= 0 && h > .48 ? T_LYRIC : T_PLUS
          }
        } else if (dark >= .04 || h > .22) {
          // Cohesive Swiss shading inside white shirts/arms so torsos & legs stay structurally connected!
          if (rStyle === 0 && charIdx >= 0) {
            tokBuf[i] = T_LYRIC
          } else if (rStyle === 2 && h < .84) {
            tokBuf[i] = T_DASH
          } else if (h < .68) {
            tokBuf[i] = T_PLUS
          } else if (charIdx >= 0) {
            tokBuf[i] = T_LYRIC
          }
        }
        continue
      }

      // === LAYER 2: PRISTINE STARK WHITE GALLERY GROUND ===
      // 2a. Accelerated sand-sift hover unveils the hidden memory photo in the EXACT Shubin text grammar!
      if (hasSand) {
        const rev = revBuf[i]
        const edgeRev = rev + (g - .5) * .22 * (1 - smooth(.42, .85, rev))
        if (edgeRev > .14) {
          const u = px / width, v = py / height
          const [uA, vA] = coverUV(u, v, fieldA.aspect)
          sampleMemoryField(fieldA, uA, vA, memSampleA)
          let mLuma = memSampleA.luma, mGrad = memSampleA.grad
          if (fieldB && fieldB !== fieldA && photoMix > .01) {
            const [uB, vB] = coverUV(u, v, fieldB.aspect)
            sampleMemoryField(fieldB, uB, vB, memSampleB)
            mLuma = mLuma + (memSampleB.luma - mLuma) * photoMix
            mGrad = mGrad + (memSampleB.grad - mGrad) * photoMix
          }
          const mDark = (1 - mLuma) * smooth(.12, .54, edgeRev)
          const mPocket = noise2(c * .18 + 5, r * .18 + 2, 7.1)
          const mChroma = noise2(c * .24 - 3, r * .24 + 8, 4.4)

          if (mDark >= .72) {
            tokBuf[i] = mPocket > .55 ? (h < .60 ? T_PUNCH_DOT : (charIdx >= 0 ? T_PUNCH_CHAR : T_PUNCH_DOT)) : T_SOLID
          } else if (mDark >= .52) {
            if (mChroma > .56 && mGrad > .09) {
              tokBuf[i] = T_COLOR
              colBuf[i] = Math.floor(h * SHUBIN_PALETTE.length) % SHUBIN_PALETTE.length
            } else if (mPocket > .48) {
              tokBuf[i] = h < .55 ? T_PUNCH_DOT : T_STIPPLE
              colBuf[i] = Math.floor(h * 16) & 15
            } else {
              tokBuf[i] = T_STIPPLE
              colBuf[i] = Math.floor(h * 16) & 15
            }
          } else if (mDark >= .34) {
            if (mChroma > .64 && mGrad > .12) {
              tokBuf[i] = T_COLOR
              colBuf[i] = Math.floor(h * SHUBIN_PALETTE.length) % SHUBIN_PALETTE.length
            } else if (h < .46) {
              tokBuf[i] = T_DOT
            } else {
              tokBuf[i] = charIdx >= 0 ? T_LYRIC_BOLD : T_DOT
            }
          } else if (mDark >= .16 || mGrad > .20) {
            if (rStyle === 0 && charIdx >= 0) tokBuf[i] = T_LYRIC
            else if (rStyle === 2) tokBuf[i] = T_DASH
            else tokBuf[i] = charIdx >= 0 && h > .56 ? T_LYRIC : T_PLUS
          } else if (edgeRev < .42 && charIdx >= 0 && h > .50) {
            tokBuf[i] = T_GHOST_LYRIC
            alphaBuf[i] = smooth(.14, .40, edgeRev)
          }
          if (tokBuf[i] !== T_EMPTY) {
            alphaBuf[i] = Math.min(alphaBuf[i], smooth(.14, .46, edgeRev))
            continue
          }
        }
      }

      // 2b. Slow cursor hover gently surfaces hidden song lyrics & +/— marks on the white paper.
      if (hasGlow) {
        const hx = px - glowX, hy = py - glowY
        const d2 = hx * hx + hy * hy
        if (d2 < glowR2) {
          const lit = (1 - smooth(.12, 1.0, Math.sqrt(d2) / glowR)) * glowPresence
          if (lit > .12) {
            if (charIdx >= 0) {
              tokBuf[i] = lit > .46 ? T_LYRIC : T_GHOST_LYRIC
              alphaBuf[i] = clamp(lit * 1.15)
            } else if (h > .72) {
              tokBuf[i] = rStyle === 2 ? T_GHOST_DASH : T_GHOST_PLUS
              alphaBuf[i] = clamp(lit * .9)
            }
            continue
          }
        }
      }

      // 2c. Crisp subtle kinetic wake immediately trailing sprinting limbs (cleared on camera cuts).
      const mot = motionBuf[i]
      if (mot > .26) {
        if (charIdx >= 0 && (rStyle === 0 || h > .48)) {
          tokBuf[i] = mot > .58 ? T_LYRIC : T_GHOST_LYRIC
          alphaBuf[i] = clamp((mot - .24) * 1.35)
        } else if (h > .40) {
          tokBuf[i] = rStyle === 2 ? T_GHOST_DASH : T_GHOST_PLUS
          alphaBuf[i] = clamp((mot - .24) * 1.15)
        }
      }
    }
  }
}

// Render the compiled text matrix in two clean depth passes so mouse hover & sand-sifted
// background photos always stay strictly BEHIND Nagara & Mizuho (zero bleed onto the runners).
function renderTextMatrix() {
  const {canvas: src, tile} = atlas
  const drawSize = cell * scale
  const solidDraw = Math.ceil(drawSize) + 1
  const glyphDraw = Math.ceil(drawSize)
  const ox = offX * scale
  const oy = offY * scale

  // Pure stark gallery white paper (#ffffff)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, stage.width, stage.height)

  ctx.imageSmoothingEnabled = false
  let curAlpha = 1
  ctx.globalAlpha = 1

  const colFontSize = Math.round(drawSize * .66)
  let colFontReady = false

  function drawCell(i, dx, dy) {
    const tok = tokBuf[i]
    if (tok === T_EMPTY) return

    const a = alphaBuf[i]
    if (a !== curAlpha) {
      ctx.globalAlpha = a
      curAlpha = a
    }

    let sx = 0, sy = 0, isSolidTile = false
    if (tok === T_SOLID) { sx = 0; sy = 0; isSolidTile = true }
    else if (tok === T_PUNCH_DOT) { sx = tile; sy = 0; isSolidTile = true }
    else if (tok === T_PUNCH_RING) { sx = tile * 2; sy = 0; isSolidTile = true }
    else if (tok === T_DOT) { sx = tile * 3; sy = 0 }
    else if (tok === T_PLUS) { sx = tile * 4; sy = 0 }
    else if (tok === T_DASH) { sx = tile * 5; sy = 0 }
    else if (tok === T_GHOST_PLUS) { sx = tile * 6; sy = 0 }
    else if (tok === T_GHOST_DASH) { sx = tile * 7; sy = 0 }
    else if (tok === T_PUNCH_CHAR) { sx = chBuf[i] * tile; sy = tile; isSolidTile = true }
    else if (tok === T_STIPPLE) { sx = colBuf[i] * tile; sy = tile * 2 }
    else if (tok === T_LYRIC_BOLD) { sx = chBuf[i] * tile; sy = tile * 3 }
    else if (tok === T_LYRIC) { sx = chBuf[i] * tile; sy = tile * 4 }
    else if (tok === T_GHOST_LYRIC) { sx = chBuf[i] * tile; sy = tile * 5 }
    else if (tok === T_COLOR) { sx = colBuf[i] * tile; sy = tile * 6; isSolidTile = true }
    else if (tok === T_CORD) { sx = colBuf[i] * tile; sy = tile * 7; isSolidTile = true }

    const sz = isSolidTile ? solidDraw : glyphDraw
    ctx.drawImage(src, sx, sy, tile, tile, Math.floor(dx), Math.floor(dy), sz, sz)

    // Imprint crisp song lyric glyphs onto colored tiles & cord tiles so even the color mosaic runs from text!
    if ((tok === T_CORD || (tok === T_COLOR && cellHash[i] > .52)) && chBuf[i] >= 0) {
      if (!colFontReady) {
        ctx.font = `720 ${colFontSize}px "Inter Variable", sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        colFontReady = true
      }
      const pal = tok === T_CORD ? CORD_PALETTE[colBuf[i]] : SHUBIN_PALETTE[colBuf[i]]
      ctx.fillStyle = pal.ink
      ctx.fillText(UNIQUE_CHARS[chBuf[i]], dx + drawSize * .5, dy + drawSize * .53)
    }
  }

  // Pass 1: Background layer (slow-hover lyrics, sand-sifted memory photo, subtle motion wake).
  for (let r = 0; r < rows; r++) {
    const ro = r * cols
    const baseY = oy + r * drawSize
    for (let c = 0; c < cols; c++) {
      const i = ro + c
      if (fgBuf[i] >= .36 || tokBuf[i] === T_EMPTY) continue
      drawCell(i, ox + c * drawSize + dispXBuf[i] * scale, baseY + dispYBuf[i] * scale)
    }
  }

  // Occlude any displaced background tiles behind the runners' bright shirts/faces with clean white paper.
  if (sandEnergy > .005 || glowPresence > .01) {
    if (curAlpha !== 1) { ctx.globalAlpha = 1; curAlpha = 1 }
    ctx.fillStyle = '#ffffff'
    for (let r = 0; r < rows; r++) {
      const ro = r * cols
      const dy = Math.floor(oy + r * drawSize)
      for (let c = 0; c < cols; c++) {
        if (fgBuf[ro + c] >= .36) {
          ctx.fillRect(Math.floor(ox + c * drawSize), dy, solidDraw, solidDraw)
        }
      }
    }
  }

  // Pass 2: Foreground runners (Nagara & Mizuho + orange cord) — always crisp on top!
  for (let r = 0; r < rows; r++) {
    const ro = r * cols
    const baseY = oy + r * drawSize
    for (let c = 0; c < cols; c++) {
      const i = ro + c
      if (fgBuf[i] < .36 || tokBuf[i] === T_EMPTY) continue
      drawCell(i, ox + c * drawSize, baseY)
    }
  }

  ctx.globalAlpha = 1
  ctx.imageSmoothingEnabled = true

  // Invert ONLY the running characters' cells when hovering over them (page paper & header stay white).
  // Exact non-overlapping integer cell bounds prevent double-inversion on seams.
  if (inverted) {
    ctx.globalCompositeOperation = 'difference'
    ctx.fillStyle = '#ffffff'
    for (let r = 0; r < rows; r++) {
      const ro = r * cols
      const y0 = Math.round(oy + r * drawSize)
      const rh = Math.round(oy + (r + 1) * drawSize) - y0
      for (let c = 0; c < cols; c++) {
        if (fgBuf[ro + c] >= .36) {
          const x0 = Math.round(ox + c * drawSize)
          const cw = Math.round(ox + (c + 1) * drawSize) - x0
          ctx.fillRect(x0, y0, cw, rh)
        }
      }
    }
    ctx.globalCompositeOperation = 'source-over'

    // Trace a crisp architectural hairline around inverted solid-white hair/clothing outer edges
    // so the negative cutout stays razor-sharp against the white gallery paper.
    ctx.strokeStyle = '#070709'
    ctx.lineWidth = Math.max(1, Math.round(1.25 * scale))
    ctx.beginPath()
    for (let r = 0; r < rows; r++) {
      const ro = r * cols
      const y0 = Math.round(oy + r * drawSize) + .5
      const y1 = Math.round(oy + (r + 1) * drawSize) + .5
      for (let c = 0; c < cols; c++) {
        const i = ro + c
        if (fgBuf[i] < .36 || tokBuf[i] !== T_SOLID) continue
        const x0 = Math.round(ox + c * drawSize) + .5
        const x1 = Math.round(ox + (c + 1) * drawSize) + .5
        if (r === 0 || fgBuf[i - cols] < .36) { ctx.moveTo(x0, y0); ctx.lineTo(x1, y0) }
        if (r === rows - 1 || fgBuf[i + cols] < .36) { ctx.moveTo(x0, y1); ctx.lineTo(x1, y1) }
        if (c === 0 || fgBuf[i - 1] < .36) { ctx.moveTo(x0, y0); ctx.lineTo(x0, y1) }
        if (c === cols - 1 || fgBuf[i + 1] < .36) { ctx.moveTo(x1, y0); ctx.lineTo(x1, y1) }
      }
    }
    ctx.stroke()
  }
}

// Plain-text export of the live compiled text matrix (real ASCII/Unicode output of the current frame).
export function exportTextFrame() {
  if (!tokBuf) return ''
  const lines = []
  for (let r = 0; r < rows; r++) {
    let line = ''
    const ro = r * cols
    for (let c = 0; c < cols; c++) {
      const i = ro + c
      const tok = tokBuf[i]
      if ((tok === T_LYRIC || tok === T_LYRIC_BOLD || tok === T_PUNCH_CHAR || tok === T_GHOST_LYRIC) && chBuf[i] >= 0) {
        line += UNIQUE_CHARS[chBuf[i]]
      } else {
        line += TOKEN_ASCII[tok]
      }
    }
    lines.push(line)
  }
  return lines.join('\n')
}

export function paint(t) {
  lastPaint = t
  const source = video.readyState >= 2 ? video : opening
  if (!width || !height || !atlas || (source === opening && !opening.naturalWidth)) return

  const srcTime = source === video ? video.currentTime : -2
  if (source !== cachedSource || srcTime !== cachedTime) {
    const isTimeJump = cachedSource === null || source !== cachedSource || Math.abs(srcTime - cachedTime) > .25
    sampleVideoGrid(source, isTimeJump)
    cachedSource = source
    cachedTime = srcTime
  }

  stepDynamics(t)
  compileTextMatrix(t)
  renderTextMatrix()
}
