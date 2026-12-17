// createCover(canvas) exposes show/hide({x, y}) promises, instant set(0|1),
// fast (whether GPU paper-veil mode is active), and a normalized value.
// Desktop (>= 761px) sweeps a GPU-composited soft-feathered paper veil vertically
// with zero Canvas 2D drawing; mobile keeps the halftone paper-dot wave.
export const COVER_MS = { show: 520, hide: 440, fastShow: 300, fastHide: 320 }
const DESKTOP_MIN = 761

export function createCover(canvas, { paper = '#ffffff' } = {}) {
  const ctx = canvas.getContext('2d')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const veil = `linear-gradient(to bottom, transparent 0%, ${paper} 19%, ${paper} 81%, transparent 100%)`
  let width = 0, height = 0, pitch = 9, dots = [], frame = 0, motion = null, value = 0, fast = false

  function veilFrame(p) {
    const t = Math.min(1, Math.max(0, p))
    return {
      transform: `translate3d(0, ${(-90 * (1 - t)).toFixed(2)}%, 0)`,
      opacity: +(t <= 0 ? 0 : .25 + .75 * t).toFixed(3),
    }
  }

  function currentFastValue() {
    if (!motion?.anim) return value
    const timing = motion.anim.effect?.getComputedTiming?.()
    const prog = typeof timing?.progress === 'number'
      ? timing.progress
      : Math.min(1, Math.max(0, (performance.now() - motion.start) / motion.duration))
    return motion.from + (motion.target - motion.from) * prog
  }

  function stopMotion() {
    cancelAnimationFrame(frame)
    frame = 0
    if (!motion) return
    const m = motion
    motion = null
    if (m.anim) {
      m.anim.onfinish = null
      m.anim.oncancel = null
      m.anim.cancel()
    }
    m.resolve()
  }

  function applyFastStyle(v) {
    const kf = veilFrame(v)
    canvas.style.background = veil
    canvas.style.top = '-35%'
    canvas.style.height = '170%'
    canvas.style.width = '100%'
    canvas.style.transform = kf.transform
    canvas.style.opacity = String(kf.opacity)
  }

  function set(v) {
    stopMotion()
    value = v
    canvas.style.visibility = v ? 'visible' : 'hidden'
    if (fast) {
      applyFastStyle(v)
      return
    }
    canvas.style.background = 'none'
    canvas.style.top = '0'
    canvas.style.transform = ''
    canvas.style.opacity = '1'
    if (v) ctx.fillRect(0, 0, width, height)
    else ctx.clearRect(0, 0, width, height)
  }

  function prepare({ x, y }) {
    const far = Math.hypot(Math.max(x, width - x), Math.max(y, height - y)) || 1
    for (const dot of dots) {
      dot.from = dot.size
      const distance = Math.hypot(dot.x - x, dot.y - y) / far
      dot.delay = Math.min(1, distance) * .57 + dot.noise * .17
    }
  }

  function draw(t) {
    const { target, from } = motion
    value = from + (target - from) * t
    ctx.clearRect(0, 0, width, height)
    ctx.beginPath()
    for (const dot of dots) {
      const u = Math.min(1, Math.max(0, (t - dot.delay) / .26))
      dot.size = dot.from + (target - dot.from) * u * u * (3 - 2 * u)
      if (dot.size <= 0) continue
      const radius = dot.size * (pitch * Math.SQRT1_2 + .8)
      ctx.moveTo(dot.x + radius, dot.y)
      ctx.arc(dot.x, dot.y, radius, 0, 2 * Math.PI)
    }
    ctx.fill()
  }

  function tick(now) {
    const t = Math.max(0, (now - motion.start) / motion.duration)
    if (t >= 1 || reduced.matches) return set(motion.target)
    draw(t)
    frame = requestAnimationFrame(tick)
  }

  function transitionFast(target) {
    const from = motion?.anim ? currentFastValue() : value
    stopMotion()
    const span = Math.abs(target - from)
    if (span < .005 || !canvas.animate) {
      set(target)
      return Promise.resolve()
    }
    applyFastStyle(target)
    canvas.style.visibility = 'visible'
    const duration = Math.max(60, (target ? COVER_MS.fastShow : COVER_MS.fastHide) * span)
    const easing = 'cubic-bezier(.22, 1, .36, 1)'
    let resolve
    const promise = new Promise(done => { resolve = done })
    const anim = canvas.animate([veilFrame(from), veilFrame(target)], { duration, easing })
    const m = { target, from, start: performance.now(), duration, anim, resolve, promise }
    motion = m
    anim.onfinish = () => {
      if (motion !== m) return
      motion = null
      value = target
      applyFastStyle(target)
      canvas.style.visibility = target ? 'visible' : 'hidden'
      resolve()
    }
    anim.oncancel = () => {
      if (motion !== m) return
      motion = null
      resolve()
    }
    return promise
  }

  function transition(target, origin) {
    if (reduced.matches || (!motion && value === target)) {
      set(target)
      return Promise.resolve()
    }
    if (motion?.target === target) return motion.promise
    if (fast) return transitionFast(target)
    const wasMotion = !!motion
    stopMotion()
    if (!wasMotion) for (const dot of dots) dot.size = value
    canvas.style.background = 'none'
    canvas.style.top = '0'
    canvas.style.transform = ''
    canvas.style.opacity = '1'
    canvas.style.visibility = 'visible'
    prepare(origin)
    let resolve
    const promise = new Promise(done => { resolve = done })
    motion = {
      target, origin, from: value, start: performance.now(),
      duration: Math.max(40, (target ? COVER_MS.show : COVER_MS.hide) * Math.abs(target - value)),
      resolve, promise
    }
    frame = requestAnimationFrame(tick)
    return promise
  }

  function resize() {
    width = window.innerWidth
    height = window.innerHeight
    const nextFast = width >= DESKTOP_MIN
    const active = motion
    if (nextFast) {
      fast = true
      dots = []
      canvas.width = 1
      canvas.height = 1
      if (!active) return set(value)
      if (!active.anim) transitionFast(active.target)
      return
    }
    fast = false
    const scale = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    canvas.style.top = '0'
    canvas.style.transform = ''
    canvas.style.width = width + 'px'
    canvas.style.height = height + 'px'
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)
    ctx.fillStyle = paper
    pitch = 9
    const step = pitch * Math.SQRT1_2
    dots = []
    for (let row = -1; row * step <= height + step; row++) {
      for (let col = (row & 1) - 2; col * step <= width + step; col += 2) {
        const x = col * step, y = row * step
        const noise = .65 * Math.random() + .175 * (2 + Math.sin(x / 52) + Math.cos(y / 37))
        dots.push({ x, y, noise, size: value, from: value, delay: 0 })
      }
    }
    if (!active) return set(value)
    if (active.anim) return set(active.target)
    prepare(active.origin)
    // Rebuild the wave at its current phase on the new grid.
    for (const dot of dots) dot.from = active.from
    draw((value - active.from) / (active.target - active.from))
  }

  window.addEventListener('resize', resize)
  resize()
  return {
    show: origin => transition(1, origin),
    hide: origin => transition(0, origin),
    set,
    get fast() { return fast },
    get value() { return motion?.anim ? currentFastValue() : value }
  }
}
