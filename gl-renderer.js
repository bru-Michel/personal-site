const vertex = `#version 300 es
layout(location = 0) in vec2 aQuad;
layout(location = 1) in vec2 aPosition;
uniform vec2 uRes;

vec4 clipPosition(vec2 px) {
  return vec4(px / uRes * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
}
`

const fragment = `#version 300 es
precision highp float;
precision highp int;
out vec4 outColor;
`

const dotVertex = vertex + `
layout(location = 2) in float aRadius;
out vec2 vLocalPx;
flat out float vRadius;
void main() {
  vRadius = aRadius;
  vLocalPx = (aQuad * 2.0 - 1.0) * (aRadius + 1.0);
  gl_Position = clipPosition(aPosition + vLocalPx);
}`

const dotFragment = fragment + `
in vec2 vLocalPx;
flat in float vRadius;
void main() {
  float cov = 1.0 - smoothstep(vRadius - 0.75, vRadius + 0.75, length(vLocalPx));
  float a = cov * 0.94;
  if (a <= 0.001) discard;
  outColor = vec4(vec3(7.0, 7.0, 9.0) / 255.0 * a, a);
}`

const cellVertex = vertex + `
layout(location = 2) in vec2 aTile;
layout(location = 3) in float aAlpha;
uniform ivec3 uGrid;
uniform float uSize;
flat out ivec2 vTileOrigin;
flat out float vAlpha;
out vec2 vLocal;
void main() {
  vTileOrigin = clamp(ivec2(aTile), ivec2(0), uGrid.xy - 1) * uGrid.z;
  vLocal = aQuad * float(uGrid.z);
  vAlpha = aAlpha;
  gl_Position = clipPosition(aPosition + aQuad * uSize);
}`

const cellFragment = fragment + `
uniform highp sampler2D uAtlas;
uniform ivec3 uGrid;
flat in ivec2 vTileOrigin;
flat in float vAlpha;
in vec2 vLocal;
void main() {
  ivec2 local = clamp(ivec2(floor(vLocal)), ivec2(0), ivec2(uGrid.z - 1));
  outColor = texelFetch(uAtlas, vTileOrigin + local, 0) * vAlpha;
}`

export function createGridRenderer(canvas, { onContextRestored } = {}) {
  const gl = canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false,
    premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance',
  })
  if (!gl) return null

  let width = canvas.width, height = canvas.height
  let dots, cells, texture, atlas
  let ready = false

  function makeBatch(quad, vs, fs, sizes) {
    const program = gl.createProgram()
    for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const shader = gl.createShader(type)
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program)
      gl.deleteProgram(program)
      throw new Error(log)
    }

    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, quad)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    const stride = sizes.reduce((sum, size) => sum + size, 0)
    let offset = 0
    for (let i = 0; i < sizes.length; i++) {
      gl.enableVertexAttribArray(i + 1)
      gl.vertexAttribPointer(i + 1, sizes[i], gl.FLOAT, false, stride * 4, offset * 4)
      gl.vertexAttribDivisor(i + 1, 1)
      offset += sizes[i]
    }
    return { program, vao, buffer, stride, capacity: 0, res: gl.getUniformLocation(program, 'uRes') }
  }

  function beginFrame() {
    gl.viewport(0, 0, width, height)
    gl.clearColor(1, 1, 1, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
  }

  function uploadAtlas() {
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas.canvas)
    gl.useProgram(cells.program)
    gl.uniform3i(cells.grid, atlas.cols, atlas.rows, atlas.tile)
  }

  function init() {
    ready = false
    beginFrame()
    try {
      const quad = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, quad)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)
      dots = makeBatch(quad, dotVertex, dotFragment, [2, 1])
      cells = makeBatch(quad, cellVertex, cellFragment, [2, 2, 1])
      cells.grid = gl.getUniformLocation(cells.program, 'uGrid')
      cells.size = gl.getUniformLocation(cells.program, 'uSize')
      texture = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      if (atlas) uploadAtlas()
      ready = !gl.isContextLost()
    } catch (error) {
      console.warn('Grid renderer initialization failed', error)
    }
    return ready
  }

  function draw(batch, data, count, size) {
    gl.useProgram(batch.program)
    gl.uniform2f(batch.res, width, height)
    if (batch === cells) gl.uniform1f(batch.size, size)
    gl.bindVertexArray(batch.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, batch.buffer)
    if (count > batch.capacity) {
      batch.capacity = Math.max(count, batch.capacity * 2, 256)
      gl.bufferData(gl.ARRAY_BUFFER, batch.capacity * batch.stride * 4, gl.DYNAMIC_DRAW)
    }
    // WebGL2 accepts an element range directly, avoiding a new subarray view per frame.
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count * batch.stride)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count)
  }

  if (!init()) return null
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault()
    ready = false
  })
  canvas.addEventListener('webglcontextrestored', () => {
    if (init()) onContextRestored?.()
  })

  return {
    resize(widthPx, heightPx) {
      width = widthPx
      height = heightPx
      beginFrame()
    },
    setAtlas(atlasCanvas, nCols, nRows, tilePx) {
      atlas = { canvas: atlasCanvas, cols: nCols, rows: nRows, tile: tilePx }
      if (ready && !gl.isContextLost()) uploadAtlas()
    },
    beginFrame,
    drawDots(dotData, dotCount) {
      if (dotCount > 0 && ready && !gl.isContextLost()) draw(dots, dotData, dotCount)
    },
    drawCells(cellData, cellCount, tilePx) {
      if (cellCount > 0 && atlas && ready && !gl.isContextLost()) draw(cells, cellData, cellCount, tilePx)
    },
    isContextLost: () => gl.isContextLost(),
  }
}
