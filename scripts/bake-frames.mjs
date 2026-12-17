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
const width = 320, height = 180, fps = 24
const stride = width * 3 * 3 // Three source pixels per cell, three bytes per pixel.

function smooth(a, b, value) {
  const x = Math.max(0, Math.min(1, (value - a) / (b - a)))
  return x * x * (3 - 2 * x)
}

// Key each full-resolution pixel before averaging to keep sky out of edge luminance.
function classify(rgb, start) {
  let fgSum = 0, fgCnt = 0, fgLumSum = 0, warmSum = 0, warmMax = 0
  for (let y = 0; y < 3; y++) {
    let p = start + y * stride
    for (let x = 0; x < 3; x++, p += 3) {
      const R = rgb[p], G = rgb[p + 1], B = rgb[p + 2]
      const blueKey = B - Math.max(R, G * .74)
      const isDarkNavySky = B > R * 1.55 + 14 && B > G * 1.32 + 10 && B - R > 26 && R < 44 && G < 54
      const fg = isDarkNavySky ? 0 : 1 - smooth(20, 44, blueKey) * smooth(30, 52, B)
      fgSum += fg
      if (fg < .46) continue
      fgCnt++
      fgLumSum += (.25 * R + .57 * G + .18 * B) / 255
      const warm = R > G && G > B ? smooth(62, 120, R - B) * smooth(108, 178, R) : 0
      warmSum += warm
      warmMax = Math.max(warmMax, warm)
    }
  }
  if (fgSum / 9 < .4 || !fgCnt) return 0
  if (warmSum / fgCnt >= .16 || warmMax >= .42) return 15
  const luma = fgLumSum / fgCnt
  return Math.min(13, Math.max(0, Math.round(luma * 13))) + 1
}

function packFrame(rgb) {
  const packed = Buffer.alloc(width * height / 2)
  let i = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x += 2) {
      const p = y * 3 * stride + x * 9
      packed[i++] = (classify(rgb, p) << 4) | classify(rgb, p + 9)
    }
  }
  return packed
}

async function readFrames(stdout) {
  const frames = []
  const rgb = Buffer.alloc(stride * height * 3)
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
