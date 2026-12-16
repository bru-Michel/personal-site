// Dissolving digital memories: organic film-grain tone mapping with smooth
// contour extraction, slow liquid slit-scan melt ribbons, and dreamy
// double-exposure drift (no harsh choppy glitch blocks).

const OVER = 1.14               // overscan for slow cinematic drift and melt

function ign(x, y) {
  const a = (0.06711056 * x + 0.00583715 * y) % 1
  return (52.9829189 * a) % 1
}

// Pure pixel pass: RGBA in, two RGBA layers out:
// - main: R = smooth normalized tone, G = contour edge strength, B = tone, A = 255
// - echo: soft bright/contour layer for slow double-exposure afterimage
export function ditherPixels(src, w, h) {
  const n = w * h, lum = new Float32Array(n), hist = new Uint32Array(256)
  for (let i = 0; i < n; i++) {
    const l = (.2126 * src[i * 4] + .7152 * src[i * 4 + 1] + .0722 * src[i * 4 + 2]) / 255
    lum[i] = l
    hist[Math.min(255, (l * 255) | 0)]++
  }
  let lo = 0, hi = 255, acc = 0
  while (lo < 255 && (acc += hist[lo]) < n * .02) lo++
  acc = 0
  while (hi > lo + 1 && (acc += hist[hi]) < n * .02) hi--
  const lo1 = lo / 255, span = Math.max(.08, (hi - lo) / 255)

  const norm = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let L = (lum[i] - lo1) / span
    L = L < 0 ? 0 : L > 1 ? 1 : L
    norm[i] = Math.pow(L, .85)
  }

  const out = new Uint8ClampedArray(n * 4), echo = new Uint8ClampedArray(n * 4)
  for (let y = 0; y < h; y++) {
    const ym = y > 0 ? y - 1 : 0
    const yp = y < h - 1 ? y + 1 : h - 1
    for (let x = 0; x < w; x++) {
      const i = y * w + x, p = i * 4
      const xm = x > 0 ? x - 1 : 0
      const xp = x < w - 1 ? x + 1 : w - 1
      const L = norm[i]
      // Smooth 2D gradient magnitude for luminous contour lines
      const gx = norm[y * w + xp] - norm[y * w + xm]
      const gy = norm[yp * w + x] - norm[ym * w + x]
      const edge = Math.min(1, Math.hypot(gx, gy) * 2.8)
      // Gentle organic film grain (no repeating grid)
      const grain = (ign(x, y) - .5) * .08
      const tone = Math.max(0, Math.min(255, Math.round((L + grain) * 255)))
      out[p] = tone
      out[p + 1] = Math.round(edge * 255)
      out[p + 2] = tone
      out[p + 3] = 255

      const glow = Math.max(0, Math.min(1, edge * .85 + Math.max(0, L - .48) * 1.15))
      echo[p] = tone
      echo[p + 1] = Math.round(glow * 255)
      echo[p + 2] = tone
      echo[p + 3] = Math.round(glow * 165)
    }
  }
  return {out, echo}
}

const cache = new WeakMap()

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  return c
}

function buffers(image, width, height) {
  const cell = Math.max(1.5, Math.min(2.5, Math.max(width, height) / 640))
  const bw = Math.max(16, Math.ceil(width * OVER / cell)), bh = Math.max(16, Math.ceil(height * OVER / cell))
  const key = bw + 'x' + bh
  const hit = cache.get(image)
  if (hit && hit.key === key) return hit

  const iw = image.naturalWidth || image.width, ih = image.naturalHeight || image.height
  const sc = Math.max(bw / iw, bh / ih), cw = bw / sc, ch = bh / sc
  const work = makeCanvas(bw, bh), wctx = work.getContext('2d', {willReadFrequently: true})
  wctx.imageSmoothingEnabled = true
  wctx.imageSmoothingQuality = 'high'
  wctx.drawImage(image, (iw - cw) / 2, (ih - ch) / 2, cw, ch, 0, 0, bw, bh)

  let entry
  try {
    const {out, echo} = ditherPixels(wctx.getImageData(0, 0, bw, bh).data, bw, bh)
    const echoCanvas = makeCanvas(bw, bh)
    wctx.putImageData(new ImageData(out, bw, bh), 0, 0)
    echoCanvas.getContext('2d').putImageData(new ImageData(echo, bw, bh), 0, 0)
    entry = {key, bw, bh, main: work, echo: echoCanvas, alpha: 1}
  } catch {
    entry = {key, bw, bh, main: work, echo: null, alpha: .35}
  }
  cache.set(image, entry)
  return entry
}

export function drawMemory(ctx, image, width, height, timeSeconds, intensity, seed = 0) {
  if (!image || !(intensity > .002) || !(width > 0) || !(height > 0)) return
  if (image.complete === false || !(image.naturalWidth || image.width)) return
  const m = buffers(image, width, height)
  const t = timeSeconds, s = seed | 0, fade = Math.min(1, Math.max(0, intensity))

  // Smooth breathing pan & zoom inside overscan
  const z = 1.02 + .045 * (.5 + .5 * Math.sin(t * .14 + s))
  const vw = m.bw / OVER / z, vh = m.bh / OVER / z
  const mx = (m.bw - vw) / 2, my = (m.bh - vh) / 2
  const sx0 = mx + mx * .75 * Math.sin(t * .11 + s * 1.7)
  const sy0 = my + my * .75 * Math.cos(t * .09 + s * 2.3)

  ctx.save()
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  const base = fade * fade * (3 - 2 * fade) * m.alpha

  // Base full-frame smooth exposure
  ctx.globalAlpha = base
  ctx.drawImage(m.main, sx0, sy0, vw, vh, 0, 0, width, height)

  // Soft liquid slit-scan melt: gentle vertical/horizontal stretch ribbons
  // that breathe slowly across the frame like warping film emulsion.
  const melt = .28 + (1 - fade) * .55
  for (let i = 0; i < 4; i++) {
    const phase = t * (.22 + i * .07) + s * 1.3 + i * 1.9
    const cy = (.16 + .68 * (.5 + .5 * Math.sin(phase))) * height
    const bandH = height * (.06 + .05 * (.5 + .5 * Math.cos(phase * .7)))
    const y0 = Math.max(0, cy - bandH * .5)
    const sy = sy0 + (y0 / height) * vh
    const driftX = Math.sin(phase * 1.3) * width * .045 * melt
    ctx.globalAlpha = base * .32 * melt
    ctx.drawImage(m.main, sx0, sy, vw, Math.max(1, vh * .018), driftX, y0, width, bandH)
  }

  // Dreamy double-exposure afterimage orbiting slowly behind the main frame
  if (m.echo) {
    const ox = Math.sin(t * .55 + s) * width * (.018 + (1 - fade) * .035)
    const oy = Math.cos(t * .42 + s * .7) * height * (.014 + (1 - fade) * .025)
    ctx.globalAlpha = base * (.42 + (1 - fade) * .28)
    ctx.drawImage(m.echo, sx0, sy0, vw, vh, ox, oy, width, height)
  }
  ctx.restore()
}
