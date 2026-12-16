import {loadCollection} from './collection.js'
import {paint, setAlbum, resize, setPointer, isMeshActive} from './art.js'

const $ = s => document.querySelector(s)
const stage = $('#stage')
const film = $('video')
const sound = $('#sound')

let t = 0, previous = 0, loopOffset = 0, lastVideoMove = 0, raf = 0, lastFrameNow = 0

function scheduleLoop() {
  if (raf || document.hidden) return
  lastFrameNow = performance.now()
  raf = requestAnimationFrame(tick)
}

function tick(nowMs) {
  raf = 0
  if (document.hidden) return
  const dt = Math.min(.05, Math.max(0, (nowMs - lastFrameNow) / 1000))
  lastFrameNow = nowMs

  const playing = !film.paused
  if (playing) {
    const now = film.currentTime
    const duration = film.duration
    const wrapped = Number.isFinite(duration) && previous - now > duration / 2
    if (wrapped) {
      loopOffset += duration
      previous = now
      lastVideoMove = nowMs
    } else if (now > previous) {
      previous = now
      lastVideoMove = nowMs
    }
    const videoT = loopOffset + previous
    if (nowMs - lastVideoMove < 120) {
      t = Math.min(videoT + .04, Math.max(videoT, t + dt))
    } else {
      t = Math.max(t, videoT)
    }
  }

  paint(t)

  if (playing || isMeshActive()) {
    raf = requestAnimationFrame(tick)
  }
}

function updatePlayback() {
  const playing = !film.paused && !document.hidden
  document.body.classList.toggle('playing', playing)
  if (playing || isMeshActive()) scheduleLoop()
}

function syncVideo() {
  if (document.hidden) {
    film.pause()
    return
  }
  film.play().catch(() => {
    // Autoplay restrictions (e.g. Low Power Mode) start on the first gesture.
    if (film.paused) updatePlayback()
  })
}

film.onplay = film.onpause = updatePlayback
film.onloadeddata = () => {
  paint(t)
  scheduleLoop()
}
film.onerror = () => {
  if (film.src.endsWith('/escape-mobile.mp4')) {
    film.src = '/escape.mp4'
    previous = 0
    syncVideo()
    return
  }
  film.pause()
  $('#videoError').hidden = false
  sound.hidden = true
}
$('#retry').onclick = () => {
  $('#videoError').hidden = true
  sound.hidden = false
  previous = 0
  film.src = preferredSource
  syncVideo()
}
// Live Web Audio 16/32-bit interpolated console-era bitcrusher
// (~18 kHz linear-interpolated PCM + gentle 10.5-bit DAC sheen + warm 9.5 kHz reconstruction filter).
let audioCtx = null, audioReady = false
const workletCode = `
class Bitcrusher extends AudioWorkletProcessor {
  constructor() { super(); this.ph = [0, 0]; this.prev = [0, 0]; this.next = [0, 0]; }
  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0];
    if (!inp || !inp.length) return true;
    const step = Math.pow(0.5, 10.5), inv = 1 / step, hold = 2.45, wet = 0.58;
    for (let ch = 0; ch < out.length; ch++) {
      const src = inp[ch] || inp[0], dst = out[ch];
      let p = this.ph[ch] || 0, a = this.prev[ch] || 0, b = this.next[ch] || 0;
      for (let i = 0; i < dst.length; i++) {
        p += 1;
        if (p >= hold) {
          p -= hold;
          a = b;
          b = Math.round(src[i] * inv) * step;
        }
        const frac = p / hold;
        const interp = a + (b - a) * frac;
        dst[i] = src[i] * (1 - wet) + interp * wet;
      }
      this.ph[ch] = p; this.prev[ch] = a; this.next[ch] = b;
    }
    return true;
  }
}
registerProcessor('bitcrusher', Bitcrusher);`

async function ensureBitcrusher() {
  if (audioReady) {
    if (audioCtx?.state === 'suspended') audioCtx.resume().catch(() => {})
    return
  }
  audioReady = true
  const AC = window.AudioContext || window.webkitAudioContext
  if (!AC) return
  try {
    audioCtx = new AC()
    const source = audioCtx.createMediaElementSource(film)
    const lp = audioCtx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 9500
    lp.Q.value = .65
    lp.connect(audioCtx.destination)

    if (audioCtx.audioWorklet) {
      const url = URL.createObjectURL(new Blob([workletCode], {type: 'application/javascript'}))
      try {
        await audioCtx.audioWorklet.addModule(url)
        const crusher = new AudioWorkletNode(audioCtx, 'bitcrusher')
        source.connect(crusher)
        crusher.connect(lp)
      } catch {
        const shaper = makeQuantizer(audioCtx)
        source.connect(shaper)
        shaper.connect(lp)
      } finally {
        URL.revokeObjectURL(url)
      }
    } else {
      const shaper = makeQuantizer(audioCtx)
      source.connect(shaper)
      shaper.connect(lp)
    }
    if (audioCtx.state === 'suspended') await audioCtx.resume()
  } catch {
    // Keep clean playback if Web Audio is unavailable
  }
}

function makeQuantizer(ctx) {
  const shaper = ctx.createWaveShaper()
  const n = 2048, curve = new Float32Array(n), levels = Math.pow(2, 10.5) * .5
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1
    curve[i] = x * .42 + (Math.round(x * levels) / levels) * .58
  }
  shaper.curve = curve
  return shaper
}

sound.onclick = () => {
  film.muted = !film.muted
  sound.classList.toggle('audible', !film.muted)
  $('#sound span').textContent = film.muted ? 'Unmute' : 'Mute'
  if (!film.muted) ensureBitcrusher()
  if (film.paused) syncVideo()
}

document.addEventListener('visibilitychange', syncVideo)
window.addEventListener('pagehide', () => film.pause())

// Safari can settle the dynamic viewport or apply the stylesheet after
// startup without firing window.resize. Observe the actual stage.
function fitStage() {
  if (resize()) paint(t)
}
fitStage()
if ('ResizeObserver' in window) new ResizeObserver(fitStage).observe(stage)
window.addEventListener('resize', fitStage)
window.visualViewport?.addEventListener('resize', fitStage)
window.addEventListener('pageshow', event => {
  fitStage()
  if (event.persisted) syncVideo()
})

// Pointer tracking for the interactive hover-mesh background photo unveil.
function stagePoint(e) {
  const rect = stage.getBoundingClientRect()
  return [e.clientX - rect.left, e.clientY - rect.top]
}

window.addEventListener('pointermove', e => {
  const [x, y] = stagePoint(e)
  setPointer(x, y, true, e.pointerType === 'touch')
  scheduleLoop()
}, {passive: true})

window.addEventListener('pointerdown', e => {
  const [x, y] = stagePoint(e)
  if (e.pointerType === 'touch') setPointer(x, y, true, true)
  if (film.paused) syncVideo()
  scheduleLoop()
}, {passive: true})

window.addEventListener('pointerup', e => {
  if (e.pointerType === 'touch') {
    const [x, y] = stagePoint(e)
    setPointer(x, y, false, true)
    scheduleLoop()
  }
}, {passive: true})

window.addEventListener('pointercancel', () => {
  setPointer(0, 0, false, true)
  scheduleLoop()
}, {passive: true})

document.documentElement.addEventListener('pointerleave', () => {
  setPointer(0, 0, false, false)
  scheduleLoop()
}, {passive: true})

window.addEventListener('blur', () => {
  setPointer(0, 0, false, false)
})

film.muted = true
film.volume = .55
// Pick once so rotating the device never reloads the movie or restarts audio.
const preferredSource = matchMedia('(max-width: 760px), (pointer: coarse) and (max-height: 540px)').matches
  ? '/escape-mobile.mp4' : '/escape.mp4'
film.src = preferredSource
syncVideo()

loadCollection().then(photos => {
  if (!photos.length) return
  setAlbum(photos, t)
  paint(t)
  scheduleLoop()
})
