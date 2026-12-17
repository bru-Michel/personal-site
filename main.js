import {loadCollection} from './collection.js'
import {paint, setAlbum, resize, setPointer, isMeshActive, captureProof} from './art.js'
import {initSignature} from './signature.js'
import {createCover} from './cover.js'
import {initBlog} from './blog.js'

const $ = s => document.querySelector(s)
const main = $('main')
const stage = $('#stage')
const artCanvas = $('#art')
const film = $('video')
const videoError = $('#videoError')
const sound = $('#sound')
const aboutBtn = $('#about')
const blogBtn = $('#blogBtn')
const aboutPanel = $('#aboutPanel')
const closeAbout = $('#closeAbout')
const pullProofBtn = $('#pullProof')
const plate = $('#plate')
const proofCaption = $('#proofCaption')
const announceEl = $('#announce')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')

let t = 0, previous = 0, loopOffset = 0, lastVideoMove = 0, raf = 0, lastFrameNow = 0
let activePanel = '' // '' | 'about' | 'blog' (the post list) | 'post'
let covered = false // the blog's paper fully hides the animation, so skip painting it
let proofPending = false
let wheelSum = 0, wheelTimer = 0, scrollLockUntil = 0, blockUntilWheelIdle = false, wheelIdleTimer = 0

function announce(msg) {
  announceEl.textContent = ''
  requestAnimationFrame(() => { announceEl.textContent = msg })
}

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

  if (!covered) paint(t)

  if (playing || isMeshActive()) {
    raf = requestAnimationFrame(tick)
  }
}

function updatePlayback() {
  const playing = !film.paused && !document.hidden
  document.body.classList.toggle('playing', playing)
  if (playing || isMeshActive()) scheduleLoop()
}

function pauseVideo() {
  ++playRequest
  film.pause()
  fadeAudioTo(0, 0)
}

function syncVideo() {
  if (document.hidden) return pauseVideo()
  const canRetry = !pendingUnlock || navigator.userActivation?.hasBeenActive
  playVideo(!inBlog() && userWantsSound && canRetry)
}

film.onplay = film.onpause = () => {
  updatePlayback()
  updateSoundUI()
}
film.onvolumechange = () => {
  // WebKit can report a buffered volume change after the last fade frame.
  if (audioLevel === 0 && !film.muted) film.muted = true
  updateSoundUI()
}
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
  pauseVideo()
  videoError.hidden = false
  sound.hidden = true
}
$('#retry').onclick = () => {
  videoError.hidden = true
  sound.hidden = false
  previous = 0
  film.src = preferredSource
  syncVideo()
}

// Live Web Audio chiptune processor:
// 180 Hz warm highpass -> 2.4 kHz lead presence -> 5.0-bit retro wave-channel quantizer
// + 5.5x sample-and-hold (~8 kHz handheld chip clock) -> 5.2 kHz smooth console lowpass.
const NORMAL_VOL = .55
const LOW_VOL = .06
let audioCtx = null, output = null
let playRequest = 0
let userWantsSound = false, pendingUnlock = false, audioLevel = 0, audioFadeRaf = 0

function applyAudioLevel(level) {
  audioLevel = Math.min(1, Math.max(0, level))
  const silent = audioLevel <= .001 || pendingUnlock
  const gain = silent ? 0 : NORMAL_VOL * audioLevel
  if (output) output.gain.value = gain
  film.volume = silent ? 0 : (output ? 1 : gain)
  film.muted = silent
}

function fadeAudioTo(target, ms) {
  cancelAnimationFrame(audioFadeRaf)
  audioFadeRaf = 0
  const from = audioLevel
  if (ms <= 0 || Math.abs(target - from) < .002) {
    applyAudioLevel(target)
    return
  }
  applyAudioLevel(from)
  const start = performance.now()
  const step = now => {
    const k = Math.min(1, (now - start) / ms)
    const eased = target > from ? k * k * (3 - 2 * k) : 1 - (1 - k) * (1 - k)
    applyAudioLevel(from + (target - from) * eased)
    if (k < 1) audioFadeRaf = requestAnimationFrame(step)
    else audioFadeRaf = requestAnimationFrame(() => {
      // Let asynchronous media backends settle before confirming the endpoint.
      applyAudioLevel(target)
      audioFadeRaf = 0
    })
  }
  audioFadeRaf = requestAnimationFrame(step)
}

function updateSoundUI() {
  const audible = userWantsSound && !pendingUnlock && !inBlog() && !film.paused && !film.muted
    && (output ? output.gain.value > 0 && audioCtx.state === 'running' : film.volume > 0)
  if (sound.classList.contains('audible') === audible) return
  sound.classList.toggle('audible', audible)
  $('#sound span').textContent = audible ? 'Mute' : 'Unmute'
}

async function playVideo(audible, retry = true) {
  // A source change, navigation or pause supersedes any outstanding play promise.
  const request = ++playRequest
  if (!audible) {
    fadeAudioTo(0, 0)
    try {
      await film.play()
    } catch (err) {
      if (request !== playRequest || document.hidden) return
      if (err?.name === 'AbortError' && retry) {
        const resume = () => {
          if (request === playRequest && !document.hidden) playVideo(false, false)
        }
        if (film.readyState >= film.HAVE_CURRENT_DATA) resume()
        else film.addEventListener('loadeddata', resume, {once: true})
        return
      }
    }
    if (request !== playRequest) return
    updatePlayback()
    updateSoundUI()
    return
  }

  pendingUnlock = false
  // Connect Web Audio gain before unmuting while keeping muted playback running so
  // iOS Safari (where HTMLMediaElement.volume is read-only 1) never blasts at full volume.
  if (!output || audioCtx?.state !== 'running') {
    film.muted = true
    // Always call play() synchronously inside the gesture so Safari removes
    // its audio gesture restriction even when muted playback is already running.
    film.play().then(updatePlayback).catch(() => {})
    await ensureBitcrusher(navigator.userActivation?.isActive !== false ? 220 : 0)
    if (request !== playRequest || document.hidden || inBlog() || !userWantsSound) return
    if (!output) {
      film.volume = NORMAL_VOL * LOW_VOL
      if (film.volume > .5) {
        pendingUnlock = true
        fadeAudioTo(0, 0)
        if (film.paused) film.play().then(updatePlayback).catch(updatePlayback)
        updatePlayback()
        updateSoundUI()
        return
      }
    }
  }

  fadeAudioTo(LOW_VOL, 0)
  try {
    await film.play()
  } catch (err) {
    if (request !== playRequest || document.hidden) return
    if (err?.name === 'AbortError' && retry) {
      const resume = () => {
        if (request === playRequest && !document.hidden) playVideo(true, false)
      }
      if (film.readyState >= film.HAVE_CURRENT_DATA) resume()
      else film.addEventListener('loadeddata', resume, {once: true})
      return
    }
    if (!film.error) {
      pendingUnlock = err?.name === 'NotAllowedError'
      return playVideo(false)
    }
    updatePlayback()
    updateSoundUI()
    return
  }
  if (request !== playRequest || document.hidden || inBlog() || !userWantsSound) {
    fadeAudioTo(0, 0)
    updatePlayback()
    updateSoundUI()
    return
  }
  updatePlayback()
  updateSoundUI()
  fadeAudioTo(1, 2500)
}

function syncAudioForRoute() {
  const blogActive = inBlog()
  sound.inert = blogActive
  sound.setAttribute('aria-hidden', String(blogActive))
  if (blogActive) {
    ++playRequest
    fadeAudioTo(0, 0)
    if (film.paused && !document.hidden) playVideo(false)
  } else if (userWantsSound && !document.hidden) {
    playVideo(true)
  }
  updateSoundUI()
}

const workletCode = `
class ChiptuneCrusher extends AudioWorkletProcessor {
  constructor() { super(); this.ph = [0, 0]; this.held = [0, 0]; }
  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0];
    if (!inp || !inp.length) return true;
    const hold = 5.5, levels = Math.pow(2, 5.0) * 0.5;
    for (let c = 0; c < out.length; c++) {
      const src = inp[c] || inp[0], dst = out[c];
      let ph = this.ph[c] || 0, held = this.held[c] || 0;
      for (let i = 0; i < dst.length; i++) {
        ph += 1;
        let wet = held;
        if (ph >= hold) {
          ph -= hold;
          const prev = held;
          const x = Math.tanh(src[i] * 1.3);
          held = Math.round(x * levels) / levels;
          wet = prev * 0.3 + held * 0.7;
        }
        dst[i] = src[i] * 0.12 + wet * 0.9 * 0.88;
      }
      this.ph[c] = ph; this.held[c] = held;
    }
    return true;
  }
}
registerProcessor('chiptune', ChiptuneCrusher);
`

function connectAudioGraph() {
  if (output || !audioCtx || audioCtx.state !== 'running') return
  try {
    const hp = audioCtx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.value = 180

    const mid = audioCtx.createBiquadFilter()
    mid.type = 'peaking'
    mid.frequency.value = 2400
    mid.Q.value = 1.0
    mid.gain.value = 2.5

    const shaper = makeQuantizer(audioCtx)

    const lp = audioCtx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 5200
    lp.Q.value = .75

    const lim = audioCtx.createDynamicsCompressor()
    lim.threshold.value = -6
    lim.knee.value = 8
    lim.ratio.value = 10
    lim.attack.value = .004
    lim.release.value = .09

    const gain = audioCtx.createGain()
    const silent = film.muted || audioLevel <= .001 || pendingUnlock || inBlog() || !userWantsSound
    gain.gain.value = silent ? 0 : NORMAL_VOL * audioLevel

    audioCtx.createMediaElementSource(film).connect(hp)
    hp.connect(mid)
    mid.connect(shaper)
    shaper.connect(lp)
    lp.connect(lim)
    lim.connect(gain)
    gain.connect(audioCtx.destination)
    output = gain
    if (!silent) film.volume = 1
    updateSoundUI()

    if (audioCtx.audioWorklet) {
      const url = URL.createObjectURL(new Blob([workletCode], {type: 'application/javascript'}))
      audioCtx.audioWorklet.addModule(url).then(() => {
        const chip = new AudioWorkletNode(audioCtx, 'chiptune')
        mid.disconnect(shaper)
        shaper.disconnect(lp)
        mid.connect(chip)
        chip.connect(lp)
      }).catch(() => {}).finally(() => URL.revokeObjectURL(url))
    }
  } catch {
    // Unsupported Web Audio features leave the video on its native audio path.
  }
}

async function ensureBitcrusher(waitMs = 0) {
  const AC = window.AudioContext || window.webkitAudioContext
  if (!AC) return false
  try {
    if (!audioCtx) {
      audioCtx = new AC()
      audioCtx.onstatechange = () => {
        if (audioCtx.state === 'running' && !output) connectAudioGraph()
        updateSoundUI()
      }
    }
    if (audioCtx.state !== 'running') {
      const resumed = audioCtx.resume().catch(() => {})
      if (waitMs > 0) await Promise.race([resumed, new Promise(r => setTimeout(r, waitMs))])
    }
    if (audioCtx.state === 'running' && !output) connectAudioGraph()
    return Boolean(output && audioCtx.state === 'running')
  } catch {
    return false
  }
}

function makeQuantizer(ctx) {
  const shaper = ctx.createWaveShaper()
  const n = 2048, curve = new Float32Array(n), levels = Math.pow(2, 5.0) * .5
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1
    const driven = Math.tanh(x * 1.3)
    curve[i] = x * .12 + (Math.round(driven * levels) / levels) * .9 * .88
  }
  shaper.curve = curve
  return shaper
}

sound.onclick = () => {
  if (inBlog()) return
  if (sound.classList.contains('audible')) {
    userWantsSound = false
    ++playRequest
    fadeAudioTo(0, 160)
    updateSoundUI()
  } else {
    userWantsSound = true
    playVideo(true)
  }
}

// Work with media and Web Audio in the activation event itself. Touch starts
// can precede activation, so also listen for the end of a tap and its click.
function handleAudioGesture(e) {
  if (document.hidden || e.target.closest?.('#sound, #blogBtn')) return
  if (e.type === 'pointerdown' && e.pointerType !== 'mouse' && navigator.userActivation?.isActive === false) return
  if (e.type === 'pointerup' && e.pointerType === 'mouse') return
  if (inBlog() || !userWantsSound) {
    if (film.paused) playVideo(false)
    return
  }
  if (pendingUnlock || film.muted || film.paused) playVideo(true)
  else if (!output || audioCtx?.state !== 'running') ensureBitcrusher()
}

for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
  window.addEventListener(type, handleAudioGesture, {passive: true})
}

// --- The artist's proof (About section) ---
function pullLiveProof(fresh) {
  const crop = captureProof(320, 216)
  if (!crop) {
    proofPending = true
    plate.replaceChildren()
    proofCaption.textContent = 'A handful of letters from Runaway.'
    return
  }
  proofPending = false
  plate.replaceChildren(crop)
  proofCaption.textContent = fresh ? 'Take another print' : 'A handful of letters from Runaway.'
  if (fresh) {
    if (!reduced.matches && crop.animate) {
      crop.animate(
        [{filter: 'contrast(6)', opacity: .28}, {filter: 'contrast(1)', opacity: 1}],
        {duration: 280, easing: 'steps(4)'}
      )
    }
    announce('Fresh proof pulled')
  }
}

pullProofBtn.onclick = () => pullLiveProof(true)
artCanvas.addEventListener('artpaint', () => {
  if (proofPending && activePanel === 'about') pullLiveProof(false)
})

// --- The blog: paper covers the animation and the file tree grows into posts ---
const HOME_TITLE = document.title
const cover = createCover($('#cover'), {
  paper: getComputedStyle(document.documentElement).getPropertyValue('--paper').trim() || '#ffffff',
})
const blog = initBlog({list: $('#posts'), crumb: $('#crumb'), preview: $('#postPreview'), article: $('#post')})
const inBlog = (panel = activePanel) => panel === 'blog' || panel === 'post'
let currentSlug = null, listScroll = 0, leaveTimer = 0

function finishLeave() {
  if (!leaveTimer) return
  clearTimeout(leaveTimer)
  leaveTimer = 0
  document.body.classList.remove('blog-leaving')
  if (!inBlog()) blog.close()
}

// The paper starts on the runners (the middle of the screen) so they dissolve
// straight away; the edges are blank paper already.
const paperOrigin = () => ({x: innerWidth / 2, y: innerHeight / 2})

function focusIsLost() {
  const el = document.activeElement
  return !el || el === document.body || !el.isConnected || !!el.closest('[hidden]')
}

function setPanel(next, {restoreFocus = false, slug = null, instant = false, focusRow = false} = {}) {
  if (next === 'post' && !blog.find(slug)) next = 'blog'
  const prev = activePanel
  const wasBlog = inBlog(prev), nowBlog = inBlog(next)
  activePanel = next
  const showAbout = next === 'about'

  blogBtn.setAttribute('aria-expanded', String(next === 'blog'))
  aboutBtn.setAttribute('aria-expanded', String(showAbout))

  // Toggle aria-hidden + inert cleanly on About without hiding the navbar.
  aboutPanel.inert = !showAbout
  aboutPanel.setAttribute('aria-hidden', String(!showAbout))

  // Clear pointer state when opening panels so canvas doesn't stay stuck hovered
  if (next) setPointer(0, 0, false, false)
  if (!showAbout) proofPending = false
  wheelSum = 0
  scrollLockUntil = Math.max(scrollLockUntil, performance.now() + (showAbout || prev === 'about' ? 520 : 200))

  // Every page of the blog starts at its top, except the list you came back to.
  if (prev === 'blog' && next === 'post') listScroll = main.scrollTop
  if (!(prev === 'post' && next === 'blog')) main.scrollTop = 0

  finishLeave()
  const body = document.body.classList
  body.toggle('about-open', showAbout)
  if (showAbout || prev === 'about') signature.syncAbout()
  body.toggle('blog-open', nowBlog)
  body.toggle('blog-list', next === 'blog')
  body.toggle('blog-post', next === 'post')
  stage.inert = nowBlog
  if (nowBlog) stage.setAttribute('aria-hidden', 'true')
  else stage.removeAttribute('aria-hidden')

  let row = null, title = null
  if (next === 'blog') {
    row = blog.openList(prev === 'post' ? currentSlug : null)
    if (prev === 'post') main.scrollTop = listScroll
  } else if (next === 'post') {
    currentSlug = slug
    title = blog.openPost(slug)
  } else if (wasBlog) {
    if (instant || reduced.matches) {
      blog.close()
    } else {
      body.add('blog-leaving')
      leaveTimer = setTimeout(finishLeave, 250)
    }
  }

  if (nowBlog && !wasBlog) {
    if (instant) {
      cover.set(1)
      covered = true
    } else {
      if (cover.fast) covered = true
      cover.show(paperOrigin()).then(() => { covered = inBlog() && cover.value === 1 })
    }
  } else if (wasBlog && !nowBlog) {
    covered = false
    if (instant) {
      paint(t)
      scheduleLoop()
      cover.set(0)
    } else {
      scheduleLoop()
      cover.hide(paperOrigin())
    }
  }

  if (nowBlog !== wasBlog) {
    syncAudioForRoute()
  }

  document.title = next === 'post' ? `${blog.find(slug).title.toLowerCase()} — brunix michel`
    : next === 'blog' ? 'blog — brunix michel'
    : HOME_TITLE

  if (showAbout) {
    aboutPanel.scrollTop = 0
    pullLiveProof(false)
    closeAbout.focus()
  } else if (instant) {
    // Arriving from a link: leave focus at the start of the page.
  } else if (title) {
    title.focus({preventScroll: true})
  } else if (row && focusRow) {
    row.focus()
  } else if (!next && (restoreFocus || focusIsLost())) {
    (prev === 'about' ? aboutBtn : blogBtn).focus({preventScroll: true})
  }
}

// Routes live in the hash: #blog is the list, #blog/<slug> a post, and no
// hash is the runners (with or without About). Back and Forward walk them.
function routeNow() {
  return activePanel === 'post' ? `blog/${currentSlug}` : activePanel === 'blog' ? 'blog' : ''
}

function readRoute() {
  let hash = location.hash.slice(1)
  try { hash = decodeURIComponent(hash) } catch {}
  if (hash === 'blog') return 'blog'
  if (hash.startsWith('blog/')) return blog.find(hash.slice(5)) ? hash : 'blog'
  return ''
}

const urlFor = route => route ? `#${route}` : location.pathname + location.search

function applyRoute(route, opts = {}) {
  if (route === 'blog') setPanel('blog', opts)
  else if (route.startsWith('blog/')) setPanel('post', {...opts, slug: route.slice(5)})
  else if (inBlog()) setPanel('', opts)
}

let pendingRouteOpts = null
function go(route, opts = {}) {
  const from = routeNow()
  if (route === from) return
  if (history.state?.back === route) {
    // Heading back up the way you came reuses that history entry.
    pendingRouteOpts = opts
    history.back()
    return
  }
  history.pushState({route, back: from}, '', urlFor(route))
  applyRoute(route, opts)
}

function syncRoute() {
  const opts = pendingRouteOpts || {focusRow: true}
  pendingRouteOpts = null
  const route = readRoute()
  if (location.hash.slice(1) !== route && (route || location.hash)) {
    history.replaceState({route, back: history.state?.back ?? null}, '', urlFor(route))
  }
  if (route !== routeNow()) applyRoute(route, opts)
}
window.addEventListener('popstate', syncRoute)
window.addEventListener('hashchange', syncRoute)

// Post links are real #blog/... links (open in a new tab works); plain clicks stay in the page.
document.addEventListener('click', e => {
  const a = e.target.closest?.('a[href^="#blog"]')
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  e.preventDefault()
  const route = a.getAttribute('href').slice(1)
  if (route === routeNow()) main.scrollTo({top: 0, behavior: reduced.matches ? 'auto' : 'smooth'})
  else go(route)
})

aboutBtn.onclick = () => {
  if (inBlog()) {
    // A new step in history, so Back returns to the blog.
    history.pushState({route: '', back: routeNow()}, '', urlFor(''))
    setPanel('about')
  } else {
    setPanel(activePanel === 'about' ? '' : 'about')
  }
}
closeAbout.onclick = () => setPanel('', {restoreFocus: true})
blogBtn.onclick = () => go(activePanel === 'blog' ? '' : 'blog', {restoreFocus: true})
// The name always leads home from the blog.
$('.signature').addEventListener('click', () => { if (inBlog()) go('') })

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !activePanel) return
  e.preventDefault()
  if (activePanel === 'post') go('blog', {focusRow: true})
  else if (activePanel === 'blog') go('', {restoreFocus: true})
  else setPanel('', {restoreFocus: true})
})

// Scroll down to open About, scroll back up from About to the runners,
// and scroll down from the blog list (once at the bottom) back to the runners.
window.addEventListener('wheel', e => {
  if (activePanel === 'post' || e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
  const dy = e.deltaMode === 1 ? e.deltaY * 18 : e.deltaMode === 2 ? e.deltaY * window.innerHeight : e.deltaY
  const now = performance.now()
  if (blockUntilWheelIdle) {
    wheelSum = 0
    clearTimeout(wheelIdleTimer)
    wheelIdleTimer = setTimeout(() => { blockUntilWheelIdle = false }, 220)
    return
  }
  if (activePanel === 'about' && aboutPanel.scrollTop > 1) {
    wheelSum = 0
    if (dy < 0) scrollLockUntil = Math.max(scrollLockUntil, now + 260)
    return
  }
  if (activePanel === 'blog') {
    const atBottom = main.scrollTop + main.clientHeight >= main.scrollHeight - 2
    if (!atBottom) {
      wheelSum = 0
      if (dy > 0) scrollLockUntil = Math.max(scrollLockUntil, now + 260)
      return
    }
    if (dy <= 0) {
      wheelSum = 0
      return
    }
  }
  if (now < scrollLockUntil) {
    wheelSum = 0
    return
  }
  if (wheelSum * dy < 0) wheelSum = 0
  wheelSum += dy
  clearTimeout(wheelTimer)
  wheelTimer = setTimeout(() => { wheelSum = 0 }, 180)

  if (activePanel === 'blog' && wheelSum >= 45) {
    wheelSum = 0
    go('', {restoreFocus: true})
    blockUntilWheelIdle = true
    clearTimeout(wheelIdleTimer)
    wheelIdleTimer = setTimeout(() => { blockUntilWheelIdle = false }, 220)
    scrollLockUntil = now + 450
  } else if (!activePanel && wheelSum >= 45) {
    setPanel('about')
    scrollLockUntil = now + 650
  } else if (activePanel === 'about' && wheelSum <= -45) {
    setPanel('')
    scrollLockUntil = now + 650
  }
}, {passive: true})

let touchStartX = 0, touchStartY = 0, touchTrack = false, touchFromAboutTop = false, touchFromBlogBottom = false
window.addEventListener('touchstart', e => {
  if (activePanel === 'post' || e.touches.length !== 1 || e.target?.closest?.(activePanel === 'blog' ? '#videoError' : 'header, #videoError')) {
    touchTrack = false
    return
  }
  touchStartX = e.touches[0].clientX
  touchStartY = e.touches[0].clientY
  touchTrack = true
  touchFromAboutTop = activePanel === 'about' && aboutPanel.scrollTop <= 1
  touchFromBlogBottom = activePanel === 'blog' && main.scrollTop + main.clientHeight >= main.scrollHeight - 2
}, {passive: true})

window.addEventListener('touchmove', e => {
  if (!touchTrack || e.touches.length !== 1 || performance.now() < scrollLockUntil) return
  const dx = e.touches[0].clientX - touchStartX
  const dy = e.touches[0].clientY - touchStartY
  if (activePanel === 'about') {
    if (aboutPanel.scrollTop > 1) {
      touchFromAboutTop = false
      return
    }
    if (touchFromAboutTop && dy > 64 && Math.abs(dy) > Math.abs(dx) * 1.4) {
      touchTrack = false
      setPanel('')
      scrollLockUntil = performance.now() + 650
    }
  } else if (activePanel === 'blog') {
    if (main.scrollTop + main.clientHeight < main.scrollHeight - 2) {
      touchFromBlogBottom = false
      return
    }
    if (touchFromBlogBottom && dy < -68 && Math.abs(dy) > Math.abs(dx) * 1.5) {
      touchTrack = false
      go('', {restoreFocus: true})
      scrollLockUntil = performance.now() + 650
    }
  } else if (dy < -68 && Math.abs(dy) > Math.abs(dx) * 1.6) {
    touchTrack = false
    setPanel('about')
    scrollLockUntil = performance.now() + 650
  }
}, {passive: true})

window.addEventListener('touchend', () => { touchTrack = false }, {passive: true})
window.addEventListener('touchcancel', () => { touchTrack = false }, {passive: true})

document.addEventListener('visibilitychange', syncVideo)
window.addEventListener('pagehide', pauseVideo)

// Safari can settle the dynamic viewport or apply the stylesheet after
// startup without firing window.resize. Observe the actual stage.
function fitStage() {
  if (resize()) paint(t)
}
fitStage()
new ResizeObserver(fitStage).observe(stage)
window.addEventListener('resize', fitStage)
window.addEventListener('pageshow', event => {
  fitStage()
  if (event.persisted) syncVideo()
})

const signature = initSignature()

// Pointer tracking for the interactive hover-mesh background photo unveil.
function stagePoint(e) {
  const rect = artCanvas.getBoundingClientRect()
  const sx = rect.width ? stage.clientWidth / rect.width : 1
  const sy = rect.height ? stage.clientHeight / rect.height : 1
  return [(e.clientX - rect.left) * sx, (e.clientY - rect.top) * sy]
}

window.addEventListener('pointermove', e => {
  // Touch drags keep their original target even after crossing onto the proof.
  if (e.target !== artCanvas || (activePanel === 'about' && e.clientY >= aboutPanel.getBoundingClientRect().top)) {
    setPointer(0, 0, false, e.pointerType === 'touch')
    scheduleLoop()
    return
  }
  const [x, y] = stagePoint(e)
  setPointer(x, y, true, e.pointerType === 'touch')
  scheduleLoop()
}, {passive: true})

window.addEventListener('pointerdown', e => {
  if (e.pointerType === 'touch' && e.target === artCanvas) {
    const [x, y] = stagePoint(e)
    setPointer(x, y, true, true)
  }
  scheduleLoop()
}, {passive: true})

window.addEventListener('pointerup', e => {
  if (e.pointerType === 'touch') {
    setPointer(0, 0, false, true)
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

// Pick once so rotating the device never reloads the movie or restarts audio.
const preferredSource = film.getAttribute('src') || (
  matchMedia('(max-width: 760px), (pointer: coarse) and (max-height: 540px)').matches
    ? '/escape-mobile.mp4' : '/escape.mp4'
)

// Arriving on #blog or #blog/<slug> opens there with the paper already down and music off.
{
  const route = readRoute()
  const back = history.state?.route === route ? history.state.back ?? null : null
  history.replaceState({route, back}, '', urlFor(route))
  // Start silent before syncing; keep the already-started network request intact.
  applyAudioLevel(0)
  if (film.getAttribute('src') !== preferredSource) film.src = preferredSource
  if (route) applyRoute(route, {instant: true})
  else syncVideo()
  updatePlayback()
  document.documentElement.classList.remove('boot-blog')
}

// Defer the 12 hover-memory photos until the running video is playing (or first
// touch/pointer interaction) so they never compete with initial video startup on mobile.
let albumStarted = false
function startAlbum() {
  if (albumStarted) return
  albumStarted = true
  loadCollection().then(photos => {
    if (!photos.length) return
    setAlbum(photos, t)
    paint(t)
    scheduleLoop()
  })
}
if (film.readyState >= film.HAVE_CURRENT_DATA) startAlbum()
else {
  film.addEventListener('playing', startAlbum, {once: true})
  film.addEventListener('canplay', startAlbum, {once: true})
  window.addEventListener('pointerdown', startAlbum, {once: true, passive: true})
  setTimeout(startAlbum, 1500)
}
