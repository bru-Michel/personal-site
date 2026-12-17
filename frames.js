const headerBytes = 16
const magic = 0x524e5931 // RNY1
const maxFrameData = 128 * 1024 * 1024

// A proxy may already have decoded the gzip layer. Keep even a fragmented
// signature in the stream so the inflater or the header parser sees it too.
async function openFrames(reader) {
  const prefix = new Uint8Array(4)
  const chunks = []
  let size = 0
  while (size < prefix.length) {
    const { value, done } = await reader.read()
    if (done) throw new Error('Truncated frame stream signature')
    if (!value.length) continue
    chunks.push(value)
    const part = value.subarray(0, prefix.length - size)
    prefix.set(part, size)
    size += part.length
  }

  const gzip = prefix[0] === 0x1f && prefix[1] === 0x8b
  if (!gzip && new DataView(prefix.buffer).getUint32(0) !== magic) {
    throw new Error('Expected gzip or RNY1 frame data')
  }
  if (gzip && typeof DecompressionStream === 'undefined') {
    throw new Error('This browser needs DecompressionStream to decode gzip frames')
  }

  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      chunks.length = 0
    },
    async pull(controller) {
      const { value, done } = await reader.read()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    cancel: reason => reader.cancel(reason),
  })
  return (gzip ? body.pipeThrough(new DecompressionStream('gzip')) : body).getReader()
}

function readHeader(bytes) {
  const view = new DataView(bytes.buffer)
  if (view.getUint32(0) !== magic) throw new Error('Invalid RNY1 header')
  const width = view.getUint16(4, true)
  const height = view.getUint16(6, true)
  const fps = view.getUint16(8, true)
  const frameCount = view.getUint16(10, true)
  const duration = view.getUint32(12, true) / 1000
  if (!width || width % 2 || !height || !fps || !frameCount || !duration ||
      width * height / 2 * frameCount > maxFrameData) {
    throw new Error('Invalid RNY1 dimensions, frame count or timing')
  }
  return { width, height, fps, frameCount, duration }
}

export function createFrameStream(url, { onFirstFrame, onProgress, onComplete, onError } = {}) {
  let controller, frames, frameBytes
  const stream = {
    frameAt(index) {
      const { loadedFrames, complete, frameCount } = stream
      if (!loadedFrames) return null
      const i = complete
        ? ((index % frameCount) + frameCount) % frameCount
        : Math.min(Math.max(0, index), loadedFrames - 1)
      return frames.subarray(i * frameBytes, (i + 1) * frameBytes)
    },
    retry() {
      controller?.abort()
      controller = new AbortController()
      frames = null
      Object.assign(stream, {
        width: 480, height: 270, fps: 24, frameCount: 0, duration: 28,
        loadedFrames: 0, complete: false, error: null,
      })
      load(controller.signal)
    },
  }

  async function load(signal) {
    let reader
    const cancel = () => reader?.cancel().catch(() => {})
    try {
      const response = await fetch(url, { mode: 'cors', credentials: 'same-origin', signal })
      if (signal.aborted) return
      if (!response.ok) throw new Error(`Frame request failed (HTTP ${response.status})`)
      if (!response.body?.getReader) throw new Error('Frame loading requires a streaming response body')
      reader = response.body.getReader()
      signal.addEventListener('abort', cancel, { once: true })
      reader = await openFrames(reader)

      const header = new Uint8Array(headerBytes)
      let headerSize = 0, written = 0
      while (!signal.aborted) {
        const { done, value } = await reader.read()
        if (signal.aborted) return
        if (done) break
        let chunk = value
        if (headerSize < headerBytes) {
          const part = chunk.subarray(0, headerBytes - headerSize)
          header.set(part, headerSize)
          headerSize += part.length
          if (headerSize < headerBytes) continue
          Object.assign(stream, readHeader(header))
          frameBytes = (stream.width * stream.height) >> 1
          frames = new Uint8Array(stream.frameCount * frameBytes)
          chunk = chunk.subarray(part.length)
        }
        if (written + chunk.length > frames.length) throw new Error('Unexpected extra RNY1 frame data')
        frames.set(chunk, written)
        written += chunk.length
        const loaded = Math.floor(written / frameBytes)
        if (loaded > stream.loadedFrames) {
          const first = stream.loadedFrames === 0
          stream.loadedFrames = loaded
          if (first) onFirstFrame?.(stream)
          if (!signal.aborted) onProgress?.(stream)
        }
      }
      // Wait for EOF so gzip checksum errors cannot be reported as success.
      if (signal.aborted) return
      if (headerSize !== headerBytes || written !== frames.length) {
        throw new Error('Truncated RNY1 frame stream')
      }
      stream.complete = true
      onComplete?.(stream)
    } catch (err) {
      if (signal.aborted) return
      cancel()
      stream.error = err
      onError?.(err)
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }

  stream.retry()
  return stream
}
