import lyrics from './lyrics.txt?raw'
import {memoryTexture} from './memories.js'

let stage = document.querySelector('#art')
const stageBox = document.querySelector('#stage')
const video = document.querySelector('video')
const sampler = document.createElement('canvas').getContext('2d', {willReadFrequently: true})
const measureCtx = document.createElement('canvas').getContext('2d')
const opening = new Image()
opening.onload = () => { if (video.readyState < 2) paint(0) }
opening.src = '/opening.webp'

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const coarsePointer = matchMedia('(hover: none) and (pointer: coarse)')

let width = 0, height = 0, scale = 1, album = [], lastPaint = 0, lastStepNow = 0
let frameWidth, frameHeight, frameX, frameY, sampleW, sampleH, stride
let luma, foreground, warm, sky, fgSum, maskBytes, visited, rowLeft, rowRight
let skyTiers, skyTracks, runnerType, runnerTracks, atlasCanvas
let renderer = null, cachedSource = null, cachedTime = -1, cachedContour = null
let spotRowIdx = 0, idleHandle = 0

// Album crossfade state (background photos unveiled through the hover mesh).
let photoIdxA = 0, photoIdxB = 0, photoMix = 1, photoFadeStart = -99, photoFadeDur = 1.0
let nextAutoSwitch = 14, lastCycleClock = 0

// Interactive pointer & acceleration-driven sand-sifting state.
let ptrX = -999, ptrY = -999, ptrPrevX = -999, ptrPrevY = -999
let ptrVX = 0, ptrVY = 0, ptrSpeed = 0, ptrActive = false, ptrPresence = 0, ptrIsTouch = false
let glowX = -999, glowY = -999, glowPresence = 0
let siftEnergy = 0, stillTime = 0
let userInteracted = false

// Elastic 2D mesh grid covering the stage with 1-cell overscan.
let mesh = null

const clamp = x => Math.max(0, Math.min(1, x))
function smooth(a, b, value) {
  const x = clamp((value - a) / (b - a))
  return x * x * (3 - 2 * x)
}
function hash1(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123
  return s - Math.floor(s)
}
function noise1(x) {
  const i = Math.floor(x), f = x - i
  const u = f * f * (3 - 2 * f)
  return hash1(i) * (1 - u) + hash1(i + 1) * u
}

// All 25 deduplicated lines grouped into 22 natural sentences.
// Sky uses calm UPPERCASE; runners use bolder, larger sentence/mixed case.
const rawLines = lyrics.trim().split(/\r?\n/).map(s => s.trim())
const lineGroups = [
  [0,2],[3],[4,5],[6],[7],[8],[9],[10],[11],[12],[13],[14],
  [15],[16],[17],[18],[19],[20],[21],[22],[23],[24],
]
const separator = '   '
const upperPhrases = lineGroups.map(([a, b = a]) => rawLines.slice(a, b + 1).join(' ').toUpperCase())
const mixedPhrases = lineGroups.map(([a, b = a]) => {
  const text = rawLines.slice(a, b + 1).join(' ')
  return text[0].toUpperCase() + text.slice(1).toLowerCase()
})

function buildStrip(phrases) {
  let text = ''
  const lineIndex = []
  phrases.forEach((phrase, idx) => {
    for (let i = 0; i < phrase.length; i++) lineIndex.push(idx)
    text += phrase
    for (let i = 0; i < separator.length; i++) lineIndex.push(-1)
    text += separator
  })
  return {text, lineIndex}
}
const skyStrip = buildStrip(upperPhrases)
const runnerStrip = buildStrip(mixedPhrases)

const paper = '#030315'
function paletteRGB(stops, count) {
  const rgb = stops.map(hex => [1,3,5].map(i => parseInt(hex.slice(i, i + 2), 16)))
  return Array.from({length: count}, (_, i) => {
    const t = i / (count - 1) * (rgb.length - 1)
    const j = Math.min(t | 0, rgb.length - 2)
    const r = Math.round(rgb[j][0] + (rgb[j + 1][0] - rgb[j][0]) * (t - j))
    const g = Math.round(rgb[j][1] + (rgb[j + 1][1] - rgb[j][1]) * (t - j))
    const b = Math.round(rgb[j][2] + (rgb[j + 1][2] - rgb[j][2]) * (t - j))
    return {r: r / 255, g: g / 255, b: b / 255, css: `rgb(${r},${g},${b})`}
  })
}

const SKY_PAL = paletteRGB(['#060b28', '#0c1854', '#132888', '#1b3eb8', '#2a66e0'], 24)
const SPOT_PAL = paletteRGB(['#2454c4', '#4082ec', '#68b2ff'], 12)
const RIM_PAL = paletteRGB(['#2c6ee6', '#58adff', '#9ce0ff', '#e4f7ff'], 16)
const FIG_PAL = paletteRGB(['#2f5098', '#4068b8', '#5e88d0', '#8cb2e4', '#cbe0f6', '#f4f4e8', '#fffdf4'], 24)
const CORD_PAL = paletteRGB(['#ff8a1a', '#ffa938', '#ffc464', '#ffe0a2'], 12)

function measureFamily(strip, size, weights, gap) {
  const unique = Array.from(new Set(strip.text)).filter(ch => ch !== ' ')
  const metrics = new Map()
  let maxCellW = 0, maxAsc = 0, maxDesc = 0
  for (const ch of unique) {
    let adv = 0, maxL = 0, maxR = 0
    for (const w of weights) {
      measureCtx.font = `${w} ${size}px "Inter Variable", sans-serif`
      const m = measureCtx.measureText(ch)
      const l = Math.ceil(m.actualBoundingBoxLeft || 0)
      const r = Math.ceil(m.actualBoundingBoxRight || m.width)
      adv = Math.max(adv, m.width, l + r)
      maxL = Math.max(maxL, l)
      maxR = Math.max(maxR, r)
      maxAsc = Math.max(maxAsc, Math.ceil(m.actualBoundingBoxAscent || size * .8))
      maxDesc = Math.max(maxDesc, Math.ceil(m.actualBoundingBoxDescent || size * .22))
    }
    const cellW = Math.ceil(Math.max(adv, maxL + maxR)) + 4
    maxCellW = Math.max(maxCellW, cellW)
    metrics.set(ch, {ch, advance: adv + gap})
  }
  measureCtx.font = `${weights[0]} ${size}px "Inter Variable", sans-serif`
  const spaceAdv = Math.max(size * .28, measureCtx.measureText(' ').width)
  const cellH = maxAsc + maxDesc + 4
  const glyphIndex = new Map()
  unique.forEach((ch, ci) => glyphIndex.set(ch, ci))

  let length = 0
  const chars = Array.from(strip.text, (ch, i) => {
    const x = length
    if (ch === ' ') {
      length += spaceAdv
      return {ch, x, advance: spaceAdv, ci: -1, line: strip.lineIndex[i]}
    }
    const m = metrics.get(ch)
    length += m.advance
    return {ch, x, advance: m.advance, ci: glyphIndex.get(ch), line: strip.lineIndex[i]}
  })

  return {
    size, weights, unique,
    cellW: maxCellW, cellH, asc: maxAsc, ink: maxAsc + maxDesc,
    chars, length, uvs: null,
  }
}

function packAtlas(families) {
  const dpi = Math.min(2, Math.max(1, scale))
  let totalW = 0, totalH = 0
  for (const fam of families) {
    totalW = Math.max(totalW, fam.unique.length * fam.cellW)
    totalH += fam.weights.length * fam.cellH
  }
  const c = document.createElement('canvas')
  c.width = Math.ceil(totalW * dpi)
  c.height = Math.ceil(totalH * dpi)
  const actx = c.getContext('2d')
  actx.scale(dpi, dpi)
  actx.textAlign = 'center'
  actx.textBaseline = 'alphabetic'
  actx.fillStyle = '#ffffff'

  let yOff = 0
  for (const fam of families) {
    const uvs = []
    for (let wi = 0; wi < fam.weights.length; wi++) {
      actx.font = `${fam.weights[wi]} ${fam.size}px "Inter Variable", sans-serif`
      const rowY = yOff + wi * fam.cellH
      const baseY = rowY + 2 + fam.asc
      const rowUV = []
      for (let ci = 0; ci < fam.unique.length; ci++) {
        const cx = ci * fam.cellW
        actx.fillText(fam.unique[ci], cx + fam.cellW * .5, baseY)
        rowUV.push([
          (cx * dpi) / c.width,
          (rowY * dpi) / c.height,
          ((cx + fam.cellW) * dpi) / c.width,
          ((rowY + fam.cellH) * dpi) / c.height,
        ])
      }
      uvs.push(rowUV)
    }
    fam.uvs = uvs
    yOff += fam.weights.length * fam.cellH
  }
  atlasCanvas = c
  renderer?.uploadAtlas?.(atlasCanvas)
}

function buildMesh() {
  const small = width <= 760 || height < 540
  const targetCell = small ? 22 : 26
  const cols = Math.max(18, Math.min(68, Math.round(width / targetCell)))
  const rows = Math.max(18, Math.min(54, Math.round(height / targetCell)))
  const vxCount = cols + 1
  const vyCount = rows + 1
  const vCount = vxCount * vyCount
  const padX = width / cols
  const padY = height / rows
  const minX = -padX, minY = -padY
  const spanX = width + padX * 2, spanY = height + padY * 2
  const cellX = spanX / cols, cellY = spanY / rows

  const rx = new Float32Array(vCount)
  const ry = new Float32Array(vCount)
  const dx = new Float32Array(vCount)
  const dy = new Float32Array(vCount)
  const vx = new Float32Array(vCount)
  const vy = new Float32Array(vCount)
  const reveal = new Float32Array(vCount)
  const stress = new Float32Array(vCount)
  const grain = new Float32Array(vCount)
  const vertBuf = new Float32Array(vCount * 6)

  for (let j = 0; j < vyCount; j++) {
    const py = minY + j * cellY
    for (let i = 0; i < vxCount; i++) {
      const idx = j * vxCount + i
      rx[idx] = minX + i * cellX
      ry[idx] = py
      grain[idx] = hash1(idx * 17.31 + 3.7)
    }
  }

  // Static triangle indices (2 triangles per quad).
  const triIndices = new Uint16Array(cols * rows * 6)
  let ti = 0
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * vxCount + i
      const b = a + 1
      const c = a + vxCount
      const d = c + 1
      triIndices[ti++] = a; triIndices[ti++] = b; triIndices[ti++] = d
      triIndices[ti++] = a; triIndices[ti++] = d; triIndices[ti++] = c
    }
  }

  // Static quad-grid wireframe line indices (clean architectural horizontal + vertical mesh).
  const lineCount = rows * vxCount + vyCount * cols
  const lineIndices = new Uint16Array(lineCount * 2)
  let li = 0
  for (let j = 0; j < vyCount; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * vxCount + i
      lineIndices[li++] = a; lineIndices[li++] = a + 1
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < vxCount; i++) {
      const a = j * vxCount + i
      lineIndices[li++] = a; lineIndices[li++] = a + vxCount
    }
  }

  mesh = {
    cols, rows, vxCount, vyCount, vCount,
    minX, minY, cellX, cellY,
    rx, ry, dx, dy, vx, vy, reveal, stress, grain, vertBuf,
    triIndices, lineIndices,
    energy: 0,
    maxReveal: 0,
  }
  renderer?.setupMesh?.(mesh)
}

function layout() {
  const small = width <= 760 || height < 540
  const sizes = small ? [7.0, 8.3, 9.8] : [8.2, 10.2, 12.0]
  const weights = [[340, 420, 500], [380, 470, 550], [420, 500, 580]]
  const gaps = small ? [.26, .30, .36] : [.32, .38, .44]

  skyTiers = sizes.map((sz, t) => measureFamily(skyStrip, sz, weights[t], gaps[t]))
  runnerType = measureFamily(runnerStrip, small ? 9.2 : 12.2, [560, 680, 800, 880], small ? .22 : .26)
  packAtlas([...skyTiers, runnerType])

  const basePace = small ? 14.0 : 18.0
  const speedMul = [.62, 1.0, 1.44]
  const dimMul = [.76, .92, 1.0]
  skyTracks = []
  let top = 0, row = 0, bestDist = Infinity
  while (top < height + 16) {
    const n = noise1(row * .27 + 4.3)
    const tier = n < .34 ? 0 : n < .72 ? 1 : 2
    const type = skyTiers[tier]
    const step = Math.max(sizes[tier] * 1.22, type.ink * 1.18)
    const y = top + step / 2
    const phase = hash1(row * 19.37 + tier * 7.13) * type.length
    const speed = basePace * speedMul[tier] * (.92 + hash1(row * 5.71) * .16)
    skyTracks.push({
      tier, type, y, step, phase, speed, dim: dimMul[tier], breath: step * .28,
    })
    if (tier >= 1) {
      const d = Math.abs(y - height * .52)
      if (d < bestDist) { bestDist = d; spotRowIdx = row }
    }
    top += step
    row++
  }

  const fgStep = Math.max(runnerType.ink * 1.02, small ? 8.4 : 11.2)
  runnerTracks = []
  for (let y = frameY + fgStep / 2, i = 0; y < frameY + frameHeight + fgStep / 2; y += fgStep, i++) {
    runnerTracks.push({
      y,
      phase: hash1(i * 31.17 + 9.4) * runnerType.length,
      speed: -basePace * .34,
    })
  }
  buildMesh()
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
    memoryTexture(images[idx++])
    if (idx < images.length) {
      idleHandle = typeof requestIdleCallback === 'function'
        ? requestIdleCallback(next, {timeout: 250})
        : setTimeout(next, 16)
    }
  }
  if (images.length) {
    memoryTexture(images[0])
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
  lastCycleClock = t
  nextAutoSwitch = t + 14
  prewarmAlbum(images)
  renderer?.resetPhotos?.()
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
  if (!mesh) return false
  return ptrActive || ptrPresence > .005 || glowPresence > .005 || mesh.energy > .004 ||
    (photoMix < 1) || (coarsePointer.matches && !userInteracted && album.length > 0)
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
  frameWidth = Math.min(h * 16 / 9, w / (portrait ? .56 : .80))
  frameHeight = frameWidth * 9 / 16
  frameX = (w - frameWidth) / 2
  frameY = portrait ? (h - frameHeight) * .60 : (h - frameHeight) / 2

  sampleW = Math.max(48, Math.min(320, Math.round(frameWidth / 3)))
  sampleH = Math.round(sampleW * 9 / 16)
  sampler.canvas.width = sampleW
  sampler.canvas.height = sampleH
  stride = sampleW + 2
  const n = stride * (sampleH + 2)
  foreground = new Float32Array(n)
  luma = new Float32Array(n)
  warm = new Float32Array(n)
  sky = new Float32Array(n)
  fgSum = new Uint32Array(n)
  maskBytes = new Uint8Array(sampleW * sampleH)
  visited = new Uint8Array(n)
  rowLeft = new Uint16Array(sampleH + 2)
  rowRight = new Uint16Array(sampleH + 2)
  cachedSource = null
  cachedTime = -1
  cachedContour = null
  layout()
  return true
}

document.fonts?.addEventListener('loadingdone', () => {
  if (!width) return
  layout()
  paint(lastPaint)
})

function classify(source) {
  sampler.drawImage(source, 0, 0, sampleW, sampleH)
  const pixels = sampler.getImageData(0, 0, sampleW, sampleH).data
  visited.fill(0)
  rowLeft.fill(stride)
  rowRight.fill(0)

  for (let y = 1, p = 0, m = 0; y <= sampleH; y++) {
    let rowFg = 0
    for (let x = 1, i = y * stride + 1; x <= sampleW; x++, i++, p += 4, m++) {
      const r = pixels[p], g = pixels[p + 1], b = pixels[p + 2]
      const light = (.25 * r + .57 * g + .18 * b) / 255
      const blueKey = b - Math.max(r, g * .72)
      const fg = 1 - smooth(22, 48, blueKey) * smooth(36, 57, b)
      const isFg = fg >= .5
      if (isFg) {
        rowFg++
        if (x < rowLeft[y]) rowLeft[y] = x
        rowRight[y] = x
      }
      fgSum[i] = fgSum[i - stride] + rowFg
      luma[i] = light
      foreground[i] = fg
      maskBytes[m] = (fg * 255) | 0
      sky[i] = isFg ? .32 : light * .46 + b * (.54 / 255)
      warm[i] = r > g && g > b ? smooth(66, 124, r - b) * smooth(112, 182, r) : 0
    }
  }
}

const exits = [
  [], [3,,,0], [1,0], [,3,,1], [,2,1], [3,2,1,0], [2,,0], [,,3,2],
  [,,3,2], [2,,0], [1,0,3,2], [,2,1], [,3,,1], [1,0], [3,,,0], [],
]
function silhouette() {
  const path = new Path2D()
  const sx = frameWidth / sampleW, sy = frameHeight / sampleH
  const f = foreground, s = stride
  for (let y = 1; y <= sampleH; y++) {
    for (let x = rowLeft[y] - 1; x <= rowRight[y]; x++) {
      const seed = y * s + x
      if (visited[seed] || (f[seed] >= .5) === (f[seed + 1] >= .5)) continue
      let i = seed, col = x, row = y, edge = 0
      path.moveTo(frameX + (x - .5 + (.5 - f[i]) / (f[i + 1] - f[i])) * sx, frameY + (y - .5) * sy)
      do {
        const code = (f[i] >= .5) | ((f[i + 1] >= .5) << 1) |
          ((f[i + s + 1] >= .5) << 2) | ((f[i + s] >= .5) << 3)
        const out = exits[code][edge]
        const vertical = out & 1
        const right = +(out === 1), bottom = +(out === 2)
        const a = i + right + bottom * s
        const offset = (.5 - f[a]) / (f[a + (vertical ? s : 1)] - f[a])
        if (!vertical) visited[a] = 1
        path.lineTo(frameX + (col - .5 + right + (vertical ? 0 : offset)) * sx,
                    frameY + (row - .5 + bottom + (vertical ? offset : 0)) * sy)
        if (out === 0) { row--; i -= s }
        if (out === 1) { col++; i++ }
        if (out === 2) { row++; i += s }
        if (out === 3) { col--; i-- }
        edge = out ^ 2
      } while (i !== seed || edge !== 0)
      path.closePath()
    }
  }
  return path
}

// Elastic spring-cloth mesh solver: hovering parts and bends the mesh to unveil
// the background photo from the scrolling typography, leaving a fluid healing wake.
function stepMesh(t) {
  if (!mesh) return
  const nowMs = performance.now()
  const dt = lastStepNow ? Math.min(.033, Math.max(.004, (nowMs - lastStepNow) / 1000)) : .016
  lastStepNow = nowMs

  // Auto-cycle album gently over time (smooth crossfade).
  lastCycleClock = t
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

  // On touch-only devices before the first touch, drift a subtle ambient aperture
  // in the open upper sky so visitors immediately discover the interactive mesh.
  let activeX = ptrX, activeY = ptrY, activeNow = ptrActive
  if (!activeNow && coarsePointer.matches && !userInteracted && album.length) {
    activeNow = true
    activeX = width * (.5 + .22 * Math.sin(t * .42))
    activeY = Math.max(85, frameY * .62 + Math.min(height * .06, 36) * Math.cos(t * .68))
  }

  const {vxCount, vyCount, vCount, cellX, cellY, rx, ry, dx, dy, vx, vy, reveal, stress, grain, vertBuf} = mesh
  const small = width <= 760 || height < 540

  // Pointer velocity, acceleration & sand-sifting envelope:
  // Slow hover only illuminates nearby text; accelerating/sweeping parts the sand mesh to unveil halftone images.
  if (activeNow) {
    const stepDist = Math.hypot(activeX - ptrPrevX, activeY - ptrPrevY)
    const instSpeed = stepDist / dt
    const rawVX = (activeX - ptrPrevX) / dt
    const rawVY = (activeY - ptrPrevY) / dt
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

    // Smoothly track cursor for the slow-hover text highlight aura.
    const follow = 1 - Math.exp(-18 * dt)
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
      // Moving slowly or staying still lets the sand trickle smoothly back over the photo.
      stillTime += dt
      const trickleRate = .42 + .78 * smooth(.08, 1.6, stillTime)
      siftEnergy = Math.max(0, siftEnergy * Math.exp(-trickleRate * dt) - .018 * dt)
    }

    // Text highlight stays bright during slow hover and softens gently if left completely idle.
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

  const maxR = Math.min(width, height) * (small ? .25 : .21)
  // Radius & unveil presence emerge strictly from accelerated sifting, shrinking as you slow or pause.
  const siftShape = Math.pow(siftEnergy, .72)
  const curR = maxR * (.14 + .86 * siftShape)
  const siftPresence = ptrPresence * smooth(.04, .26, siftEnergy)
  const motionScale = reducedMotion.matches ? .22 : 1.0
  const riseRate = 1 - Math.exp(-22 * dt)
  const baseDecay = ptrIsTouch ? 1.05 : 1.60
  // Critically damped granular settling (parts firmly like sand, settles without jelly bounce).
  const kHome = 60, kNeighbor = 46, damp = 17.5
  const maxDisp = Math.min(cellX, cellY) * 1.80

  const speedMag = Math.hypot(ptrVX, ptrVY)
  const speedBoost = clamp(speedMag / 850)
  let maxEnergy = 0, maxRev = 0

  for (let j = 0; j < vyCount; j++) {
    const rowOff = j * vxCount
    for (let i = 0; i < vxCount; i++) {
      const idx = rowOff + i
      let fx = -kHome * dx[idx] - damp * vx[idx]
      let fy = -kHome * dy[idx] - damp * vy[idx]

      // 4-neighbor granular coupling so sifting pulls adjacent mesh lines organically.
      let avgX = 0, avgY = 0, cnt = 0
      if (i > 0) { avgX += dx[idx - 1]; avgY += dy[idx - 1]; cnt++ }
      if (i < vxCount - 1) { avgX += dx[idx + 1]; avgY += dy[idx + 1]; cnt++ }
      if (j > 0) { avgX += dx[idx - vxCount]; avgY += dy[idx - vxCount]; cnt++ }
      if (j < vyCount - 1) { avgX += dx[idx + vxCount]; avgY += dy[idx + vxCount]; cnt++ }
      if (cnt) {
        fx += kNeighbor * (avgX / cnt - dx[idx])
        fy += kNeighbor * (avgY / cnt - dy[idx])
      }

      let targetRev = 0
      let instantStress = 0
      const g = grain[idx]

      if (siftPresence > .001 && album.length) {
        const ox = rx[idx] - activeX
        const oy = ry[idx] - activeY
        const distSq = ox * ox + oy * oy
        const outerLimit = curR * 1.58
        if (distSq < outerLimit * outerLimit) {
          const dist = Math.sqrt(distSq)
          const ang = Math.atan2(oy, ox)
          // Organic contour with subtle granular irregularity as sand parts and closes.
          const rMod = curR * (1 + .08 * Math.sin(ang * 3 + t * 1.15) + .045 * Math.cos(ang * 5 - t * 1.65) + (g - .5) * .08)
          const normD = dist / rMod
          targetRev = (1 - smooth(.38, 1.05, normD)) * siftPresence

          // Radial parting push scales with active sifting so still sand settles gently inward.
          if (dist > 1) {
            const rimBell = Math.sin(clamp((normD - .12) / 1.10) * Math.PI)
            const push = rimBell * rimBell * (180 + 620 * siftShape) * siftPresence * motionScale
            fx += (ox / dist) * push
            fy += (oy / dist) * push
          }
          // Directional drag pushes grains along the cursor's sweep path.
          const dragBell = 1 - smooth(.12, 1.32, normD)
          fx += ptrVX * dragBell * 1.35 * siftPresence * motionScale
          fy += ptrVY * dragBell * 1.35 * siftPresence * motionScale
          instantStress = Math.max(instantStress, dragBell * (.20 + .80 * speedBoost) * siftPresence)
        }
      }

      // Per-vertex granular settling: fast sifting open, uneven grain-by-grain trickle back.
      let rev = reveal[idx]
      if (targetRev > rev) {
        rev += (targetRev - rev) * riseRate
      } else {
        const grainDecay = Math.exp(-baseDecay * (.68 + .64 * g) * dt)
        rev = targetRev + (rev - targetRev) * grainDecay
      }
      if (rev < .002) rev = 0
      reveal[idx] = rev

      // Semi-implicit Euler integration for crisp spring stability.
      vx[idx] += fx * dt
      vy[idx] += fy * dt
      let ndx = dx[idx] + vx[idx] * dt
      let ndy = dy[idx] + vy[idx] * dt
      const dMag = Math.hypot(ndx, ndy)
      if (dMag > maxDisp) {
        const sc = maxDisp / dMag
        ndx *= sc; ndy *= sc
      }
      if (Math.abs(ndx) < .01 && Math.abs(vx[idx]) < .05) { ndx = 0; vx[idx] = 0 }
      if (Math.abs(ndy) < .01 && Math.abs(vy[idx]) < .05) { ndy = 0; vy[idx] = 0 }
      dx[idx] = ndx
      dy[idx] = ndy

      const dispStress = clamp(dMag / (maxDisp * .55))
      stress[idx] = stress[idx] * .82 + Math.max(dispStress, instantStress) * .18

      const e = Math.max(rev, dMag / 20, Math.hypot(vx[idx], vy[idx]) / 120)
      if (e > maxEnergy) maxEnergy = e
      if (rev > maxRev) maxRev = rev

      // Pack vertex buffer: [deformedX, deformedY, restX, restY, reveal, stress].
      const o = idx * 6
      vertBuf[o] = rx[idx] + ndx
      vertBuf[o + 1] = ry[idx] + ndy
      vertBuf[o + 2] = rx[idx]
      vertBuf[o + 3] = ry[idx]
      vertBuf[o + 4] = rev
      vertBuf[o + 5] = stress[idx]
    }
  }
  mesh.energy = maxEnergy
  mesh.maxReveal = maxRev
}

// Fast O(1) bilinear lookup into the spring mesh for typography coupling.
const meshSampleOut = {dx: 0, dy: 0, reveal: 0, stress: 0}
function sampleMesh(x, y) {
  if (!mesh || mesh.energy < .003) {
    meshSampleOut.dx = 0; meshSampleOut.dy = 0; meshSampleOut.reveal = 0; meshSampleOut.stress = 0
    return meshSampleOut
  }
  const {cols, rows, vxCount, minX, minY, cellX, cellY, dx, dy, reveal, stress} = mesh
  const gx = clamp((x - minX) / (cols * cellX)) * cols
  const gy = clamp((y - minY) / (rows * cellY)) * rows
  const ix = Math.min(cols - 1, gx | 0)
  const iy = Math.min(rows - 1, gy | 0)
  const fx = gx - ix, fy = gy - iy
  const i00 = iy * vxCount + ix
  const i10 = i00 + 1
  const i01 = i00 + vxCount
  const i11 = i01 + 1
  const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy
  meshSampleOut.dx = dx[i00] * w00 + dx[i10] * w10 + dx[i01] * w01 + dx[i11] * w11
  meshSampleOut.dy = dy[i00] * w00 + dy[i10] * w10 + dy[i01] * w01 + dy[i11] * w11
  meshSampleOut.reveal = reveal[i00] * w00 + reveal[i10] * w10 + reveal[i01] * w01 + reveal[i11] * w11
  meshSampleOut.stress = stress[i00] * w00 + stress[i10] * w10 + stress[i01] * w01 + stress[i11] * w11
  return meshSampleOut
}

function coverTransform(aspect) {
  const stageAspect = width / height
  if (stageAspect > aspect) {
    const sy = aspect / stageAspect
    return [1, sy, 0, (1 - sy) * .45]
  }
  const sx = stageAspect / aspect
  return [sx, 1, (1 - sx) * .5, 0]
}

// WebGL1 multi-program renderer:
// 1) Proportional glyph batcher (sky layer 0 -> runner layer 1)
// 2) Deformed spring-mesh photograph unveil (behind runners)
// 3) Deformed spring-mesh wireframe lattice along the unveil frontier (behind runners)
function createWebGL(gl) {
  function compile(kind, code) {
    const sh = gl.createShader(kind)
    gl.shaderSource(sh, code)
    gl.compileShader(sh)
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(sh))
    return sh
  }
  function link(vs, fs) {
    const p = gl.createProgram()
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs))
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs))
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p))
    return p
  }
  const prec = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif`

  // --- Program 1: Proportional Glyphs ---
  const glyphProg = link(`
    attribute vec2 aPos;
    attribute vec2 aUV;
    attribute vec4 aColor;
    attribute float aLayer;
    uniform vec2 uSize;
    uniform vec4 uFrame;
    varying vec2 vUV;
    varying vec2 vMaskUV;
    varying vec4 vColor;
    varying float vLayer;
    void main() {
      vec2 ndc = (aPos / uSize) * 2.0 - 1.0;
      gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
      vUV = aUV;
      vMaskUV = (aPos - uFrame.xy) / uFrame.zw;
      vColor = aColor;
      vLayer = aLayer;
    }`, `${prec}
    uniform sampler2D uAtlas;
    uniform sampler2D uMask;
    varying vec2 vUV;
    varying vec2 vMaskUV;
    varying vec4 vColor;
    varying float vLayer;
    void main() {
      float a = texture2D(uAtlas, vUV).a * vColor.a;
      if (a < 0.02) discard;
      float inFrame = step(0.0, vMaskUV.x) * step(vMaskUV.x, 1.0) *
                      step(0.0, vMaskUV.y) * step(vMaskUV.y, 1.0);
      float fg = inFrame * texture2D(uMask, clamp(vMaskUV, 0.0, 1.0)).r;
      float mask = mix(smoothstep(0.54, 0.44, fg), smoothstep(0.44, 0.54, fg), vLayer);
      float alpha = a * mask;
      if (alpha < 0.02) discard;
      gl_FragColor = vec4(vColor.rgb, alpha);
    }`)

  // --- Program 2: Elastic Mesh Halftone Photo Unveil (behind runners) ---
  const photoProg = link(`
    attribute vec2 aPos;
    attribute vec2 aRestPos;
    attribute float aReveal;
    attribute float aStress;
    uniform vec2 uSize;
    uniform vec4 uFrame;
    varying vec2 vScreenUV;
    varying vec2 vRestUV;
    varying vec2 vMaskUV;
    varying float vReveal;
    varying float vStress;
    void main() {
      vec2 ndc = (aPos / uSize) * 2.0 - 1.0;
      gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
      vScreenUV = aPos / uSize;
      vRestUV = aRestPos / uSize;
      vMaskUV = (aPos - uFrame.xy) / uFrame.zw;
      vReveal = aReveal;
      vStress = aStress;
    }`, `${prec}
    uniform vec2 uSize;
    uniform sampler2D uMask;
    uniform sampler2D uPhotoA;
    uniform sampler2D uPhotoB;
    uniform vec4 uCoverA;
    uniform vec4 uCoverB;
    uniform float uPhotoMix;
    uniform float uColorA;
    uniform float uColorB;
    uniform float uTime;
    varying vec2 vScreenUV;
    varying vec2 vRestUV;
    varying vec2 vMaskUV;
    varying float vReveal;
    varying float vStress;

    vec3 halftoneInk(vec3 raw, float lum, float isCol, float unveil) {
      // Risograph / editorial cobalt-to-ivory halftone ink ramp for monochrome memories.
      vec3 c0 = vec3(0.145, 0.345, 0.820);
      vec3 c1 = vec3(0.420, 0.750, 0.965);
      vec3 c2 = vec3(0.955, 0.980, 1.000);
      vec3 mono = lum < 0.55
        ? mix(c0, c1, lum / 0.55)
        : mix(c1, c2, (lum - 0.55) / 0.45);
      vec3 natural = pow(clamp(raw, 0.0, 1.0), vec3(0.92));
      return mix(mono, mix(mono, natural, smoothstep(0.15, 0.65, unveil)), isCol);
    }

    vec3 sampleSharp(sampler2D tex, vec2 uv, vec2 fringe) {
      vec2 e = vec2(0.0032, 0.0042);
      vec3 c = vec3(
        texture2D(tex, clamp(uv + fringe, 0.002, 0.998)).r,
        texture2D(tex, uv).g,
        texture2D(tex, clamp(uv - fringe, 0.002, 0.998)).b
      );
      vec3 blur = 0.25 * (
        texture2D(tex, clamp(uv + vec2(e.x, 0.0), 0.002, 0.998)).rgb +
        texture2D(tex, clamp(uv - vec2(e.x, 0.0), 0.002, 0.998)).rgb +
        texture2D(tex, clamp(uv + vec2(0.0, e.y), 0.002, 0.998)).rgb +
        texture2D(tex, clamp(uv - vec2(0.0, e.y), 0.002, 0.998)).rgb
      );
      return clamp(c + (c - blur) * 0.85, 0.0, 1.0);
    }

    void main() {
      if (vReveal < 0.02) discard;
      float inFrame = step(0.0, vMaskUV.x) * step(vMaskUV.x, 1.0) *
                      step(0.0, vMaskUV.y) * step(vMaskUV.y, 1.0);
      float fg = inFrame * texture2D(uMask, clamp(vMaskUV, 0.0, 1.0)).r;
      float bgMask = smoothstep(0.54, 0.44, fg);
      if (bgMask < 0.01) discard;

      // 45-degree rotated bold halftone screen anchored to the deforming mesh so dots shift like sand.
      float pitch = min(uSize.x, uSize.y) < 540.0 ? 7.2 : 9.6;
      vec2 restPx = vRestUV * uSize;
      mat2 rot = mat2(0.70710678, -0.70710678, 0.70710678, 0.70710678);
      mat2 invRot = mat2(0.70710678, 0.70710678, -0.70710678, 0.70710678);
      vec2 gp = (rot * restPx) / pitch;
      vec2 cell = floor(gp);
      vec2 local = fract(gp) - 0.5;
      vec2 cellUV = clamp((invRot * ((cell + 0.5) * pitch)) / uSize, 0.0, 1.0);

      // Per-dot sand-grain threshold so halftone dots shrink to pinpoints along the closing rim.
      float dotHash = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
      float rimZone = 1.0 - smoothstep(0.42, 0.84, vReveal);
      float dotUnveil = smoothstep(0.06, 0.58, vReveal + (dotHash - 0.5) * 0.24 * rimZone);
      if (dotUnveil < 0.01) discard;

      vec2 disp = vScreenUV - vRestUV;
      vec2 fringe = disp * (0.09 * vStress);
      vec2 uvA = clamp(cellUV * uCoverA.xy + uCoverA.zw, 0.002, 0.998);
      vec2 uvB = clamp(cellUV * uCoverB.xy + uCoverB.zw, 0.002, 0.998);

      vec3 rawA = sampleSharp(uPhotoA, uvA, fringe);
      vec3 rawB = sampleSharp(uPhotoB, uvB, fringe);
      float lumA = dot(rawA, vec3(0.2126, 0.7152, 0.0722));
      float lumB = dot(rawB, vec3(0.2126, 0.7152, 0.0722));
      float lum = mix(lumA, lumB, uPhotoMix);
      float tone = smoothstep(0.06, 0.92, lum);

      // Crisp bold circular halftone dot sized by tone and scaled smoothly by the sand unveil.
      float dotR = sqrt(clamp(tone, 0.0, 1.0)) * 0.56 * dotUnveil;
      float aa = 1.15 / pitch;
      float dotMask = 1.0 - smoothstep(dotR - aa, dotR + aa, length(local));

      vec3 inkA = halftoneInk(rawA, tone, uColorA, dotUnveil);
      vec3 inkB = halftoneInk(rawB, tone, uColorB, dotUnveil);
      vec3 ink = mix(inkA, inkB, uPhotoMix);

      vec3 paperCol = vec3(0.012, 0.012, 0.082);
      vec3 col = mix(paperCol, ink, dotMask);
      float backA = smoothstep(0.16, 0.56, vReveal) * 0.94;
      float outA = max(backA, dotMask * dotUnveil) * bgMask;
      if (outA < 0.01) discard;

      gl_FragColor = vec4(col, outA);
    }`)

  // --- Program 3: Deformed Wireframe Mesh Lattice (concentrated at unveil frontier) ---
  const wireProg = link(`
    attribute vec2 aPos;
    attribute float aReveal;
    attribute float aStress;
    uniform vec2 uSize;
    uniform vec4 uFrame;
    varying vec2 vMaskUV;
    varying float vReveal;
    varying float vStress;
    void main() {
      vec2 ndc = (aPos / uSize) * 2.0 - 1.0;
      gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
      vMaskUV = (aPos - uFrame.xy) / uFrame.zw;
      vReveal = aReveal;
      vStress = aStress;
    }`, `${prec}
    uniform sampler2D uMask;
    varying vec2 vMaskUV;
    varying float vReveal;
    varying float vStress;
    void main() {
      // Crisp glowing mesh along the curving unveil rim, fading to gossamer inside the clear photo core.
      float coreFade = 1.0 - 0.88 * smoothstep(0.38, 0.80, vReveal);
      float rim = smoothstep(0.02, 0.28, vReveal) * coreFade;
      float energy = smoothstep(0.08, 0.62, vStress) * (0.28 + 0.72 * coreFade);
      float lineA = clamp(rim * 0.72 + energy * 0.36, 0.0, 0.82);
      if (lineA < 0.015) discard;
      float inFrame = step(0.0, vMaskUV.x) * step(vMaskUV.x, 1.0) *
                      step(0.0, vMaskUV.y) * step(vMaskUV.y, 1.0);
      float fg = inFrame * texture2D(uMask, clamp(vMaskUV, 0.0, 1.0)).r;
      float bgMask = smoothstep(0.54, 0.44, fg);
      if (bgMask < 0.01) discard;
      vec3 col = mix(vec3(0.28, 0.62, 1.0), vec3(0.88, 0.97, 1.0), clamp(vStress * 0.75 + rim * 0.55, 0.0, 1.0));
      gl_FragColor = vec4(col, lineA * bgMask);
    }`)

  // Glyph buffers
  const uintExt = gl.getExtension('OES_element_index_uint')
  const MAX_QUADS = uintExt ? 24000 : 16300
  const FLOATS_PER_VERT = 9
  const verts = new Float32Array(MAX_QUADS * 4 * FLOATS_PER_VERT)
  const indices = uintExt ? new Uint32Array(MAX_QUADS * 6) : new Uint16Array(MAX_QUADS * 6)
  const indexType = uintExt ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT
  for (let i = 0; i < MAX_QUADS; i++) {
    const v = i * 4, o = i * 6
    indices[o] = v; indices[o + 1] = v + 1; indices[o + 2] = v + 2
    indices[o + 3] = v; indices[o + 4] = v + 2; indices[o + 5] = v + 3
  }
  const glyphVBO = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, glyphVBO)
  gl.bufferData(gl.ARRAY_BUFFER, verts.byteLength, gl.DYNAMIC_DRAW)
  const glyphIBO = gl.createBuffer()
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glyphIBO)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)

  const gLoc = {
    aPos: gl.getAttribLocation(glyphProg, 'aPos'),
    aUV: gl.getAttribLocation(glyphProg, 'aUV'),
    aColor: gl.getAttribLocation(glyphProg, 'aColor'),
    aLayer: gl.getAttribLocation(glyphProg, 'aLayer'),
    uSize: gl.getUniformLocation(glyphProg, 'uSize'),
    uFrame: gl.getUniformLocation(glyphProg, 'uFrame'),
    uAtlas: gl.getUniformLocation(glyphProg, 'uAtlas'),
    uMask: gl.getUniformLocation(glyphProg, 'uMask'),
  }
  const pLoc = {
    aPos: gl.getAttribLocation(photoProg, 'aPos'),
    aRestPos: gl.getAttribLocation(photoProg, 'aRestPos'),
    aReveal: gl.getAttribLocation(photoProg, 'aReveal'),
    aStress: gl.getAttribLocation(photoProg, 'aStress'),
    uSize: gl.getUniformLocation(photoProg, 'uSize'),
    uFrame: gl.getUniformLocation(photoProg, 'uFrame'),
    uMask: gl.getUniformLocation(photoProg, 'uMask'),
    uPhotoA: gl.getUniformLocation(photoProg, 'uPhotoA'),
    uPhotoB: gl.getUniformLocation(photoProg, 'uPhotoB'),
    uCoverA: gl.getUniformLocation(photoProg, 'uCoverA'),
    uCoverB: gl.getUniformLocation(photoProg, 'uCoverB'),
    uPhotoMix: gl.getUniformLocation(photoProg, 'uPhotoMix'),
    uColorA: gl.getUniformLocation(photoProg, 'uColorA'),
    uColorB: gl.getUniformLocation(photoProg, 'uColorB'),
    uTime: gl.getUniformLocation(photoProg, 'uTime'),
  }
  const wLoc = {
    aPos: gl.getAttribLocation(wireProg, 'aPos'),
    aReveal: gl.getAttribLocation(wireProg, 'aReveal'),
    aStress: gl.getAttribLocation(wireProg, 'aStress'),
    uSize: gl.getUniformLocation(wireProg, 'uSize'),
    uFrame: gl.getUniformLocation(wireProg, 'uFrame'),
    uMask: gl.getUniformLocation(wireProg, 'uMask'),
  }

  // Mesh buffers
  const meshVBO = gl.createBuffer()
  const meshTriIBO = gl.createBuffer()
  const meshLineIBO = gl.createBuffer()
  let meshTriCount = 0, meshLineCount = 0

  function makeTex(unit) {
    const tex = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([3, 3, 21, 255]))
    return tex
  }
  const atlasTex = makeTex(0)
  const maskTex = makeTex(1)
  const photoTexA = makeTex(2)
  const photoTexB = makeTex(3)
  let uploadedA = null, uploadedB = null

  gl.useProgram(glyphProg)
  gl.uniform1i(gLoc.uAtlas, 0)
  gl.uniform1i(gLoc.uMask, 1)

  gl.useProgram(photoProg)
  gl.uniform1i(pLoc.uMask, 1)
  gl.uniform1i(pLoc.uPhotoA, 2)
  gl.uniform1i(pLoc.uPhotoB, 3)

  gl.useProgram(wireProg)
  gl.uniform1i(wLoc.uMask, 1)

  gl.enable(gl.BLEND)
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
  gl.clearColor(3 / 255, 3 / 255, 21 / 255, 1)

  let quadCount = 0
  const glyphStride = FLOATS_PER_VERT * 4
  const meshStride = 6 * 4

  function bindGlyphAttribs() {
    gl.useProgram(glyphProg)
    gl.bindBuffer(gl.ARRAY_BUFFER, glyphVBO)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glyphIBO)
    gl.enableVertexAttribArray(gLoc.aPos)
    gl.vertexAttribPointer(gLoc.aPos, 2, gl.FLOAT, false, glyphStride, 0)
    gl.enableVertexAttribArray(gLoc.aUV)
    gl.vertexAttribPointer(gLoc.aUV, 2, gl.FLOAT, false, glyphStride, 8)
    gl.enableVertexAttribArray(gLoc.aColor)
    gl.vertexAttribPointer(gLoc.aColor, 4, gl.FLOAT, false, glyphStride, 16)
    gl.enableVertexAttribArray(gLoc.aLayer)
    gl.vertexAttribPointer(gLoc.aLayer, 1, gl.FLOAT, false, glyphStride, 32)
    gl.uniform2f(gLoc.uSize, width, height)
    gl.uniform4f(gLoc.uFrame, frameX, frameY, frameWidth, frameHeight)
  }

  const flushGlyphs = () => {
    if (!quadCount) return
    bindGlyphAttribs()
    gl.bufferData(gl.ARRAY_BUFFER, verts.byteLength, gl.DYNAMIC_DRAW)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, verts.subarray(0, quadCount * 4 * FLOATS_PER_VERT))
    gl.drawElements(gl.TRIANGLES, quadCount * 6, indexType, 0)
    quadCount = 0
  }

  return {
    isFallback: false,
    needsContour: false,
    uploadAtlas(canvas) {
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, atlasTex)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
    },
    uploadMask(bytes, w, h) {
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, maskTex)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, w, h, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, bytes)
    },
    setupMesh(m) {
      gl.bindBuffer(gl.ARRAY_BUFFER, meshVBO)
      gl.bufferData(gl.ARRAY_BUFFER, m.vertBuf.byteLength, gl.DYNAMIC_DRAW)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, meshTriIBO)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.triIndices, gl.STATIC_DRAW)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, meshLineIBO)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.lineIndices, gl.STATIC_DRAW)
      meshTriCount = m.triIndices.length
      meshLineCount = m.lineIndices.length
    },
    resetPhotos() {
      uploadedA = null
      uploadedB = null
    },
    begin() {
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
      gl.clear(gl.COLOR_BUFFER_BIT)
      quadCount = 0
    },
    push(type, ci, weightIdx, cx, cy, col, layer, alpha = 1) {
      if (quadCount >= MAX_QUADS) flushGlyphs()
      const uv = type.uvs[weightIdx][ci]
      const x0 = cx - type.cellW * .5, y0 = cy - type.cellH * .5
      const x1 = x0 + type.cellW, y1 = y0 + type.cellH
      const r = col.r, g = col.g, b = col.b
      let o = quadCount * 36
      verts[o++] = x0; verts[o++] = y0; verts[o++] = uv[0]; verts[o++] = uv[1]; verts[o++] = r; verts[o++] = g; verts[o++] = b; verts[o++] = alpha; verts[o++] = layer
      verts[o++] = x1; verts[o++] = y0; verts[o++] = uv[2]; verts[o++] = uv[1]; verts[o++] = r; verts[o++] = g; verts[o++] = b; verts[o++] = alpha; verts[o++] = layer
      verts[o++] = x1; verts[o++] = y1; verts[o++] = uv[2]; verts[o++] = uv[3]; verts[o++] = r; verts[o++] = g; verts[o++] = b; verts[o++] = alpha; verts[o++] = layer
      verts[o++] = x0; verts[o++] = y1; verts[o++] = uv[0]; verts[o++] = uv[3]; verts[o++] = r; verts[o++] = g; verts[o++] = b; verts[o++] = alpha; verts[o++] = layer
      quadCount++
    },
    drawMeshUnveil(t, texA, texB, mixVal) {
      // Flush sky typography first so mesh photo + wireframe composite cleanly over the sky
      // while still staying behind the foreground runners (drawn after this call).
      flushGlyphs()
      if (!mesh || mesh.energy < .004 || !texA) return

      if (texA !== uploadedA) {
        gl.activeTexture(gl.TEXTURE2)
        gl.bindTexture(gl.TEXTURE_2D, photoTexA)
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, texA.canvas)
        uploadedA = texA
      }
      const actualB = texB || texA
      if (actualB !== uploadedB) {
        gl.activeTexture(gl.TEXTURE3)
        gl.bindTexture(gl.TEXTURE_2D, photoTexB)
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, actualB.canvas)
        uploadedB = actualB
      }

      // Upload deformed mesh vertices once for both photo fill and wireframe lattice.
      gl.bindBuffer(gl.ARRAY_BUFFER, meshVBO)
      gl.bufferData(gl.ARRAY_BUFFER, mesh.vertBuf.byteLength, gl.DYNAMIC_DRAW)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh.vertBuf)

      // 1) Unveiled photograph triangles.
      if (mesh.maxReveal > .10) {
        gl.useProgram(photoProg)
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, meshTriIBO)
        gl.enableVertexAttribArray(pLoc.aPos)
        gl.vertexAttribPointer(pLoc.aPos, 2, gl.FLOAT, false, meshStride, 0)
        gl.enableVertexAttribArray(pLoc.aRestPos)
        gl.vertexAttribPointer(pLoc.aRestPos, 2, gl.FLOAT, false, meshStride, 8)
        gl.enableVertexAttribArray(pLoc.aReveal)
        gl.vertexAttribPointer(pLoc.aReveal, 1, gl.FLOAT, false, meshStride, 16)
        gl.enableVertexAttribArray(pLoc.aStress)
        gl.vertexAttribPointer(pLoc.aStress, 1, gl.FLOAT, false, meshStride, 20)

        const covA = coverTransform(texA.aspect)
        const covB = coverTransform(actualB.aspect)
        gl.uniform2f(pLoc.uSize, width, height)
        gl.uniform4f(pLoc.uFrame, frameX, frameY, frameWidth, frameHeight)
        gl.uniform4f(pLoc.uCoverA, covA[0], covA[1], covA[2], covA[3])
        gl.uniform4f(pLoc.uCoverB, covB[0], covB[1], covB[2], covB[3])
        gl.uniform1f(pLoc.uPhotoMix, mixVal)
        gl.uniform1f(pLoc.uColorA, texA.isColor ? 1 : 0)
        gl.uniform1f(pLoc.uColorB, actualB.isColor ? 1 : 0)
        gl.uniform1f(pLoc.uTime, t)
        gl.drawElements(gl.TRIANGLES, meshTriCount, gl.UNSIGNED_SHORT, 0)
      }

      // 2) Deformed wireframe mesh lines concentrated along the unveil frontier.
      gl.useProgram(wireProg)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, meshLineIBO)
      gl.enableVertexAttribArray(wLoc.aPos)
      gl.vertexAttribPointer(wLoc.aPos, 2, gl.FLOAT, false, meshStride, 0)
      gl.enableVertexAttribArray(wLoc.aReveal)
      gl.vertexAttribPointer(wLoc.aReveal, 1, gl.FLOAT, false, meshStride, 16)
      gl.enableVertexAttribArray(wLoc.aStress)
      gl.vertexAttribPointer(wLoc.aStress, 1, gl.FLOAT, false, meshStride, 20)
      gl.uniform2f(wLoc.uSize, width, height)
      gl.uniform4f(wLoc.uFrame, frameX, frameY, frameWidth, frameHeight)
      gl.drawElements(gl.LINES, meshLineCount, gl.UNSIGNED_SHORT, 0)
    },
    end() {
      flushGlyphs()
    },
  }
}

// Canvas 2D fallback (also supports hover mesh unveil + deformed wireframe + runner clipping).
function createFallback2D(ctx2d) {
  const layerBuckets = [new Map(), new Map()]
  let pendingPhoto = null
  function getQueue(layer, font, color) {
    let byColor = layerBuckets[layer].get(font)
    if (!byColor) { byColor = new Map(); layerBuckets[layer].set(font, byColor) }
    let q = byColor.get(color)
    if (!q) { q = {chars: [], xs: [], ys: [], as: [], n: 0}; byColor.set(color, q) }
    return q
  }
  return {
    isFallback: true,
    needsContour: true,
    uploadAtlas() {},
    uploadMask() {},
    setupMesh() {},
    resetPhotos() {},
    begin() {
      ctx2d.setTransform(scale, 0, 0, scale, 0, 0)
      ctx2d.fillStyle = paper
      ctx2d.fillRect(0, 0, width, height)
      ctx2d.textAlign = 'center'
      ctx2d.textBaseline = 'middle'
      pendingPhoto = null
    },
    push(type, ci, weightIdx, cx, cy, col, layer, alpha = 1) {
      if (!type._fonts) {
        type._fonts = type.weights.map(w => `${w} ${type.size}px "Inter Variable", sans-serif`)
      }
      const q = getQueue(layer, type._fonts[weightIdx], col.css)
      const i = q.n++
      q.chars[i] = type.unique[ci]
      q.xs[i] = cx
      q.ys[i] = cy
      q.as[i] = alpha
    },
    drawMeshUnveil(_t, texA, texB, mixVal) {
      pendingPhoto = mixVal >= .5 ? (texB || texA) : texA
    },
    end(contour) {
      for (const layer of [0, 1]) {
        if (contour) {
          ctx2d.save()
          if (layer === 0) {
            const inv = new Path2D(contour)
            inv.rect(0, 0, width, height)
            ctx2d.clip(inv, 'evenodd')
          } else {
            ctx2d.clip(contour, 'evenodd')
          }
        }
        for (const [font, byColor] of layerBuckets[layer]) {
          ctx2d.font = font
          for (const [color, q] of byColor) {
            if (!q.n) continue
            ctx2d.fillStyle = color
            for (let i = 0; i < q.n; i++) {
              ctx2d.globalAlpha = q.as[i]
              ctx2d.fillText(q.chars[i], q.xs[i], q.ys[i])
            }
            q.n = 0
          }
        }
        ctx2d.globalAlpha = 1

        // Draw mesh-unveiled photo + deformed grid lines behind runners.
        if (layer === 0 && pendingPhoto && mesh && mesh.maxReveal > .12) {
          const {cols, rows, vxCount, rx, ry, dx, dy, reveal, stress} = mesh
          const sc = Math.max(width / pendingPhoto.w, height / pendingPhoto.h)
          const dw = pendingPhoto.w * sc, dh = pendingPhoto.h * sc
          const ox = (width - dw) * .5, oy = (height - dh) * .45

          ctx2d.save()
          ctx2d.beginPath()
          for (let j = 0; j < rows; j++) {
            for (let i = 0; i < cols; i++) {
              const a = j * vxCount + i
              const b = a + 1, c = a + vxCount, d = c + 1
              if ((reveal[a] + reveal[b] + reveal[c] + reveal[d]) * .25 > .28) {
                ctx2d.moveTo(rx[a] + dx[a], ry[a] + dy[a])
                ctx2d.lineTo(rx[b] + dx[b], ry[b] + dy[b])
                ctx2d.lineTo(rx[d] + dx[d], ry[d] + dy[d])
                ctx2d.lineTo(rx[c] + dx[c], ry[c] + dy[c])
                ctx2d.closePath()
              }
            }
          }
          ctx2d.clip()
          ctx2d.drawImage(pendingPhoto.canvas, ox, oy, dw, dh)
          ctx2d.restore()

          ctx2d.strokeStyle = 'rgba(130, 212, 255, 0.48)'
          ctx2d.lineWidth = 1
          ctx2d.beginPath()
          for (let j = 0; j < rows; j++) {
            for (let i = 0; i < cols; i++) {
              const a = j * vxCount + i
              const rev = reveal[a]
              if (rev > .05 && (rev < .72 || stress[a] > .2)) {
                const b = a + 1, c = a + vxCount
                ctx2d.moveTo(rx[a] + dx[a], ry[a] + dy[a])
                ctx2d.lineTo(rx[b] + dx[b], ry[b] + dy[b])
                ctx2d.moveTo(rx[a] + dx[a], ry[a] + dy[a])
                ctx2d.lineTo(rx[c] + dx[c], ry[c] + dy[c])
              }
            }
          }
          ctx2d.stroke()
        }
        if (contour) ctx2d.restore()
      }
    },
  }
}

function firstGlyph(type, scroll) {
  let lo = 0, hi = type.chars.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (type.chars[mid + 1].x <= scroll) lo = mid + 1
    else hi = mid
  }
  return lo
}

function skySample(x, y) {
  const u = (x - frameX) / frameWidth, v = (y - frameY) / frameHeight
  if (v >= 0 && v <= 1 && u >= 0 && u <= 1) {
    return sky[(1 + Math.round(v * (sampleH - 1))) * stride + 1 + Math.round(u * (sampleW - 1))]
  }
  const dx = u - clamp(u), dy = v - clamp(v)
  const px = clamp(u - dx * .85 + Math.sin(dy * 14) * .064)
  const py = clamp(v - dy - Math.sign(dy) * .012 * Math.abs(Math.sin(x * .13)))
  return sky[(1 + Math.round(py * (sampleH - 1))) * stride + 1 + Math.round(px * (sampleW - 1))]
}

function gutterStrength(x, y, radPx) {
  const u = (x - frameX) / frameWidth, v = (y - frameY) / frameHeight
  if (u < -.12 || u > 1.12 || v < -.12 || v > 1.12) return 0
  const px = Math.round(u * (sampleW - 1)) + 1
  const py = Math.round(v * (sampleH - 1)) + 1
  if (px >= 1 && px <= sampleW && py >= 1 && py <= sampleH && foreground[py * stride + px] >= .5) {
    return -1
  }
  const rx = Math.max(1, Math.round(radPx * sampleW / frameWidth))
  const ry = Math.max(1, Math.round(radPx * sampleH / frameHeight))
  const x0 = Math.max(0, Math.min(sampleW, px - rx - 1))
  const x1 = Math.max(0, Math.min(sampleW, px + rx))
  const y0 = Math.max(0, Math.min(sampleH, py - ry - 1))
  const y1 = Math.max(0, Math.min(sampleH, py + ry))
  if (x1 <= x0 || y1 <= y0) return 0
  const area = fgSum[y1 * stride + x1] - fgSum[y1 * stride + x0] - fgSum[y0 * stride + x1] + fgSum[y0 * stride + x0]
  if (!area) return 0
  return smooth(0, .28, area / ((x1 - x0) * (y1 - y0)))
}

function drawSky(t) {
  const spotLine = Math.floor(t / 4.0) % upperPhrases.length
  const radPx = width <= 760 ? 10 : 15
  const skipFar = renderer.isFallback && width > 900
  const hasMesh = mesh && mesh.energy >= .003
  const hasGlow = glowPresence > .01
  const glowR = Math.min(width, height) * (width <= 760 ? .22 : .16)
  const glowR2 = glowR * glowR

  for (let row = 0; row < skyTracks.length; row++) {
    const {tier, type, y, phase, speed, dim, breath} = skyTracks[row]
    if (skipFar && tier === 0) continue
    const scroll = ((phase + t * speed) % type.length + type.length) % type.length
    let k = firstGlyph(type, scroll), x = type.chars[k].x - scroll
    const isSpotRow = row === spotRowIdx
    let spotUsed = false

    while (x < width) {
      const glyph = type.chars[k]
      const next = x + glyph.advance
      if (glyph.ci >= 0) {
        const cx = (x + next) * .5
        const py = y + breath * Math.sin(cx * .0055 + t * 1.15 + row * .18)

        let gx = cx, gy = py, rev = 0, str = 0
        if (hasMesh) {
          const ms = sampleMesh(cx, py)
          gx = cx + ms.dx * 1.15
          gy = py + ms.dy * 1.15
          rev = ms.reveal
          str = ms.stress
        }

        // Granular sand-sift dissolve: letters part and trickle back grain by grain.
        const gNoise = rev > .02 ? (hash1(row * 73.13 + k * 19.37) - .5) * .16 : 0
        const textAlpha = rev > .14 ? (1 - smooth(.18, .62, rev + gNoise)) : 1
        if (textAlpha > .03) {
          const gutter = gutterStrength(gx, gy, radPx)
          if (gutter >= 0) {
            const skyVal = skySample(cx, py)
            let light = clamp(skyVal * .66 * dim)
            if (gutter > 0) light *= (1 - gutter * .48)

            // Slow cursor hover smoothly illuminates nearby lyrics without unveiling the halftone image.
            let hoverLit = 0
            if (hasGlow) {
              const hx = gx - glowX, hy = gy - glowY
              const hd2 = hx * hx + hy * hy
              if (hd2 < glowR2) {
                hoverLit = (1 - smooth(.10, 1.0, Math.sqrt(hd2) / glowR)) * glowPresence * (1 - gutter * .65)
              }
            }

            // Letters right along the parting mesh rim flare ice-blue before unveiling the image.
            const rimFlare = rev > .03 ? smooth(.03, .30, rev) * (1 - smooth(.38, .66, rev)) : 0
            const flare = Math.max(rimFlare, hoverLit * .88)
            if (light > .05 || flare > .12) {
              let col, wi
              if (flare > .15) {
                const rVal = clamp(flare * .92 + str * .30)
                col = RIM_PAL[Math.min(RIM_PAL.length - 1, (rVal * RIM_PAL.length) | 0)]
                wi = flare > .35 ? 2 : 1
              } else if (isSpotRow && !spotUsed && glyph.line === spotLine && gutter < .25) {
                col = SPOT_PAL[Math.min(SPOT_PAL.length - 1, (clamp(light * 1.25) * SPOT_PAL.length) | 0)]
                wi = 2
              } else {
                col = SKY_PAL[Math.min(SKY_PAL.length - 1, (light * SKY_PAL.length) | 0)]
                wi = light < .40 ? 0 : light < .74 ? 1 : 2
              }
              renderer.push(type, glyph.ci, wi, gx, gy, col, 0, textAlpha)
            }
          }
        }
      }
      if (isSpotRow && glyph.line === spotLine && x > width * .65) spotUsed = true
      x = next
      if (++k === type.chars.length) k = 0
    }
  }
}

function drawRunners(t) {
  const type = runnerType
  const sx = sampleW / frameWidth, sy = sampleH / frameHeight
  const half = type.ink * .5

  for (const {y, phase, speed} of runnerTracks) {
    const top = Math.max(1, 1 + Math.floor((y - half - frameY) * sy))
    const bottom = Math.min(sampleH, 1 + Math.floor((y + half - frameY) * sy))
    let left = stride, right = 0
    for (let j = top; j <= bottom; j++) {
      left = Math.min(left, rowLeft[j])
      right = Math.max(right, rowRight[j])
    }
    if (!right) continue
    const min = Math.max(0, frameX + (left - 2) / sx)
    const max = Math.min(width, frameX + (right + 1) / sx)
    const scroll = ((phase + t * speed + min) % type.length + type.length) % type.length
    let k = firstGlyph(type, scroll), x = min + type.chars[k].x - scroll

    while (x < max) {
      const glyph = type.chars[k]
      const next = x + glyph.advance
      if (glyph.ci >= 0) {
        const x0 = Math.max(1, 1 + Math.floor((x - frameX) * sx))
        const x1 = Math.min(sampleW, 1 + Math.floor((next - frameX) * sx))
        let sum = 0, fgCount = 0, warmCount = 0, warmSum = 0
        for (let j = top; j <= bottom; j++) {
          for (let i = j * stride + x0, end = j * stride + x1; i <= end; i++) {
            if (foreground[i] < .5) continue
            fgCount++
            sum += luma[i]
            if (warm[i] > .28) {
              warmCount++
              warmSum += warm[i]
            }
          }
        }
        if (fgCount) {
          const value = sum / fgCount
          const isCord = (warmCount / fgCount) >= .24
          let col, wi
          if (isCord) {
            const wAvg = warmSum / warmCount
            col = CORD_PAL[Math.min(CORD_PAL.length - 1, (wAvg * CORD_PAL.length) | 0)]
            wi = 3
          } else {
            const ink = clamp(.08 + value * 1.02 + .16 * smooth(0, .18, value))
            col = FIG_PAL[Math.min(FIG_PAL.length - 1, (ink * FIG_PAL.length) | 0)]
            wi = ink < .22 ? 0 : ink < .50 ? 1 : ink < .78 ? 2 : 3
          }
          renderer.push(type, glyph.ci, wi, (x + next) * .5, y, col, 1, 1)
        }
      }
      x = next
      if (++k === type.chars.length) k = 0
    }
  }
}

function ensureRenderer() {
  if (renderer) return
  const gl = stage.getContext('webgl', {alpha: false, antialias: true, depth: false})
  if (gl) {
    try {
      renderer = createWebGL(gl)
    } catch (error) {
      console.warn('Switching to Canvas 2D', error)
      const fresh = stage.cloneNode(false)
      stage.replaceWith(fresh)
      stage = fresh
    }
  }
  renderer ??= createFallback2D(stage.getContext('2d'))
  if (atlasCanvas) renderer.uploadAtlas(atlasCanvas)
  if (mesh) renderer.setupMesh(mesh)
}

export function paint(t) {
  lastPaint = t
  const source = video.readyState >= 2 ? video : opening
  if (!width || !height || (source === opening && !opening.naturalWidth)) return
  ensureRenderer()

  const srcTime = source === video ? video.currentTime : -2
  if (source !== cachedSource || srcTime !== cachedTime) {
    classify(source)
    renderer.uploadMask(maskBytes, sampleW, sampleH)
    cachedContour = renderer.needsContour ? silhouette() : null
    cachedSource = source
    cachedTime = srcTime
  }

  stepMesh(t)
  const texA = album.length ? memoryTexture(album[photoIdxA % album.length]) : null
  const texB = album.length ? memoryTexture(album[photoIdxB % album.length]) : null

  renderer.begin()
  drawSky(t)
  renderer.drawMeshUnveil(t, texA, texB, photoMix)
  drawRunners(t)
  renderer.end(cachedContour)
}

stage.addEventListener('webglcontextlost', e => e.preventDefault())
stage.addEventListener('webglcontextrestored', () => {
  renderer = null
  cachedSource = null
  paint(lastPaint)
})
