import {downsample,selections} from './photos.js'
import {loadCollection} from './collection.js'
import {paint,setAlbum,resize} from './art.js'

const $=s=>document.querySelector(s)
const film=$('video')
const playback=$('#playback')
const sound=$('#sound')
const motion=matchMedia('(prefers-reduced-motion: reduce)')
let wantsPlay=!motion.matches
let t=0,previous=0,raf=0

// Clock the type and photos from the decoded movie. Pausing or buffering
// freezes all layers together, while looping the movie advances the album.
function tick(){
  if(film.paused || document.hidden)return
  const now=film.currentTime
  // Ignore small backward clock corrections when audio starts or resumes.
  const duration=film.duration
  const wrapped=Number.isFinite(duration) && previous-now>duration/2
  if(wrapped || Math.floor(now*30)>Math.floor(previous*30)){
    t+=wrapped ? duration-previous+now : now-previous
    previous=now
    paint(t)
  }
  raf=requestAnimationFrame(tick)
}
function updatePlayback(){
  const playing=!film.paused && !document.hidden
  document.body.classList.toggle('playing',playing)
  $('#playback span').textContent=playing?'Pause':'Play'
  cancelAnimationFrame(raf)
  if(playing)tick()
}
function syncVideo(){
  if(!wantsPlay || document.hidden){
    film.pause()
    return
  }
  film.play().catch(()=>{
    // Low Power Mode and autoplay restrictions need a direct tap.
    if(film.paused)updatePlayback()
  })
}
film.onplay=film.onpause=updatePlayback
film.onloadeddata=()=>paint(t)
film.onerror=()=>{
  if(film.src.endsWith('/escape-mobile.mp4')){
    film.src='/escape.mp4'
    previous=0
    syncVideo()
    return
  }
  film.pause()
  $('#videoError').hidden=false
  $('.controls').hidden=sound.hidden=true
}
$('#retry').onclick=()=>{
  $('#videoError').hidden=true
  $('.controls').hidden=sound.hidden=false
  previous=0
  film.src=preferredSource
  syncVideo()
  playback.focus({preventScroll:true})
}
playback.onclick=()=>{
  wantsPlay=film.paused
  syncVideo()
}
sound.onclick=()=>{
  film.muted=!film.muted
  sound.classList.toggle('audible',!film.muted)
  $('#sound span').textContent=film.muted?'Unmute':'Mute'
  if(wantsPlay && film.paused)syncVideo()
}
motion.addEventListener('change',()=>{
  if(!motion.matches)return
  wantsPlay=false
  syncVideo()
})
document.addEventListener('visibilitychange',syncVideo)
window.addEventListener('pagehide',()=>film.pause())
// Safari can settle the dynamic viewport or apply the stylesheet after
// startup without firing window.resize. Observe the actual stage, even paused.
function fitStage(){
  if(resize())paint(t)
}
fitStage()
if('ResizeObserver' in window)new ResizeObserver(fitStage).observe($('#stage'))
window.addEventListener('resize',fitStage)
window.visualViewport?.addEventListener('resize',fitStage)
window.addEventListener('pageshow',event=>{
  fitStage()
  if(event.persisted)syncVideo()
})
film.muted=true
film.volume=.55
// Pick once so rotating the device never reloads the movie or restarts audio.
const preferredSource=matchMedia('(max-width: 760px), (pointer: coarse) and (max-height: 540px)').matches
  ? '/escape-mobile.mp4' : '/escape.mp4'
if(!wantsPlay)film.preload='none'
film.src=preferredSource
syncVideo()

// Downsample at import. Local previews stay in memory, with no upload endpoint.
let loadId=0
let currentPhotos=[]
let builtIn=[]
let includeBuiltIns=true
loadCollection().then(photos=>{
  builtIn=photos
  if(!includeBuiltIns || !photos.length)return
  // A picker import can finish before the built-in photos on slow connections.
  if(currentPhotos.length){
    setAlbum(currentPhotos.concat(builtIn))
    return
  }
  // The album fades in two seconds before its start time. Leave two strides clear.
  setAlbum(photos,t+2+2*40/30)
})

let feedbackTimer
function feedback(message) {
  const output=$('#feedback')
  output.textContent=message
  clearTimeout(feedbackTimer)
  feedbackTimer=setTimeout(()=>{output.textContent=''},2600)
}

async function loadPhotos(files,append=false) {
  const job=++loadId
  const images=[]
  const limit=24
  feedback('Developing…')
  for await(const file of selections(files)){
    if(job!==loadId)return
    try {
      images.push(await downsample(file))
    } catch { continue }
    if(job!==loadId)return
    feedback('Developing… '+images.length)
    // Keep mobile memory bounded even for a large camera archive.
    if(images.length===limit)break
  }
  if(job!==loadId)return
  if(!images.length){
    feedback('No usable shots found. Try individual JPG, PNG, WebP or AVIF photos.')
    return
  }
  currentPhotos=(append?[...images,...currentPhotos]:images).slice(0,limit)
  includeBuiltIns=append
  setAlbum(append?currentPhotos.concat(builtIn):currentPhotos,t)
  feedback(currentPhotos.length+(currentPhotos.length===1?' photo loaded':' photos loaded'))
  paint(t)
}

$('#add').onclick=()=>$('#photos').click()
$('#photos').onchange=event=>{
  const files=Array.from(event.target.files)
  event.target.value=''
  if(files.length)loadPhotos(files,true)
}

window.addEventListener('paste',e=>{
  const files=Array.from(e.clipboardData?.files??[]).filter(file=>file.type.startsWith('image/'))
  if(files.length){
    e.preventDefault()
    loadPhotos(files,true)
  }else{
    feedback('Choose Copy image on the photo, then paste it here.')
  }
})
window.ondragover=e=>e.preventDefault()
window.ondrop=e=>{
  e.preventDefault()
  if(e.dataTransfer.files.length)loadPhotos([...e.dataTransfer.files])
}
