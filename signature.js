// Random site-matched glitch animation engine for the lowercase "brunix michel" wordmarks
// (header signature and About heading). Randomly cycles across punch-card, chroma-mosaic,
// micro-stipple, xray-slice, glyph-scramble, and halftone-shear with zero layout shift.

const STYLES = [
  'punch-card',
  'chroma-mosaic',
  'micro-stipple',
  'xray-slice',
  'glyph-scramble',
  'halftone-shear',
]
const PALETTE = [
  ['#e42498', '#ffffff'],
  ['#1cd8e8', '#060608'],
  ['#4ce028', '#060608'],
  ['#2a4ae6', '#ffffff'],
  ['#ff5a14', '#ffffff'],
  ['#7c2ae0', '#ffffff'],
]
const LYRICS = [...'mylungshopebreathe+·:']
const TOKENS = ['+', '—', '●', '◉', '▣']

const range = (min, max) => min + Math.floor(Math.random() * (max - min + 1))
const pick = list => list[range(0, list.length - 1)]

function part(parent, className, text = '', tag = 'span') {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  parent.append(node)
  return node
}

function bindWordmark(sig, { isActive = () => true } = {}) {
  const name = sig?.querySelector('.name')
  if (!sig || !name) return null

  const text = name.textContent.trim().toLowerCase()
  name.textContent = ''
  for (const ch of text) {
    const slot = part(name, 'ch', ch)
    slot.setAttribute('aria-hidden', 'true')
  }

  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const CYCLE_MS = 15000
  let cleanup = null
  let loopTimer = 0
  let lastStyle = ''
  let cycleStart = performance.now()

  function reset() {
    cleanup?.()
    cleanup = null
  }

  function glitch(intensity = 0) {
    reset()
    // Avoid repeating the same glitch style twice in a row so every burst feels fresh.
    let style = pick(STYLES)
    if (style === lastStyle) style = pick(STYLES.filter(s => s !== lastStyle))
    lastStyle = style

    const overlays = []
    const timers = []
    const slots = [...name.children].filter(slot => slot.textContent !== ' ')
    const selected = []
    const maxCount = intensity > .6 ? 6 : 4
    const count = range(2, maxCount)
    while (selected.length < count && slots.length) {
      selected.push(...slots.splice(range(0, slots.length - 1), 1))
    }

    const overlay = (slot, cls, txt) => {
      const node = part(slot, cls, txt)
      overlays.push(node)
      return node
    }
    const later = (fn, delay) => timers.push(setTimeout(fn, delay))

    cleanup = () => {
      timers.forEach(clearTimeout)
      overlays.forEach(node => node.remove())
      selected.forEach(slot => slot.classList.remove('replace'))
    }

    const speed = 1 - intensity * .48
    let duration = Math.round(range(190, 330) * speed)
    if (style === 'xray-slice') {
      const strip = overlay(name, 'negative')
      for (const slot of name.querySelectorAll(':scope > .ch')) {
        strip.append(slot.cloneNode(true))
      }
      duration = Math.round(range(280, 420) * speed)
      if (!reduced.matches) {
        later(() => { strip.style.clipPath = 'inset(52% 0 26%)' }, duration * .35)
        later(() => { strip.style.clipPath = 'inset(27% 0 57%)' }, duration * .72)
      }
    } else {
      const frames = reduced.matches ? 1 : range(3, 5)
      selected.forEach((slot, i) => {
        const letter = slot.textContent
        slot.classList.add('replace')
        switch (style) {
          case 'punch-card': {
            const shape = pick(['dot', 'ring', 'letter'])
            const tile = overlay(slot, 'tile ' + shape)
            if (shape === 'letter') part(tile, '', letter, 'b')
            break
          }
          case 'chroma-mosaic': {
            const tile = overlay(slot, 'tile')
            const [bg, ink] = pick(PALETTE)
            tile.style.background = bg
            tile.style.color = ink
            part(tile, '', i === 0 ? pick(['+', '—']) : letter, 'b')
            break
          }
          case 'micro-stipple': {
            const dust = overlay(slot, 'dust')
            for (let n = 0; n < 22; n++) {
              const speck = part(dust, '', pick(LYRICS), 'i')
              speck.style.left = range(-4, 87) + '%'
              speck.style.top = range(-3, 84) + '%'
            }
            break
          }
          case 'glyph-scramble': {
            const token = overlay(slot, 'token', pick(TOKENS))
            for (let n = 1; n < frames; n++) {
              later(() => {
                token.textContent = pick(n % 2 ? LYRICS : TOKENS)
              }, duration * n / frames)
            }
            break
          }
          case 'halftone-shear':
            overlay(slot, 'screen rest', letter)
            overlay(slot, 'screen cut', letter)
            break
        }
      })
    }

    later(reset, reduced.matches ? 320 : duration)
  }

  function stopLoop() {
    clearTimeout(loopTimer)
    loopTimer = 0
    reset()
  }

  function cycleRamp() {
    const u = ((performance.now() - cycleStart) % CYCLE_MS) / CYCLE_MS
    return Math.pow(u, 1.65)
  }

  function scheduleNext(firstDelay) {
    clearTimeout(loopTimer)
    if (reduced.matches || document.hidden || !isActive()) return
    const ramp = cycleRamp()
    const delay = firstDelay ?? Math.round(range(540, 920) * (1 - ramp * .76))
    loopTimer = setTimeout(() => {
      loopTimer = 0
      if (reduced.matches || document.hidden || !isActive()) return
      const cur = cycleRamp()
      const chance = .11 + cur * .81
      if (Math.random() < chance) glitch(cur)
      scheduleNext()
    }, delay)
  }

  function sync() {
    stopLoop()
    cycleStart = performance.now()
    if (!reduced.matches && !document.hidden && isActive()) {
      scheduleNext(range(650, 1200))
    }
  }

  // Trigger a fresh random glitch on wordmark hover or click.
  sig.addEventListener('pointerenter', event => {
    if (!reduced.matches && event.pointerType !== 'touch' && isActive()) glitch()
  })
  sig.addEventListener('click', () => {
    if (isActive()) glitch()
  })

  reduced.addEventListener('change', sync)
  document.addEventListener('visibilitychange', sync)
  window.addEventListener('pagehide', stopLoop)
  window.addEventListener('pageshow', sync)
  sync()
  return { sync, stopLoop }
}

export function initSignature() {
  bindWordmark(document.querySelector('.signature'))
  const about = bindWordmark(document.querySelector('.about-name'), {
    isActive: () => document.body.classList.contains('about-open'),
  })
  return {
    syncAbout() { about?.sync() },
  }
}
