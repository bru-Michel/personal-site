// The built-in photos are 176 × 132, four bits per letter's tone. No names,
// GPS tags, or full-resolution originals are needed to render them.
const collection = [
  'suit',
  'crossing',
  'falls',
  'reaching',
  'columns',
  'neon',
  'pose',
  'ceiling',
  'mural',
  'windows',
  'towers',
  'classroom',
]
const width = 176, height = 132

async function readPhoto(id) {
  const response = await fetch('/memories/' + id + '.bin')
  if (!response.ok) throw Error('Could not load ' + id)
  const packed = new Uint8Array(await response.arrayBuffer())
  if (packed.length !== width * height / 2) throw Error('Incomplete memory')
  const image = document.createElement('canvas')
  image.width = width
  image.height = height
  const draw = image.getContext('2d')
  const pixels = draw.createImageData(width, height)
  for (let i = 0; i < width * height; i++) {
    const value = ((packed[i >> 1] >> (i % 2 * 4)) & 15) * 17
    pixels.data.fill(value, i * 4, i * 4 + 3)
    pixels.data[i * 4 + 3] = 255
  }
  draw.putImageData(pixels, 0, 0)
  return image
}

export async function loadCollection() {
  const results = await Promise.allSettled(collection.map(readPhoto))
  return results.filter(r => r.status === 'fulfilled').map(r => r.value)
}
