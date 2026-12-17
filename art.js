import lyrics from './lyrics.txt?raw'
import {memoryField, sampleMemoryField} from './memories.js'
import {createGridRenderer} from './gl-renderer.js'

let stage = document.querySelector('#art')
const stageBox = document.querySelector('#stage')
const gl = createGridRenderer(stage, {onContextRestored})
let ctx = gl ? null : stage.getContext('2d', {alpha: false})
if (!gl && !ctx) {
  const fresh = stage.cloneNode(false)
  stage.replaceWith(fresh)
  stage = fresh
  ctx = stage.getContext('2d', {alpha: false})
}

function onContextRestored() {
  painted = false
  needsRender = true
  paint(lastPaint, lastLoopTime)
}

// An opaque canvas starts black and resets to black whenever its dimensions change.
function clearPaper() {
  if (gl) {
    gl.resize(stage.width, stage.height)
  } else {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, stage.width, stage.height)
  }
}
clearPaper()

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

let width = 0, height = 0, scale = 1, album = [], lastPaint = 0, lastStepNow = 0, painted = false
let frameWidth = 0, frameHeight = 0, frameX = 0, frameY = 0
let phonePortrait = false
let colU, colV, rowU, rowV
let tilePx = 13, offXPx = 0, offYPx = 0
let cell = 13, cols = 0, rows = 0, offX = 0, offY = 0
let frameSource = null
let cachedFrame = null, cachedIndex = -1
let lastLoopTime = 0, needsRender = true
let lastScroll = -1, lastSlow = -1, lastPocket = -1, lastChromaA = -1, lastChromaB = -1
let activeRowMin = 0, activeRowMax = -1

export function setFrameSource(stream) {
  frameSource = stream
  needsRender = true
  cachedFrame = null
  cachedIndex = -1
}

// Per-cell semantic buffers
let fgBuf, prevFgBuf, lumaBuf, warmBuf, gradBuf, motionBuf
let leftFgBuf, rightFgBuf, haloMaskBuilt = false
let cellHash, rowPhase, rowStyle
// Compiled text-matrix frame buffers (the engine literally compiles & renders from text!)
let tokBuf, chBuf, colBuf, alphaBuf
// Hover sand-sifting field buffers (on grid cells)
let revBuf, dispXBuf, dispYBuf, velXBuf, velYBuf, grainBuf

// Pre-rendered Retina typographic sprite sheet
let atlas = null
let cellBuf, dotBuf

// Album crossfade state (unveiled on accelerated sand-sift hover)
let photoIdxA = 0, photoIdxB = 0, photoMix = 1, photoFadeStart = -99, photoFadeDur = 1.4
let nextAutoSwitch = 14, idleHandle = 0

// Interactive pointer & acceleration-gated sand-sift state
let ptrX = -999, ptrY = -999, ptrPrevX = -999, ptrPrevY = -999
let ptrVX = 0, ptrVY = 0, ptrSpeed = 0, ptrActive = false, ptrPresence = 0, ptrIsTouch = false
let glowX = -999, glowY = -999, glowPresence = 0
let siftEnergy = 0, stillTime = 0, sandEnergy = 0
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
  // Keep the fractional noise planes distinct before mixing the integer coordinates.
  let h = Math.imul(x | 0, 0x8da6b343) ^ Math.imul(y | 0, 0xd8163841) ^
    Math.imul(Math.round(z * 100), 0xcb1ab31f)
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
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
  const tile = tilePx
  const nChars = UNIQUE_CHARS.length
  const nStipple = 16
  const nCols = Math.max(nChars + 1, nStipple, 9)
  const nRows = 6 + SHUBIN_PALETTE.length + CORD_PALETTE.length
  const c = document.createElement('canvas')
  c.width = nCols * tile
  c.height = nRows * tile
  const g = c.getContext('2d')
  g.textAlign = 'center'
  g.textBaseline = 'middle'

  const cx = col => col * tile + tile * .5
  const cy = row => row * tile + tile * .5

  // Row 0: Core geometric & Swiss typographic primitives
  // Opaque ink and paper share the glyph batch with the runner details.
  g.fillStyle = '#060608'
  g.fillRect(0, 0, tile, tile)
  g.fillStyle = '#ffffff'
  g.fillRect(tile * 8, 0, tile, tile)

  // 1: PUNCH_DOT (black block with crisp white circle punched out — iconic pin texture!)
  g.fillStyle = '#060608'
  g.fillRect(tile, 0, tile, tile)
  g.fillStyle = '#ffffff'
  g.beginPath()
  g.arc(cx(1), cy(0), tile * .33, 0, Math.PI * 2)
  g.fill()

  // 2: PUNCH_RING (black block with crisp white square/ring punch)
  g.fillStyle = '#060608'
  g.fillRect(tile * 2, 0, tile, tile)
  g.strokeStyle = '#ffffff'
  g.lineWidth = Math.max(1, Math.round(tile * .11))
  const pad = Math.max(1, Math.round(tile * .22)) + (g.lineWidth % 2) * .5
  g.strokeRect(tile * 2 + pad, pad, tile - pad * 2, tile - pad * 2)

  // 3: DOT (crisp jet-black filled circle)
  g.fillStyle = '#070709'
  g.beginPath()
  g.arc(cx(3), cy(0), tile * .35, 0, Math.PI * 2)
  g.fill()

  // 4: PLUS (razor-clean Swiss crosshair +)
  const arm = Math.max(2, Math.round(tile * .28))
  const lw = Math.max(1, Math.round(tile * .09))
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
  const glyphSize = Math.max(5, Math.round(tile * .76))
  g.font = `780 ${glyphSize}px "Inter Variable", sans-serif`
  for (let i = 0; i < nChars; i++) {
    g.fillStyle = '#060608'
    g.fillRect(i * tile, tile, tile, tile)
    g.fillStyle = '#ffffff'
    g.fillText(UNIQUE_CHARS[i], cx(i), cy(1) + tile * .04)
  }

  // Row 2: STIPPLE (16 dense microscopic lyric-text clusters — 100% built from tiny characters!)
  const microSize = Math.max(3, Math.round(tile * .32))
  g.font = `820 ${microSize}px "Inter Variable", sans-serif`
  g.fillStyle = '#060608'
  const baseCount = Math.max(6, Math.min(24, Math.round(tile * 1.15)))
  for (let v = 0; v < nStipple; v++) {
    const ox = v * tile, oy = 2 * tile
    // Contain edge glyphs within this stipple variant.
    g.save()
    g.beginPath()
    g.rect(ox, oy, tile, tile)
    g.clip()
    const count = baseCount + ((v * 3) % 6)
    for (let k = 0; k < count; k++) {
      const rx = hash3(v + 1, k * 3.1, 1.7)
      const ry = hash3(v + 1, k * 5.7, 9.3)
      const px = ox + 1.1 + rx * (tile - 2.2)
      const py = oy + 1.1 + ry * (tile - 2.2)
      const ch = MICRO_CHARS[(v * 7 + k * 3) % MICRO_CHARS.length]
      g.fillText(ch, px, py)
    }
    g.restore()
  }

  // Row 3: CHAR_BOLD (jet-black Inter 760)
  g.font = `760 ${glyphSize}px "Inter Variable", sans-serif`
  g.fillStyle = '#070709'
  for (let i = 0; i < nChars; i++) {
    g.fillText(UNIQUE_CHARS[i], cx(i), cy(3) + tile * .04)
  }

  // Row 4: CHAR_REG (jet-black Inter 540 — clean Swiss weight matching + and —)
  g.font = `540 ${glyphSize}px "Inter Variable", sans-serif`
  g.fillStyle = '#08080c'
  for (let i = 0; i < nChars; i++) {
    g.fillText(UNIQUE_CHARS[i], cx(i), cy(4) + tile * .04)
  }

  // Row 5: CHAR_GHOST (crisp slate-graphite Inter 540 for clean slow-hover lyrics & wake)
  g.fillStyle = '#4c505e'
  for (let i = 0; i < nChars; i++) {
    g.fillText(UNIQUE_CHARS[i], cx(i), cy(5) + tile * .04)
  }

  // One row per accent or cord color. Cache the plain tile and each imprint
  // together so a colored glyph also takes just one drawImage per frame.
  g.font = `720 ${Math.max(5, Math.round(tile * .72))}px "Inter Variable", sans-serif`
  const colors = [...SHUBIN_PALETTE, ...CORD_PALETTE]
  for (let i = 0; i < colors.length; i++) {
    const dy = (6 + i) * tile
    g.fillStyle = colors[i].bg
    g.fillRect(0, dy, (nChars + 1) * tile, tile)
    g.fillStyle = colors[i].ink
    for (let j = 0; j < nChars; j++) {
      g.fillText(UNIQUE_CHARS[j], cx(j + 1), dy + tile * .53)
    }
  }

  atlas = c
  if (gl) gl.setAtlas(atlas, nCols, nRows, tilePx)
}

function prewarmAlbum(images) {
  if (idleHandle) {
    if (typeof cancelIdleCallback === 'function') cancelIdleCallback(idleHandle)
    else clearTimeout(idleHandle)
    idleHandle = 0
  }
  let idx = 0
  const schedule = () => {
    idleHandle = typeof requestIdleCallback === 'function'
      ? requestIdleCallback(next, {timeout: 300})
      : setTimeout(next, 90)
  }
  const next = () => {
    idleHandle = 0
    if (idx >= images.length || album !== images) return
    memoryField(images[idx++])
    if (idx < images.length) schedule()
  }
  if (images.length) schedule()
}

export function setAlbum(images, t = lastPaint) {
  needsRender = true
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
    needsRender = true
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
    if (ptrActive) needsRender = true
    ptrActive = false
    ptrVX *= .4
    ptrVY *= .4
  }
}

export function clearHover() {
  const had = ptrActive || ptrPresence > 0 || glowPresence > 0 || siftEnergy > 0 || sandEnergy > 0
  ptrActive = false
  ptrPresence = 0
  glowPresence = 0
  ptrSpeed = 0
  ptrVX = 0
  ptrVY = 0
  siftEnergy = 0
  sandEnergy = 0
  if (revBuf) {
    revBuf.fill(0)
    dispXBuf.fill(0)
    dispYBuf.fill(0)
    velXBuf.fill(0)
    velYBuf.fill(0)
  }
  if (had) needsRender = true
}

export function isMeshActive() {
  return ptrActive || ptrPresence > .005 || glowPresence > .005 || sandEnergy > .004
}

export function resize() {
  const w = stageBox.clientWidth, h = stageBox.clientHeight
  const ratio = Math.min(devicePixelRatio || 1, 3, 3072 / Math.max(w, h))
  if (!w || !h || (width === w && height === h && scale === ratio)) return false
  needsRender = true
  width = w
  height = h
  scale = ratio
  stage.width = Math.round(w * ratio)
  stage.height = Math.round(h * ratio)
  clearPaper()

  const portrait = h > w
  phonePortrait = portrait && w <= 760
  const small = w <= 760 || h < 540
  // Lay out whole physical tiles first. Sampling and pointer math use CSS pixels.
  const targetCell = phonePortrait ? Math.max(3.1, Math.min(4, w / 114))
    : small ? Math.max(4.5, Math.min(5.5, h / 82))
    : Math.max(6, Math.min(w, h) / 138)
  tilePx = Math.max(6, Math.round(targetCell * scale))
  cols = Math.ceil(stage.width / tilePx)
  rows = Math.ceil(stage.height / tilePx)
  offXPx = Math.floor((stage.width - cols * tilePx) * .5)
  offYPx = Math.floor((stage.height - rows * tilePx) * .5)
  cell = tilePx / scale
  offX = offXPx / scale
  offY = offYPx / scale

  const heightRatio = phonePortrait ? 1.2 : 9 / 16
  if (phonePortrait) {
    // A taller sampling window leaves room for the diagonal overhead shot.
    frameWidth = Math.min(w, h * .7)
  } else {
    frameWidth = portrait
      ? Math.min(h * 16 / 9, w / .58)
      : Math.min(h * 16 / 9 * .96, w * 1.06)
  }
  frameHeight = frameWidth * heightRatio
  frameX = (w - frameWidth) * .5
  frameY = portrait ? (h - frameHeight) * .52 : (h - frameHeight) * .5

  const n = cols * rows
  if (phonePortrait) {
    colU = new Float64Array(cols * 2)
    colV = new Float64Array(cols * 2)
    rowU = new Float64Array(rows * 2)
    rowV = new Float64Array(rows * 2)
  }
  if (gl) {
    // At most one glyph and one white cutout per grid cell.
    if (!cellBuf || cellBuf.length < n * 10) cellBuf = new Float32Array(n * 10)
    if (!dotBuf) dotBuf = new Float32Array(1024 * 3)
  }
  fgBuf = new Float32Array(n)
  prevFgBuf = new Float32Array(n)
  lumaBuf = new Float32Array(n)
  lumaBuf.fill(1)
  warmBuf = new Float32Array(n)
  gradBuf = new Float32Array(n)
  motionBuf = new Float32Array(n)
  leftFgBuf = new Int16Array(n)
  rightFgBuf = new Int16Array(n)
  haloMaskBuilt = false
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
  // Keep lyric, crosshair and scanline ribbons about 24 CSS pixels high.
  const bandRows = Math.max(2, Math.round(24 / cell))
  for (let r = 0; r < rows; r++) {
    rowPhase[r] = Math.floor(hash2(r * 13.7, 4.1) * TAPE_LEN)
    const band = Math.floor(r / bandRows)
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

  // The old sampling grid and its wake no longer match the canvas.
  activeRowMin = rows
  activeRowMax = -1
  cachedFrame = null
  cachedIndex = -1
  painted = false
  buildAtlas()
  return true
}

document.fonts?.addEventListener('loadingdone', () => {
  if (!width) return
  buildAtlas()
  needsRender = true
})

// Follow the three camera moves in the 28s loop, in 640x360 source coordinates.
// Change angles only in the dissolves so the crop never follows individual strides.
function phoneCamera(time) {
  let span, centerX, angle = 0
  if (time >= 4.65 && time < 13.8) {
    // Tilt the overhead view to fit both outstretched arms along the diagonal.
    const progress = (time - 4.65) / (13.8 - 4.65)
    span = 374 - 24 * progress
    centerX = 332 - 8 * progress
    angle = -20 * Math.PI / 180
  } else if (time >= 13.8 && time < 23.55) {
    // Leave space for the swinging cord as the rear view recedes.
    span = 428 - 15 * (time - 14)
    centerX = 320
  } else {
    // Side view straddles the loop point. Match the still at time zero.
    const offset = time >= 23.55 ? time - 28 : time
    span = 326 - Math.abs(offset) * 10
    centerX = 336 - offset * 3.5
  }
  return {centerX, scale: span / frameWidth, cos: Math.cos(angle), sin: Math.sin(angle)}
}

const sampleLuma = Float64Array.from({length: 16}, (_, value) => value === 15 ? .62 : (value - 1) / 13)
const quarterWeights = [0, 1, .5, 1 / 3, .25]

// Split the affine transform into column and row contributions. Each pair
// holds the quarter and three-quarter offsets, shared by the entire grid.
function projectCamera(camera, srcW, srcH, cMin, cMax, rMin, rMax) {
  const sx = srcW / 640, sy = srcH / 360
  const uScale = camera.scale * sx, vScale = camera.scale * sy
  const ux = camera.cos * uScale, uy = camera.sin * uScale
  const vx = -camera.sin * vScale, vy = camera.cos * vScale
  // On axis-aligned shots, scale after translation to preserve floor() at exact pixel edges.
  for (let c = cMin; c <= cMax; c++) {
    const left = offX + c * cell - frameX
    for (let q = 0; q < 2; q++) {
      const dx = left + (.25 + q * .5) * cell - frameWidth * .5
      colU[2 * c + q] = camera.sin ? camera.centerX * sx + dx * ux : (camera.centerX + dx * camera.scale) * sx
      colV[2 * c + q] = dx * vx
    }
  }
  for (let r = rMin; r <= rMax; r++) {
    const top = offY + r * cell - frameY
    for (let q = 0; q < 2; q++) {
      const dy = top + (.25 + q * .5) * cell - frameHeight * .5
      rowU[2 * r + q] = dy * uy
      rowV[2 * r + q] = camera.sin ? 180 * sy + dy * vy : (180 + dy * camera.scale) * sy
    }
  }
}

function sampleFrameGrid(frameBytes, srcW, srcH, frameIdx, loopTime) {
  const isTimeJump = !cachedFrame || Math.abs(frameIdx - cachedIndex) > 4
  cachedFrame = frameBytes
  cachedIndex = frameIdx
  haloMaskBuilt = false

  const sx = srcW / frameWidth
  const sy = srcH / frameHeight
  const rMin = Math.max(0, Math.floor((frameY - offY) / cell))
  const rMax = Math.min(rows - 1, Math.ceil((frameY + frameHeight - offY) / cell))
  const cMin = Math.max(0, Math.floor((frameX - offX) / cell))
  const cMax = Math.min(cols - 1, Math.ceil((frameX + frameWidth - offX) / cell))

  // Rows outside [rMin..rMax] stay permanent sky between resizes, so clear only the active band.
  const bandStart = rMin * cols
  const bandEnd = (rMax + 1) * cols
  prevFgBuf.set(fgBuf.subarray(bandStart, bandEnd), bandStart)
  fgBuf.fill(0, bandStart, bandEnd)
  lumaBuf.fill(1, bandStart, bandEnd)
  warmBuf.fill(0, bandStart, bandEnd)
  gradBuf.fill(0, bandStart, bandEnd)

  const camera = phonePortrait ? phoneCamera(loopTime) : null
  if (camera) projectCamera(camera, srcW, srcH, cMin, cMax, rMin, rMax)
  let fgCells = 0, flippedCells = 0
  let first = rows, last = -1

  if (camera) {
    const rotated = camera.sin !== 0
    for (let r = rMin; r <= rMax; r++) {
      const top = offY + r * cell - frameY
      const cy = top + cell * .5
      if (cy < 0 || cy >= frameHeight) continue
      const rowOff = r * cols
      const ru0 = rowU[2 * r], ru1 = rowU[2 * r + 1]
      const rv0 = rowV[2 * r], rv1 = rowV[2 * r + 1]
      // Fast pre-checked row indices for axis-aligned portrait shots (side & rear views).
      const rv0Row = !rotated && rv0 >= 0 && rv0 < srcH ? (rv0 | 0) * srcW : -1
      const rv1Row = !rotated && rv1 >= 0 && rv1 < srcH ? (rv1 | 0) * srcW : -1

      for (let c = cMin; c <= cMax; c++) {
        const left = offX + c * cell - frameX
        const cx = left + cell * .5
        if (cx < 0 || cx >= frameWidth) continue
        const cu0 = colU[2 * c], cu1 = colU[2 * c + 1]
        let fgCnt = 0, fgLumSum = 0, warmSum = 0

        if (!rotated) {
          const u0i = cu0 >= 0 && cu0 < srcW ? (cu0 | 0) : -1
          const u1i = cu1 >= 0 && cu1 < srcW ? (cu1 | 0) : -1
          if (rv0Row >= 0) {
            if (u0i >= 0) {
              const p = rv0Row + u0i
              const v = (frameBytes[p >> 1] >> ((p & 1) ? 0 : 4)) & 15
              if (v) { fgCnt++; fgLumSum += sampleLuma[v]; if (v === 15) warmSum++ }
            }
            if (u1i >= 0) {
              const p = rv0Row + u1i
              const v = (frameBytes[p >> 1] >> ((p & 1) ? 0 : 4)) & 15
              if (v) { fgCnt++; fgLumSum += sampleLuma[v]; if (v === 15) warmSum++ }
            }
          }
          if (rv1Row >= 0) {
            if (u0i >= 0) {
              const p = rv1Row + u0i
              const v = (frameBytes[p >> 1] >> ((p & 1) ? 0 : 4)) & 15
              if (v) { fgCnt++; fgLumSum += sampleLuma[v]; if (v === 15) warmSum++ }
            }
            if (u1i >= 0) {
              const p = rv1Row + u1i
              const v = (frameBytes[p >> 1] >> ((p & 1) ? 0 : 4)) & 15
              if (v) { fgCnt++; fgLumSum += sampleLuma[v]; if (v === 15) warmSum++ }
            }
          }
        } else {
          const cv0 = colV[2 * c], cv1 = colV[2 * c + 1]
          let u = cu0 + ru0, v = cv0 + rv0
          if (u >= 0 && u < srcW && v >= 0 && v < srcH) {
            const p = (v | 0) * srcW + (u | 0)
            const val = (frameBytes[p >> 1] >> ((p & 1) ? 0 : 4)) & 15
            if (val) { fgCnt++; fgLumSum += sampleLuma[val]; if (val === 15) warmSum++ }
          }
          u = cu1 + ru0; v = cv1 + rv0
          if (u >= 0 && u < srcW && v >= 0 && v < srcH) {
            const p = (v | 0) * srcW + (u | 0)
            const val = (frameBytes[p >> 1] >> ((p & 1) ? 0 : 4)) & 15
            if (val) { fgCnt++; fgLumSum += sampleLuma[val]; if (val === 15) warmSum++ }
          }
          u = cu0 + ru1; v = cv0 + rv1
          if (u >= 0 && u < srcW && v >= 0 && v < srcH) {
            const p = (v | 0) * srcW + (u | 0)
            const val = (frameBytes[p >> 1] >> ((p & 1) ? 0 : 4)) & 15
            if (val) { fgCnt++; fgLumSum += sampleLuma[val]; if (val === 15) warmSum++ }
          }
          u = cu1 + ru1; v = cv1 + rv1
          if (u >= 0 && u < srcW && v >= 0 && v < srcH) {
            const p = (v | 0) * srcW + (u | 0)
            const val = (frameBytes[p >> 1] >> ((p & 1) ? 0 : 4)) & 15
            if (val) { fgCnt++; fgLumSum += sampleLuma[val]; if (val === 15) warmSum++ }
          }
        }

        const idx = rowOff + c
        const fgAvg = fgCnt * .25
        fgBuf[idx] = fgAvg
        if (fgCnt > 0) {
          if (r < first) first = r
          last = r
          const weight = quarterWeights[fgCnt]
          lumaBuf[idx] = fgLumSum * weight
          warmBuf[idx] = warmSum * weight
        }
        if (fgAvg >= .4) fgCells++
        if ((fgAvg >= .4) !== (prevFgBuf[idx] >= .4)) flippedCells++
      }
    }
  } else {
    for (let r = rMin; r <= rMax; r++) {
      const top = offY + r * cell - frameY
      const cy = top + cell * .5
      if (cy < 0 || cy >= frameHeight) continue
      const y0 = Math.max(0, Math.min(srcH, Math.round(top * sy)))
      const yEnd = Math.max(y0, Math.min(srcH, Math.round((offY + (r + 1) * cell - frameY) * sy)))
      const rowOff = r * cols

      for (let c = cMin; c <= cMax; c++) {
        const left = offX + c * cell - frameX
        const cx = left + cell * .5
        if (cx < 0 || cx >= frameWidth) continue
        const x0 = Math.max(0, Math.min(srcW, Math.round(left * sx)))
        const xEnd = Math.max(x0, Math.min(srcW, Math.round((offX + (c + 1) * cell - frameX) * sx)))

        // Each nonzero nibble contributes exactly one foreground sample.
        const total = (xEnd - x0) * (yEnd - y0)
        if (!total) continue
        let fgCnt = 0, fgLumSum = 0, warmSum = 0
        for (let yy = y0; yy < yEnd; yy++) {
          const yOff = yy * srcW
          for (let xx = x0; xx < xEnd; xx++) {
            const p = yOff + xx
            const value = (frameBytes[p >> 1] >> ((p & 1) ? 0 : 4)) & 15
            if (!value) continue
            fgCnt++
            fgLumSum += sampleLuma[value]
            if (value === 15) warmSum++
          }
        }

        const idx = rowOff + c
        const fgAvg = fgCnt / total
        fgBuf[idx] = fgAvg
        if (fgCnt > 0) {
          if (r < first) first = r
          last = r
          const weight = 1 / fgCnt
          lumaBuf[idx] = fgLumSum * weight
          warmBuf[idx] = warmSum * weight
        }
        if (fgAvg >= .4) fgCells++
        if ((fgAvg >= .4) !== (prevFgBuf[idx] >= .4)) flippedCells++
      }
    }
  }

  // Clear kinetic wake on seeks or abrupt camera cuts so old angles never ghost.
  const isCut = isTimeJump || (fgCells > 20 && flippedCells / fgCells > .32)
  if (isCut) {
    motionBuf.fill(0)
    prevFgBuf.set(fgBuf.subarray(bandStart, bandEnd), bandStart)
  }

  // Include the old extent while the wake decays, even if a runner has left it.
  const start = Math.max(1, isCut ? first : Math.min(first, activeRowMin))
  const end = Math.min(rows - 2, isCut ? last : Math.max(last, activeRowMax))
  for (let r = start; r <= end; r++) {
    const ro = r * cols
    for (let c = 1; c < cols - 1; c++) {
      const i = ro + c
      if (fgBuf[i] >= .22) {
        const dfx = fgBuf[i + 1] - fgBuf[i - 1]
        const dfy = fgBuf[i + cols] - fgBuf[i - cols]
        const fgEdge = Math.sqrt(dfx * dfx + dfy * dfy)

        const dlx = lumaBuf[i + 1] - lumaBuf[i - 1]
        const dly = lumaBuf[i + cols] - lumaBuf[i - cols]
        const lumEdge = Math.sqrt(dlx * dlx + dly * dly)

        gradBuf[i] = clamp(Math.max(fgEdge * 1.05, lumEdge * 1.20))
      }

      if (!isCut) {
        const diff = Math.abs(fgBuf[i] - prevFgBuf[i])
        motionBuf[i] = Math.max(motionBuf[i] * .72, diff * .95)
        if (motionBuf[i] < .04) motionBuf[i] = 0
        else {
          if (r < first) first = r
          if (r > last) last = r
        }
      }
    }
  }
  activeRowMin = Math.max(0, first - 1)
  activeRowMax = Math.min(rows - 1, last + 1)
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
    const sifting = siftPresence > .001 && album.length > 0
    for (let r = 0; r < rows; r++) {
      const py = offY + (r + .5) * cell
      const ro = r * cols
      for (let c = 0; c < cols; c++) {
        const i = ro + c
        const ox = offX + (c + .5) * cell - activeX
        const oy = py - activeY
        const d2 = ox * ox + oy * oy
        const driven = sifting && d2 < outerSq
        // Leave settled grains outside the pointer's reach alone.
        if (!driven && !revBuf[i] && !dispXBuf[i] && !dispYBuf[i] && !velXBuf[i] && !velYBuf[i]) continue
        const g = grainBuf[i]

        let targetRev = 0
        let fx = -kHome * dispXBuf[i] - damp * velXBuf[i]
        let fy = -kHome * dispYBuf[i] - damp * velYBuf[i]

        if (driven) {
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

        let rev = revBuf[i]
        if (targetRev > rev) rev += (targetRev - rev) * riseRate
        else rev = targetRev + (rev - targetRev) * Math.exp(-baseDecay * (.68 + .64 * g) * dt)
        if (rev < .002) rev = 0
        revBuf[i] = rev

        velXBuf[i] += fx * dt
        velYBuf[i] += fy * dt
        let ndx = dispXBuf[i] + velXBuf[i] * dt
        let ndy = dispYBuf[i] + velYBuf[i] * dt
        const dm = Math.sqrt(ndx * ndx + ndy * ndy)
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

function sampleCoveredField(field, u, v, out) {
  const stageAspect = width / height
  if (stageAspect > field.aspect) {
    const sy = field.aspect / stageAspect
    v = v * sy + (1 - sy) * .45
  } else {
    const sx = stageAspect / field.aspect
    u = u * sx + (1 - sx) * .5
  }
  sampleMemoryField(field, u, v, out)
}

// Compile the entire frame into a pure 2D Text-Token Matrix (tokBuf, chBuf, colBuf, alphaBuf).
// Zero raster pixels: every form—runners, punch-card cavities, micro-text stipple,
// chroma mosaics, flowing lyric phrases, Swiss +/— fields, and sand-sifted memories—runs from text.
const memSampleA = {luma: 1, grad: 0}
const memSampleB = {luma: 1, grad: 0}

function compileTextMatrix(scrollCells, slowTick, pocketTick, chromaA, chromaB) {
  const hasGlow = glowPresence > .01
  const hasSand = sandEnergy > .01 && album.length > 0
  const glowR = Math.min(width, height) * (width <= 760 ? .22 : .16)
  const glowR2 = glowR * glowR
  // Keep noise wavelengths in CSS pixels as the grid density changes.
  const nf = cell / 13
  const pocketZ = 1.2 + pocketTick * .08
  const chromaZ = 3.7 + slowTick * .05

  // Rows outside the new extent must also be blank in exportTextFrame().
  tokBuf.fill(T_EMPTY)
  const first = hasGlow || hasSand ? 0 : activeRowMin
  const last = hasGlow || hasSand ? rows - 1 : activeRowMax
  for (let r = first; r <= last; r++) {
    const ro = r * cols
    const py = offY + (r + .5) * cell
    const rPhase = rowPhase[r]
    const rStyle = rowStyle[r]
    let tapePos = ((scrollCells + rPhase) % TAPE_LEN + TAPE_LEN) % TAPE_LEN

    for (let c = 0; c < cols; c++) {
      const i = ro + c
      const charIdx = TAPE_INDICES[tapePos]
      if (++tapePos === TAPE_LEN) tapePos = 0
      const fg = fgBuf[i]
      if (fg < .36 && !hasGlow && motionBuf[i] <= .26) continue

      const h = cellHash[i]
      chBuf[i] = charIdx
      colBuf[i] = 0
      alphaBuf[i] = 1

      // === LAYER 1: FOREGROUND RUNNERS (Nagara & Mizuho) ===
      if (fg >= .36) {
        const warm = warmBuf[i]
        const luma = lumaBuf[i]
        const dark = 1 - luma
        const grad = gradBuf[i]

        // Glowing orange cord linking Nagara & Mizuho's hands
        if (warm >= .22) {
          tokBuf[i] = T_CORD
          colBuf[i] = Math.floor(h * CORD_PALETTE.length) % CORD_PALETTE.length
          continue
        }

        // Coherent spatial fields (exact Daniel Shubin clustering — never random salt-and-pepper)
        const pocket = noise2(c * .16 * nf, r * .16 * nf, pocketZ)
        const chroma = noise2(c * .24 * nf + 11.4, r * .24 * nf - 6.2, chromaZ)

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
          if (chroma > .56 && grad > .18) {
            tokBuf[i] = T_COLOR
            colBuf[i] = Math.floor(hash3(c, r, chromaA) * SHUBIN_PALETTE.length) % SHUBIN_PALETTE.length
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
            colBuf[i] = Math.floor(hash3(c, r, chromaB) * SHUBIN_PALETTE.length) % SHUBIN_PALETTE.length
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
          if (chroma > .68 && grad > .20) {
            tokBuf[i] = T_COLOR
            colBuf[i] = Math.floor(hash3(c, r, chromaB) * SHUBIN_PALETTE.length) % SHUBIN_PALETTE.length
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
        // Keep faces & sunlit highlights airy on dedicated opaque white paper (never transparent
        // to hover halftones thanks to the white cutout pass) while sculpting contours cleanly.
        if (grad > .22) {
          if (chroma > .78 && grad > .34 && h > .62) {
            tokBuf[i] = T_COLOR
            colBuf[i] = Math.floor(h * SHUBIN_PALETTE.length) % SHUBIN_PALETTE.length
          } else if (grad > .36 && h < .34) {
            tokBuf[i] = T_DOT
          } else if (rStyle === 0 && charIdx >= 0) {
            tokBuf[i] = T_LYRIC
          } else if (rStyle === 2) {
            tokBuf[i] = T_DASH
          } else {
            tokBuf[i] = charIdx >= 0 && h > .48 ? T_LYRIC : T_PLUS
          }
        } else if (dark >= .08) {
          // Lightly shaded white cloth & facial features: crisp Swiss ribbons.
          if (rStyle === 0) {
            tokBuf[i] = charIdx >= 0 ? T_LYRIC : T_DASH
          } else if (rStyle === 2) {
            tokBuf[i] = T_DASH
          } else {
            tokBuf[i] = h < .64 ? T_PLUS : (charIdx >= 0 ? T_LYRIC : T_DASH)
          }
        } else if (h > .66) {
          // Pure sunlit white highlights: airy dedicated white paper with subtle sparse marks.
          if (rStyle === 2) {
            tokBuf[i] = T_GHOST_DASH
          } else if (rStyle === 0 && charIdx >= 0) {
            tokBuf[i] = T_GHOST_LYRIC
          } else {
            tokBuf[i] = T_GHOST_PLUS
          }
        }
        continue
      }

      // === LAYER 2: PRISTINE STARK WHITE GALLERY GROUND ===
      // 2a. Sand-sift memory photos now render as pure 45° halftone dots in renderTextMatrix();
      // skip slow-hover text inside the active halftone bloom so the dot screen stays crisp.
      if (hasSand && revBuf[i] > .16) continue

      // 2b. Slow cursor hover gently surfaces hidden song lyrics & +/— marks on the white paper.
      if (hasGlow) {
        const hx = offX + (c + .5) * cell - glowX, hy = py - glowY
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

// An invisible card behind the name and the about/blog tree: halftone dots shrink to
// nothing as they approach it, so the navigation never sits on a dot screen. Read
// per frame because the canvas is scaled and moved while About opens and closes.
const shieldEls = document.querySelectorAll('.signature, .tree')
function shieldCard() {
  const box = stage.getBoundingClientRect()
  if (!box.width || !box.height) return null
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity
  for (const el of shieldEls) {
    const rc = el.getBoundingClientRect()
    if (!rc.width || !rc.height) continue
    l = Math.min(l, rc.left)
    t = Math.min(t, rc.top)
    r = Math.max(r, rc.right)
    b = Math.max(b, rc.bottom)
  }
  if (r <= l) return null
  // Screen pixels to canvas pixels; padding and feather stay constant on screen.
  const k = width / box.width
  return {
    x0: (l - box.left) * k, x1: (r - box.left) * k,
    y0: (t - box.top) * (height / box.height), y1: (b - box.top) * (height / box.height),
    pad: 10 * k, feather: 30 * k, k,
  }
}

// Precompute nearest foreground column to the left and right of every cell in active rows,
// making exact per-dot tile-edge halo distance O(1) per row instead of O(haloCells^2).
function ensureHaloMask() {
  if (haloMaskBuilt) return
  haloMaskBuilt = true
  for (let r = activeRowMin; r <= activeRowMax; r++) {
    const ro = r * cols
    let last = -1
    for (let c = 0; c < cols; c++) {
      if (fgBuf[ro + c] >= .36) last = c
      leftFgBuf[ro + c] = last
    }
    last = cols
    for (let c = cols - 1; c >= 0; c--) {
      if (fgBuf[ro + c] >= .36) last = c
      rightFgBuf[ro + c] = last
    }
  }
}

// Seal only single-cell gaps surrounded on all four sides, without changing the glyph mask.
function needsCutout(i, c, r) {
  return fgBuf[i] >= .36 || (c > 0 && c + 1 < cols && r > 0 && r + 1 < rows &&
    fgBuf[i - 1] >= .36 && fgBuf[i + 1] >= .36 &&
    fgBuf[i - cols] >= .36 && fgBuf[i + cols] >= .36)
}

// Render the compiled text matrix in two clean depth passes so mouse hover & sand-sifted
// background photos always stay strictly BEHIND Nagara & Mizuho (zero bleed onto the runners).
function renderTextMatrix() {
  const tile = tilePx
  const cutout = sandEnergy > .005 || glowPresence > .01
  const first = cutout ? 0 : activeRowMin
  const last = cutout ? rows - 1 : activeRowMax
  let curAlpha = 1, cellCount = 0
  if (gl) {
    if (gl.isContextLost()) return
    gl.beginFrame()
  } else {
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    clearPaper()
    ctx.imageSmoothingEnabled = false
    ctx.globalAlpha = 1
  }

  function pushCell(dx, dy, col, row, alpha) {
    const j = cellCount++ * 5
    cellBuf[j] = dx
    cellBuf[j + 1] = dy
    cellBuf[j + 2] = col
    cellBuf[j + 3] = row
    cellBuf[j + 4] = alpha
  }

  function drawCell(i, dx, dy) {
    const tok = tokBuf[i]
    const a = alphaBuf[i]
    // T_SOLID uses the opaque black tile at (0, 0).
    let col = 0, row = 0
    if (tok === T_PUNCH_DOT) col = 1
    else if (tok === T_PUNCH_RING) col = 2
    else if (tok === T_DOT) col = 3
    else if (tok === T_PLUS) col = 4
    else if (tok === T_DASH) col = 5
    else if (tok === T_GHOST_PLUS) col = 6
    else if (tok === T_GHOST_DASH) col = 7
    else if (tok === T_PUNCH_CHAR) { col = chBuf[i]; row = 1 }
    else if (tok === T_STIPPLE) { col = colBuf[i]; row = 2 }
    else if (tok === T_LYRIC_BOLD) { col = chBuf[i]; row = 3 }
    else if (tok === T_LYRIC) { col = chBuf[i]; row = 4 }
    else if (tok === T_GHOST_LYRIC) { col = chBuf[i]; row = 5 }
    else if (tok === T_COLOR || tok === T_CORD) {
      const cord = tok === T_CORD
      col = (cord || cellHash[i] > .52) ? chBuf[i] + 1 : 0
      row = 6 + (cord ? SHUBIN_PALETTE.length : 0) + colBuf[i]
    }

    if (gl) {
      pushCell(dx, dy, col, row, a)
    } else {
      if (a !== curAlpha) {
        ctx.globalAlpha = a
        curAlpha = a
      }
      ctx.drawImage(atlas, col * tile, row * tile, tile, tile, dx, dy, tile, tile)
    }
  }

  // Pass 0: Pure 45° monochrome ink halftone dot screen for sand-sifted background memory photos.
  if (sandEnergy > .005 && album.length) {
    const fieldA = memoryField(album[photoIdxA % album.length])
    const fieldB = memoryField(album[photoIdxB % album.length])
    if (fieldA) {
      const pitch = width <= 760 ? 6.5 : 10.5
      const ca = Math.SQRT1_2, sa = Math.SQRT1_2
      const diag = Math.hypot(width, height)
      // The rotated screen is centered, so half the diagonal covers every corner.
      const steps = Math.ceil(diag * .5 / pitch) + 2
      const cx0 = width * .5, cy0 = height * .5
      const maxR = pitch * scale * .54
      const blendB = fieldB && fieldB !== fieldA && photoMix > .01
      const card = shieldCard()
      const screenScale = card?.k || (stage.getBoundingClientRect().width ? width / stage.getBoundingClientRect().width : 1)
      const haloPx = 20 * screenScale
      const haloMinPx = 2 * screenScale
      const haloCells = Math.ceil(haloPx / cell)
      const haloMaxD2 = haloPx * haloPx
      const featherEdges = screenScale > 1.05
      const featherW = width * .11
      ensureHaloMask()

      if (!gl) {
        ctx.fillStyle = '#070709'
        ctx.globalAlpha = .94
      }
      let dots = 0
      for (let gy = -steps; gy <= steps; gy++) {
        for (let gx = -steps; gx <= steps; gx++) {
          const sx = gx * pitch, sy = gy * pitch
          const bx = cx0 + sx * ca - sy * sa
          const by = cy0 + sx * sa + sy * ca
          if (bx < -pitch || bx > width + pitch || by < -pitch || by > height + pitch) continue
          const c = Math.floor((bx - offX) / cell)
          const r = Math.floor((by - offY) / cell)
          if (c < 0 || c >= cols || r < 0 || r >= rows) continue
          const idx = r * cols + c
          const rev = revBuf[idx]
          if (rev <= .04 || fgBuf[idx] >= .36) continue
          const edgeRev = rev + (grainBuf[idx] - .5) * .20 * (1 - smooth(.40, .86, rev))
          if (edgeRev <= .08) continue

          // Sifting can move a background dot onto a runner. Mask its destination too.
          const px = bx + dispXBuf[idx], py = by + dispYBuf[idx]
          const dc = Math.floor((px - offX) / cell), dr = Math.floor((py - offY) / cell)
          if (dc < 0 || dc >= cols || dr < 0 || dr >= rows || fgBuf[dr * cols + dc] >= .36) continue

          let runnerBlend = 1
          if (featherEdges) {
            runnerBlend = smooth(0, featherW, Math.min(px, width - px))
            if (runnerBlend <= .02) continue
          }
          if (card) {
            const qx = Math.max(card.x0 - px, 0, px - card.x1)
            const qy = Math.max(card.y0 - py, 0, py - card.y1)
            runnerBlend *= smooth(card.pad, card.pad + card.feather, Math.sqrt(qx * qx + qy * qy))
            if (runnerBlend <= .02) continue
          }

          // Exact 20 screen-CSS-px halo from nearest runner tile edge using O(1)-per-row lookups.
          if (dr + haloCells >= activeRowMin && dr - haloCells <= activeRowMax) {
            let minD2 = haloMaxD2
            if (dr >= activeRowMin && dr <= activeRowMax) {
              const idx0 = dr * cols + dc
              const lc = leftFgBuf[idx0]
              if (lc >= 0) {
                const qx = px - (offX + (lc + 1) * cell)
                const d2 = qx > 0 ? qx * qx : 0
                if (d2 < minD2) minD2 = d2
              }
              const rc = rightFgBuf[idx0]
              if (rc < cols) {
                const qx = (offX + rc * cell) - px
                const d2 = qx > 0 ? qx * qx : 0
                if (d2 < minD2) minD2 = d2
              }
            }
            for (let d = 1; d <= haloCells && minD2 > 0; d++) {
              const rrDown = dr + d
              const qyDown = (offY + rrDown * cell) - py
              const qyDown2 = qyDown * qyDown
              const rrUp = dr - d
              const qyUp = py - (offY + (rrUp + 1) * cell)
              const qyUp2 = qyUp * qyUp
              if (qyDown2 >= minD2 && qyUp2 >= minD2) break

              if (rrDown >= activeRowMin && rrDown <= activeRowMax && qyDown2 < minD2) {
                const idxR = rrDown * cols + dc
                const lc = leftFgBuf[idxR]
                if (lc >= 0) {
                  const qx = px - (offX + (lc + 1) * cell)
                  const d2 = (qx > 0 ? qx * qx : 0) + qyDown2
                  if (d2 < minD2) minD2 = d2
                }
                const rc = rightFgBuf[idxR]
                if (rc < cols) {
                  const qx = (offX + rc * cell) - px
                  const d2 = (qx > 0 ? qx * qx : 0) + qyDown2
                  if (d2 < minD2) minD2 = d2
                }
              }
              if (rrUp >= activeRowMin && rrUp <= activeRowMax && qyUp2 < minD2) {
                const idxR = rrUp * cols + dc
                const lc = leftFgBuf[idxR]
                if (lc >= 0) {
                  const qx = px - (offX + (lc + 1) * cell)
                  const d2 = (qx > 0 ? qx * qx : 0) + qyUp2
                  if (d2 < minD2) minD2 = d2
                }
                const rc = rightFgBuf[idxR]
                if (rc < cols) {
                  const qx = (offX + rc * cell) - px
                  const d2 = (qx > 0 ? qx * qx : 0) + qyUp2
                  if (d2 < minD2) minD2 = d2
                }
              }
            }
            runnerBlend *= smooth(haloMinPx, haloPx, Math.sqrt(minD2))
            if (runnerBlend <= .02) continue
          }

          const u = bx / width, v = by / height
          sampleCoveredField(fieldA, u, v, memSampleA)
          let mLuma = memSampleA.luma
          if (blendB) {
            sampleCoveredField(fieldB, u, v, memSampleB)
            mLuma += (memSampleB.luma - mLuma) * photoMix
          }
          const stretched = clamp((mLuma - .08) / .84)
          const dark = (1 - stretched) * smooth(.08, .50, edgeRev) * runnerBlend
          const rad = Math.sqrt(dark) * maxR
          if (rad > .55) {
            const dx = px * scale
            const dy = py * scale
            if (gl) {
              const j = dots++ * 3
              if (j === dotBuf.length) {
                const grown = new Float32Array(j * 2)
                grown.set(dotBuf)
                dotBuf = grown
              }
              dotBuf[j] = dx
              dotBuf[j + 1] = dy
              dotBuf[j + 2] = rad
            } else {
              // A single arc lets Canvas use its fast circle path during broad sweeps.
              ctx.beginPath()
              ctx.arc(dx, dy, rad, 0, Math.PI * 2)
              ctx.fill()
            }
          }
        }
      }
      if (gl) {
        gl.drawDots(dotBuf, dots)
      } else {
        ctx.globalAlpha = 1
      }
    }
  }

  // Pass 1: Background layer (slow-hover lyrics, subtle motion wake).
  for (let r = first; r <= last; r++) {
    const ro = r * cols
    const baseY = offYPx + r * tile
    for (let c = 0; c < cols; c++) {
      const i = ro + c
      if (tokBuf[i] === T_EMPTY || needsCutout(i, c, r)) continue
      drawCell(i, Math.round(offXPx + c * tile + dispXBuf[i] * scale), Math.round(baseY + dispYBuf[i] * scale))
    }
  }

  // Back the runners with opaque paper before drawing their glyphs.
  // Canvas combines adjacent tiles into spans. WebGL preserves instance order.
  if (!gl && curAlpha !== 1) { ctx.globalAlpha = 1; curAlpha = 1 }
  if (cutout) {
    if (!gl) ctx.fillStyle = '#ffffff'
    for (let r = activeRowMin; r <= activeRowMax; r++) {
      const ro = r * cols
      const dy = offYPx + r * tile
      for (let c = 0; c < cols; c++) {
        if (!needsCutout(ro + c, c, r)) continue
        if (gl) {
          pushCell(offXPx + c * tile, dy, 8, 0, 1)
        } else {
          const start = c
          while (c + 1 < cols && needsCutout(ro + c + 1, c + 1, r)) c++
          ctx.fillRect(offXPx + start * tile, dy, (c - start + 1) * tile, tile)
        }
      }
    }
  }

  // Pass 2: Foreground runners (Nagara & Mizuho + orange cord) — always crisp on top!
  if (!gl) ctx.fillStyle = '#060608'
  for (let r = activeRowMin; r <= activeRowMax; r++) {
    const ro = r * cols
    const baseY = offYPx + r * tile
    for (let c = 0; c < cols; c++) {
      const i = ro + c
      if (fgBuf[i] < .36 || tokBuf[i] === T_EMPTY) continue
      if (!gl && tokBuf[i] === T_SOLID) {
        const start = c
        while (c + 1 < cols && tokBuf[ro + c + 1] === T_SOLID) c++
        ctx.fillRect(offXPx + start * tile, baseY, (c - start + 1) * tile, tile)
      } else {
        drawCell(i, offXPx + c * tile, baseY)
      }
    }
  }

  if (gl) {
    gl.drawCells(cellBuf, cellCount, tile)
  } else {
    ctx.globalAlpha = 1
    ctx.imageSmoothingEnabled = true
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

export function paint(t, loopTime = t) {
  lastPaint = t
  lastLoopTime = loopTime
  if (!width || !height || !atlas || !frameSource?.loadedFrames || gl?.isContextLost()) return
  const frameIdx = Math.min(frameSource.loadedFrames - 1, Math.floor(loopTime * frameSource.fps))
  const frame = frameSource.frameAt(frameIdx)
  if (!frame) return
  stepDynamics(t)
  // frameAt can return a fresh subarray view of the same packed frame.
  const frameChanged = frameIdx !== cachedIndex || frame.buffer !== cachedFrame?.buffer ||
    frame.byteOffset !== cachedFrame?.byteOffset
  const scroll = Math.floor(t * 2), slow = Math.floor(t * .65), pocket = Math.floor(t * .2)
  const chromaA = Math.floor(t * .3), chromaB = Math.floor(t * .28)
  if (!needsRender && !frameChanged && !isMeshActive() &&
      scroll === lastScroll && slow === lastSlow && pocket === lastPocket &&
      chromaA === lastChromaA && chromaB === lastChromaB) return

  needsRender = false
  lastScroll = scroll
  lastSlow = slow
  lastPocket = pocket
  lastChromaA = chromaA
  lastChromaB = chromaB
  const wasPainted = painted
  if (frameChanged) sampleFrameGrid(frame, frameSource.width, frameSource.height, frameIdx, loopTime)
  compileTextMatrix(scroll, slow, pocket, chromaA, chromaB)
  renderTextMatrix()
  painted = true
  if (!wasPainted) stage.dispatchEvent(new Event('artpaint'))
}

export function captureProof(w = 320, h = 216) {
  if (!painted || !width || !height || !atlas || !tokBuf || gl?.isContextLost()) return null
  const out = document.createElement('canvas')
  out.width = w
  out.height = h
  const g = out.getContext('2d')
  g.fillStyle = '#ffffff'
  g.fillRect(0, 0, w, h)

  let minC = cols, maxC = -1, minR = rows, maxR = -1
  if (fgBuf && activeRowMax >= activeRowMin) {
    for (let r = activeRowMin; r <= activeRowMax; r++) {
      const ro = r * cols
      for (let c = 0; c < cols; c++) {
        if (fgBuf[ro + c] > .28) {
          if (c < minC) minC = c
          if (c > maxC) maxC = c
          if (r < minR) minR = r
          if (r > maxR) maxR = r
        }
      }
    }
  }

  let cx = width * .5, cy = height * .46, span = Math.min(width, height) * .48
  if (maxC > minC && maxR > minR) {
    const left = offX + minC * cell, right = offX + (maxC + 1) * cell
    const top = offY + minR * cell, bottom = offY + (maxR + 1) * cell
    cx = (left + right) * .5
    cy = top + (bottom - top) * .45
    span = Math.max((right - left) * .52, (bottom - top) * .5, cell * 11)
  }

  const sw = Math.min(width, span)
  const sh = Math.min(height, sw * (h / w))
  const sx = Math.max(0, Math.min(width - sw, cx - sw * .5))
  const sy = Math.max(0, Math.min(height - sh, cy - sh * .5))

  // Render the cropped proof directly from the compiled text matrix + 2D atlas
  // (zero WebGL redraw and zero multi-megapixel GPU framebuffer readback).
  const tile = tilePx
  const rx = w / (sw * scale)
  const ry = h / (sh * scale)
  const ox = -sx * scale * rx
  const oy = -sy * scale * ry
  const c0 = Math.max(0, Math.floor((sx - offX) / cell))
  const c1 = Math.min(cols - 1, Math.ceil((sx + sw - offX) / cell))
  const r0 = Math.max(0, Math.floor((sy - offY) / cell))
  const r1 = Math.min(rows - 1, Math.ceil((sy + sh - offY) / cell))

  g.imageSmoothingEnabled = false
  let curAlpha = 1
  function blit(i, xPx, yPx) {
    const tok = tokBuf[i]
    const a = alphaBuf[i]
    if (a !== curAlpha) { g.globalAlpha = a; curAlpha = a }
    let col = 0, row = 0
    if (tok === T_PUNCH_DOT) col = 1
    else if (tok === T_PUNCH_RING) col = 2
    else if (tok === T_DOT) col = 3
    else if (tok === T_PLUS) col = 4
    else if (tok === T_DASH) col = 5
    else if (tok === T_GHOST_PLUS) col = 6
    else if (tok === T_GHOST_DASH) col = 7
    else if (tok === T_PUNCH_CHAR) { col = chBuf[i]; row = 1 }
    else if (tok === T_STIPPLE) { col = colBuf[i]; row = 2 }
    else if (tok === T_LYRIC_BOLD) { col = chBuf[i]; row = 3 }
    else if (tok === T_LYRIC) { col = chBuf[i]; row = 4 }
    else if (tok === T_GHOST_LYRIC) { col = chBuf[i]; row = 5 }
    else if (tok === T_COLOR || tok === T_CORD) {
      const cord = tok === T_CORD
      col = (cord || cellHash[i] > .52) ? chBuf[i] + 1 : 0
      row = 6 + (cord ? SHUBIN_PALETTE.length : 0) + colBuf[i]
    }
    const dx = Math.floor(xPx * rx + ox)
    const dy = Math.floor(yPx * ry + oy)
    const dw = Math.ceil((xPx + tile) * rx + ox) - dx
    const dh = Math.ceil((yPx + tile) * ry + oy) - dy
    g.drawImage(atlas, col * tile, row * tile, tile, tile, dx, dy, dw, dh)
  }

  for (let r = r0; r <= r1; r++) {
    const ro = r * cols
    const baseY = offYPx + r * tile
    for (let c = c0; c <= c1; c++) {
      const i = ro + c
      if (tokBuf[i] === T_EMPTY || needsCutout(i, c, r)) continue
      blit(i, offXPx + c * tile + dispXBuf[i] * scale, baseY + dispYBuf[i] * scale)
    }
  }
  for (let r = Math.max(r0, activeRowMin); r <= Math.min(r1, activeRowMax); r++) {
    const ro = r * cols
    const baseY = offYPx + r * tile
    for (let c = c0; c <= c1; c++) {
      const i = ro + c
      if (fgBuf[i] < .36 || tokBuf[i] === T_EMPTY) continue
      blit(i, offXPx + c * tile, baseY)
    }
  }
  g.globalAlpha = 1
  return out
}
