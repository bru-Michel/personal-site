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
sound.onclick = () => {
  film.muted = !film.muted
  sound.classList.toggle('audible', !film.muted)
  $('#sound span').textContent = film.muted ? 'Unmute' : 'Mute'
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
