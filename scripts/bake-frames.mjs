import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const projectFile = path => fileURLToPath(new URL('../' + path, import.meta.url))
const input = process.argv[2]
if (!input) {
  console.error('Usage: node scripts/bake-frames.mjs <source-video.mp4>')
  process.exit(1)
}
const framesPath = projectFile('public/runaway-frames.rny')
const audioPath = projectFile('public/escape-audio.m4a')
const width = 480, height = 270, fps = 24
const stride = width * 2 * 3 // Two source pixels per cell, three bytes per pixel.
// Reuse scratch space across frames. Only the packed buffer survives each bake.
const cells = width * height
const codes = new Uint8Array(cells)
const luma = new Float64Array(cells)
const skyKey = new Float32Array(cells)
const pureSky = new Uint8Array(cells)
const visited = new Uint8Array(cells)
const queue = new Uint32Array(cells)

function smooth(a, b, value) {
  const x = Math.max(0, Math.min(1, (value - a) / (b - a)))
  return x * x * (3 - 2 * x)
}

function quantize(value) {
  return Math.min(13, Math.max(0, Math.round(value * 13))) + 1
}

// Key each full-resolution pixel before averaging to keep sky out of edge luminance.
function classify(rgb, start, i) {
  let fgSum = 0, fgCnt = 0, fgLumSum = 0, warmSum = 0
  let lumSum = 0, skySum = 0, rSum = 0, gSum = 0, bSum = 0
  for (let y = 0; y < 2; y++) {
    let p = start + y * stride
    for (let x = 0; x < 2; x++, p += 3) {
      const R = rgb[p], G = rgb[p + 1], B = rgb[p + 2]
      rSum += R; gSum += G; bSum += B
      const blueKey = B - Math.max(R, G * .74)
      const isDarkNavySky = B >= 50 && B - R > 38 && B - G > 28 && R < 44 && G < 54
      // Some sky shadows drop to RGB (0, 0, 38), still much bluer than the vest.
      const isDeepBlueSky = B < 50 && B - Math.max(R, G) >= 35
      const lum = (.25 * R + .57 * G + .18 * B) / 255
      lumSum += lum
      skySum += blueKey
      const fg = isDarkNavySky || isDeepBlueSky ? 0 : 1 - smooth(20, 44, blueKey) * smooth(30, 52, B)
      fgSum += fg
      if (fg < .46) continue
      fgCnt++
      fgLumSum += lum
      const warm = R > G && G > B ? smooth(62, 120, R - B) * smooth(108, 178, R) : 0
      warmSum += warm
    }
  }
  luma[i] = lumSum / 4
  skyKey[i] = skySum / 4
  // Pure dark-indigo sky clouds have B > 2.7x max(R, G); muted navy vest/tie stay <= 2.3x.
  const bAvg = bSum / 4, rgMax = Math.max(rSum, gSum) / 4
  pureSky[i] = bAvg >= 48 && bAvg > rgMax * 2.7 ? 1 : 0
  if (fgSum / 4 < .4 || !fgCnt) return 0
  if (warmSum / fgCnt >= .18) return 15
  return quantize(fgLumSum / fgCnt)
}

function restoreClothing() {
  visited.fill(0)
  let size = 0
  function enqueue(i) {
    if (codes[i] || visited[i]) return
    visited[i] = 1
    queue[size++] = i
  }
  function flood() {
    for (let j = 0; j < size; j++) {
      const i = queue[j]
      const x = i % width
      if (x > 0) enqueue(i - 1)
      if (x < width - 1) enqueue(i + 1)
      if (i >= width) enqueue(i - width)
      if (i < cells - width) enqueue(i + width)
    }
  }

  // Exclude exterior sky, even where it wraps around a runner.
  for (let x = 0; x < width; x++) {
    enqueue(x)
    enqueue(cells - width + x)
  }
  for (let y = 0; y < cells; y += width) {
    enqueue(y)
    enqueue(y + width - 1)
  }
  flood()

  // Protect enclosed sky pockets (bright cyan sky, royal-blue sky, or pure dark-indigo
  // sky clouds with B > 2.7x max(R, G)) without leaking into muted navy vest or tie.
  size = 0
  for (let i = 0; i < cells; i++) {
    if (!codes[i] && !visited[i] && (pureSky[i] || skyKey[i] >= 95 || (skyKey[i] >= 75 && luma[i] >= .28))) {
      enqueue(i)
    }
  }
  const canSpreadSky = n => pureSky[n] || skyKey[n] >= 80 || (skyKey[n] >= 55 && luma[n] >= .28)
  for (let j = 0; j < size; j++) {
    const i = queue[j]
    const x = i % width
    if (x > 0 && canSpreadSky(i - 1)) enqueue(i - 1)
    if (x < width - 1 && canSpreadSky(i + 1)) enqueue(i + 1)
    if (i >= width && canSpreadSky(i - width)) enqueue(i - width)
    if (i < cells - width && canSpreadSky(i + width)) enqueue(i + width)
  }

  // Restore remaining small/medium enclosed clothing pockets (vest, tie, shaded shirts).
  for (let i = 0; i < cells; i++) {
    if (codes[i] || visited[i]) continue
    size = 0
    enqueue(i)
    flood()
    let sky = 0, lum = 0
    for (let j = 0; j < size; j++) {
      sky += skyKey[queue[j]]
      lum += luma[queue[j]]
    }
    if (size <= 500 && (size <= 20 || sky / size < 75 || (lum / size < .28 && sky / size < 85))) {
      for (let j = 0; j < size; j++) {
        const index = queue[j]
        codes[index] = quantize(luma[index])
      }
    }
  }
}

function packFrame(rgb) {
  let i = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      codes[i] = classify(rgb, y * 2 * stride + x * 6, i)
      i++
    }
  }
  restoreClothing()
  const packed = Buffer.alloc(cells / 2)
  for (let j = 0; j < cells; j += 2) {
    packed[j / 2] = (codes[j] << 4) | codes[j + 1]
  }
  return packed
}

async function readFrames(stdout) {
  const frames = []
  const rgb = Buffer.alloc(stride * height * 2)
  let filled = 0
  for await (const chunk of stdout) {
    let offset = 0
    while (offset < chunk.length) {
      const copied = chunk.copy(rgb, filled, offset)
      offset += copied
      filled += copied
      if (filled === rgb.length) {
        frames.push(packFrame(rgb))
        filled = 0
      }
    }
  }
  if (filled) throw new Error('Incomplete RGB frame from ffmpeg')
  return frames
}

const decoder = spawn('ffmpeg', [
  '-v', 'error', '-i', input, '-an', '-vf', `fps=${fps},scale=960:540`,
  '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1',
], { stdio: ['ignore', 'pipe', 'inherit'] })
const [[code], frames] = await Promise.all([once(decoder, 'close'), readFrames(decoder.stdout)])
if (code !== 0 || !frames.length) throw new Error(`Failed to decode video from ${input}`)

const header = Buffer.alloc(16)
header.write('RNY1')
header.writeUInt16LE(width, 4)
header.writeUInt16LE(height, 6)
header.writeUInt16LE(fps, 8)
header.writeUInt16LE(frames.length, 10)
header.writeUInt32LE(Math.round(frames.length / fps * 1000), 12)
const compressed = gzipSync(Buffer.concat([header, ...frames]), { level: 9 })
writeFileSync(framesPath, compressed)
console.log(`Wrote ${frames.length} frames at ${fps} fps (${compressed.length} bytes) to ${framesPath}`)

execFileSync('ffmpeg', [
  '-y', '-v', 'error', '-i', input, '-vn', '-c:a', 'aac', '-b:a', '96k',
  '-ac', '2', '-ar', '44100', '-movflags', '+faststart', audioPath,
], { stdio: 'inherit' })
console.log(`Wrote audio to ${audioPath}`)
