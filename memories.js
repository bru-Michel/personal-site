// Prepare a crisp, normalized display texture per album image. Dimensions are
// independent of the stage, so resizing or rotating never reprocesses the album.
const textures = new WeakMap()
const clamp = x => Math.min(1, Math.max(0, x))

export function memoryTexture(image) {
  if (!image || image.complete === false) return null
  if (textures.has(image)) return textures.get(image)
  const iw = image.naturalWidth || image.width
  const ih = image.naturalHeight || image.height
  if (!iw || !ih) return null

  // Sample original to check whether it is monochrome (built-in .bin) or full color.
  const probeScale = Math.min(1, 512 / Math.max(iw, ih))
  const pw = Math.max(2, Math.round(iw * probeScale))
  const ph = Math.max(2, Math.round(ih * probeScale))
  const probe = document.createElement('canvas')
  probe.width = pw
  probe.height = ph
  const pctx = probe.getContext('2d', {willReadFrequently: true})
  pctx.imageSmoothingQuality = 'high'
  pctx.drawImage(image, 0, 0, pw, ph)
  const src = pctx.getImageData(0, 0, pw, ph).data

  let isColor = false
  const step = Math.max(1, Math.floor((pw * ph) / 300))
  for (let i = 0; i < pw * ph; i += step) {
    const p = i * 4
    if (Math.abs(src[p] - src[p + 1]) > 10 || Math.abs(src[p + 1] - src[p + 2]) > 10) {
      isColor = true
      break
    }
  }

  let canvas, w, h
  if (isColor) {
    // Preserve full user-photo color and resolution (bounded cleanly for WebGL).
    const maxDim = 1024
    const sc = Math.min(1, maxDim / Math.max(iw, ih))
    w = Math.max(2, Math.round(iw * sc))
    h = Math.max(2, Math.round(ih * sc))
    canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, w, h)
  } else {
    // Built-in 4-bit grayscale memories: normalize tonal range, gently sharpen,
    // and upscale 2x with high-quality filtering so the unveiled print is crisp.
    const n = pw * ph
    const lum = new Float32Array(n)
    const hist = new Uint32Array(256)
    for (let i = 0; i < n; i++) {
      const p = i * 4
      const l = Math.round(.2126 * src[p] + .7152 * src[p + 1] + .0722 * src[p + 2])
      hist[l]++
      lum[i] = l
    }
    let lo = 0, hi = 255, acc = 0
    while (lo < 255 && (acc += hist[lo]) < n * .02) lo++
    acc = 0
    while (hi > lo + 1 && (acc += hist[hi]) < n * .02) hi--
    const span = Math.max(20, hi - lo)
    for (let i = 0; i < n; i++) lum[i] = clamp((lum[i] - lo) / span)

    // Separable 3x3 Gaussian unsharp mask.
    const horiz = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const x = i % pw
      horiz[i] = (lum[x ? i - 1 : i] + 2 * lum[i] + lum[x < pw - 1 ? i + 1 : i]) * .25
    }
    const out = pctx.createImageData(pw, ph)
    for (let i = 0; i < n; i++) {
      const blur = (horiz[i < pw ? i : i - pw] + 2 * horiz[i] +
        horiz[i + pw >= n ? i : i + pw]) * .25
      let v = clamp(lum[i] + (lum[i] - blur) * .38)
      // Gentle S-curve for rich darks and luminous highlights.
      const s = v * v * (3 - 2 * v)
      v = clamp(v * .55 + s * .45)
      const b = Math.round(v * 255)
      const p = i * 4
      out.data[p] = b
      out.data[p + 1] = b
      out.data[p + 2] = b
      out.data[p + 3] = 255
    }
    pctx.putImageData(out, 0, 0)

    const up = pw < 320 ? 2 : 1
    w = pw * up
    h = ph * up
    canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(probe, 0, 0, w, h)
  }

  const entry = {canvas, w, h, aspect: iw / ih, isColor}
  textures.set(image, entry)
  return entry
}
