// Precompute contrast-normalized luminance and edge-gradient fields per album image.
// Dimensions stay independent of stage size so resizing never reprocesses the album.
const fields = new WeakMap()
const clamp = x => Math.min(1, Math.max(0, x))

export function memoryField(image) {
  if (!image || image.complete === false) return null
  if (fields.has(image)) return fields.get(image)
  const iw = image.naturalWidth || image.width
  const ih = image.naturalHeight || image.height
  if (!iw || !ih) return null

  const sc = Math.min(1, 256 / Math.max(iw, ih))
  const w = Math.max(2, Math.round(iw * sc))
  const h = Math.max(2, Math.round(ih * sc))
  const work = document.createElement('canvas')
  work.width = w
  work.height = h
  const ctx = work.getContext('2d', {willReadFrequently: true})
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, w, h)
  const src = ctx.getImageData(0, 0, w, h).data

  const n = w * h
  const lum = new Float32Array(n)
  const hist = new Uint32Array(256)
  for (let i = 0; i < n; i++) {
    const p = i * 4
    const l = Math.round(.2126 * src[p] + .7152 * src[p + 1] + .0722 * src[p + 2])
    hist[l]++
    lum[i] = l
  }
  let lo = 0, hi = 255, acc = 0
  while (lo < 255 && (acc += hist[lo]) < n * .03) lo++
  acc = 0
  while (hi > lo + 1 && (acc += hist[hi]) < n * .03) hi--
  const span = Math.max(20, hi - lo)
  for (let i = 0; i < n; i++) lum[i] = clamp((lum[i] - lo) / span)

  // Mild unsharp mask + S-curve so high-contrast darks and brights pop cleanly on white paper.
  const horiz = new Float32Array(n)
  const data = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const x = i % w
    horiz[i] = (lum[x ? i - 1 : i] + 2 * lum[i] + lum[x < w - 1 ? i + 1 : i]) * .25
  }
  for (let i = 0; i < n; i++) {
    const blur = (horiz[i < w ? i : i - w] + 2 * horiz[i] +
      horiz[i + w >= n ? i : i + w]) * .25
    let v = clamp(lum[i] + (lum[i] - blur) * .45)
    const s = v * v * (3 - 2 * v)
    data[i] = clamp(v * .45 + s * .55)
  }

  // Edge gradient magnitude for crisp contour accents.
  const grad = new Float32Array(n)
  for (let y = 1; y < h - 1; y++) {
    const row = y * w
    for (let x = 1; x < w - 1; x++) {
      const i = row + x
      const gx = data[i + 1] - data[i - 1]
      const gy = data[i + w] - data[i - w]
      grad[i] = clamp(Math.hypot(gx, gy) * 1.8)
    }
  }

  const entry = {data, grad, w, h, aspect: iw / ih}
  fields.set(image, entry)
  return entry
}

export function sampleMemoryField(field, u, v, out) {
  const {w, h, data, grad} = field
  const x = clamp(u) * (w - 1)
  const y = clamp(v) * (h - 1)
  const ix = Math.min(w - 2, x | 0)
  const iy = Math.min(h - 2, y | 0)
  const fx = x - ix, fy = y - iy
  const i = iy * w + ix
  const l0 = data[i] + fx * (data[i + 1] - data[i])
  const l1 = data[i + w] + fx * (data[i + w + 1] - data[i + w])
  out.luma = l0 + fy * (l1 - l0)
  const g0 = grad[i] + fx * (grad[i + 1] - grad[i])
  const g1 = grad[i + w] + fx * (grad[i + w + 1] - grad[i + w])
  out.grad = g0 + fy * (g1 - g0)
}
