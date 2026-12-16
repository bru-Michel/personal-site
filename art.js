import lyrics from './lyrics.txt?raw'
import fragment from './print.frag?raw'
import {drawMemory} from './memories.js'

let stage=document.querySelector('#art')
const stageBox=document.querySelector('#stage')
const video=document.querySelector('video')
const opening=new Image()
opening.onload=()=>{if(video.readyState<2)paint(0)}
opening.src='/opening.webp'
const plate=document.createElement('canvas')
const press=plate.getContext('2d')
let width,height,scale,album=[],start=0
let renderer,frameWidth,frameHeight,photoHeight,bandRows,displayScale,lastPaint=0
export function setAlbum(images,t=start) {
  album=images
  start=t
}
export function resize() {
  const w=stageBox.clientWidth,h=stageBox.clientHeight
  if(!w || !h)return false
  const ratio=Math.min(devicePixelRatio,2,1920/Math.max(w,h))
  if(width===w && height===h && scale===ratio)return false
  width=w
  height=h
  scale=ratio
  stage.width=Math.round(width*scale)
  stage.height=Math.round(height*scale)
  const portrait=height>width
  // The widest stride and the overhead reach both fit inside the central 70%.
  frameWidth=Math.min(height*16/9,width/(portrait ? .70 : .8))
  frameHeight=frameWidth*9/16
  photoHeight=portrait?Math.min(height,width*1.25):frameHeight
  plate.width=Math.min(960,width)
  plate.height=Math.round(plate.width*photoHeight/width)
  displayScale=portrait?3:2
  bandRows=portrait?Math.max(12,Math.ceil(height/grid()[1]/bigRows.length)):12
  return true
}

// Deduplicated lyrics split into two non-overlapping pools: sequential normal
// rows and a continuous stream of 8 distinct big-row lyrics so big lines keep
// changing as they glide instead of repeating a single phrase.
const rawLines=lyrics.trim().toUpperCase().split(/\r?\n/).map(s=>s.trim())
const normalGroups=[[3],[6],[7],[9],[10],[13],[14],[15],[16],[17],[21],[22],[23],[24]]
const bigGroups=[[0,2],[4,5],[8],[11],[12],[18],[19],[20]]
const separator='  /  '
const buildRows=groups=>groups.map(([a,b=a])=>{
  const text=rawLines.slice(a,b+1).join(' ')
  const phrase=text+separator
  return {text,phrase,period:phrase.length,textLen:text.length}
})
const normalRows=buildRows(normalGroups)
const bigRows=buildRows(bigGroups)
const bigOffsets=[]
let bigStrip=''
bigRows.forEach(r=>{
  bigOffsets.push(bigStrip.length)
  bigStrip+=r.phrase
})
const bigChunks=bigStrip.match(/.{1,64}/g)
const bigOrder=bigRows.map((_,band)=>(band*3)%bigRows.length)
const marks=[' .  ',' . :    ','. : ·   ','.: + .: ','+  x :+ ','x*i+x+*+','%#*xXX*%','########']
function makeAtlas(maxTex=4096){
  const textRows=normalRows.map(r=>r.phrase).concat(bigChunks)
  const totalRows=textRows.length+marks.length
  const cellH=Math.floor(Math.min(36,maxTex/totalRows,Math.floor(maxTex/64)*1.5))
  const cellW=Math.round(cellH*24/36)
  const c=document.createElement('canvas')
  c.width=64*cellW
  c.height=totalRows*cellH
  const ctx=c.getContext('2d')
  ctx.textAlign='center'
  const symbols=marks.map(m=>m.repeat(64/m.length))
  textRows.concat(symbols).forEach((line,row)=>{
    ctx.font=(row<textRows.length?`bold ${cellH}px monospace`:`bold ${Math.round(cellH*39/36)}px monospace`)
    Array.from(line).forEach((v,i)=>ctx.fillText(v,i*cellW+cellW/2,row*cellH+Math.round(cellH*31/36)))
  })
  return c
}

function makePeriodsData(){
  const count=normalRows.length+bigRows.length
  const data=new Uint8Array(count*4)
  normalRows.forEach((r,i)=>{
    data[i*4]=r.period
    data[i*4+1]=r.textLen
    data[i*4+3]=255
  })
  bigOrder.forEach((item,band)=>{
    const i=normalRows.length+band
    const offset=bigOffsets[item]
    data[i*4]=offset&255
    data[i*4+1]=offset>>8
    data[i*4+2]=bigRows[item].textLen
    data[i*4+3]=255
  })
  return data
}

function grid() {
  const pitch=Math.max(3.1,Math.min(10,Math.max(5.8,Math.min(width,height*16/9)/220),width/120))
  return [pitch,pitch*1.42]
}

function webgl(gl) {
  function compile(kind,code){
    const shader=gl.createShader(kind)
    gl.shaderSource(shader,code)
    gl.compileShader(shader)
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
    return shader
  }
  const program=gl.createProgram()
  gl.attachShader(program,compile(gl.VERTEX_SHADER,`
    attribute vec2 vertex;
    varying vec2 uv;
    void main(){
      uv=vec2(.5+vertex.x*.5,.5-vertex.y*.5);
      gl_Position=vec4(vertex,0.,1.);
    }`))
  gl.attachShader(program,compile(gl.FRAGMENT_SHADER,fragment))
  gl.linkProgram(program)
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  const buffer=gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer)
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW)
  const coord=gl.getAttribLocation(program,'vertex')
  gl.enableVertexAttribArray(coord)
  gl.vertexAttribPointer(coord,2,gl.FLOAT,false,0,0)
  const uniform=key=>gl.getUniformLocation(program,key)
  const loc=['size','glyph','seconds','photo','layoutInfo'].map(uniform)
  function upload(unit,source){
    gl.activeTexture(gl.TEXTURE0+unit)
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source)
  }
  for(const [unit,key] of ['film','alphabet','memory','periods'].entries()){
    gl.activeTexture(gl.TEXTURE0+unit)
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture())
    for(const wrap of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,wrap,gl.CLAMP_TO_EDGE)
    const filter=key==='periods'?gl.NEAREST:gl.LINEAR
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,filter)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,filter)
    gl.uniform1i(uniform(key),unit)
  }
  gl.uniform4f(uniform('stripInfo'),normalRows.length,bigRows.length,bigChunks.length,bigStrip.length)
  upload(1,makeAtlas(gl.getParameter(gl.MAX_TEXTURE_SIZE)||4096))
  upload(2,plate)
  gl.activeTexture(gl.TEXTURE3)
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,normalRows.length+bigRows.length,0,gl.RGBA,gl.UNSIGNED_BYTE,makePeriodsData())
  return (memory,t,source)=>{
    gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight)
    upload(0,source)
    if(memory)upload(2,plate)
    gl.uniform2f(loc[0],width,height)
    gl.uniform2f(loc[1],...grid())
    gl.uniform1f(loc[2],t)
    gl.uniform1f(loc[3],memory)
    gl.uniform4f(loc[4],frameWidth,photoHeight,bandRows,displayScale)
    gl.drawArrays(gl.TRIANGLES,0,3)
  }
}
// Software path for devices without WebGL. Reduce the frame to one value
// per letter before setting the type. The source never reaches the screen.
function fallback(ctx) {
  const sampler=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
  const [base,white,cord,sky,wave]=['#05051e','#fff9ec','#f9a134','#284cf1','#55ceff']
  return (memory,t,source)=>{
    const [w,h]=grid()
    const fw=frameWidth,fh=frameHeight
    const x=(width-fw)/2,y=(height-fh)/2
    const cols=Math.ceil(width/w),rows=Math.ceil(height/h)
    sampler.canvas.width=cols
    sampler.canvas.height=rows
    sampler.drawImage(source,x/w,y/h,fw/w,fh/h)
    const sw=source.videoWidth||source.naturalWidth
    const sh=source.videoHeight||source.naturalHeight
    if(x>0){
      const edge=sw*.1
      sampler.drawImage(source,0,0,edge,sh,0,y/h,x/w,fh/h)
      sampler.drawImage(source,sw-edge,0,edge,sh,(width-x)/w,y/h,x/w,fh/h)
    }else if(y>0){
      const edge=sh*.024
      sampler.drawImage(source,0,0,sw,edge,x/w,0,fw/w,y/h)
      sampler.drawImage(source,0,sh-edge,sw,edge,x/w,(height-y)/h,fw/w,y/h)
    }
    const frame=sampler.getImageData(0,0,cols,rows).data
    let exposure
    if(memory){
      sampler.clearRect(0,0,cols,rows)
      sampler.drawImage(plate,0,(height-photoHeight)/(2*h),cols,photoHeight/h)
      exposure=sampler.getImageData(0,0,cols,rows).data
    }
    ctx.setTransform(scale,0,0,scale,0,0)
    ctx.fillStyle=base
    ctx.fillRect(0,0,width,height)
    // Pass 1: Background sky and streaming display bands.
    for(let row=0;row<rows;){
      const band=Math.floor(row/bandRows)
      const big=row%bandRows===bandRows-displayScale
      const step=big?displayScale:1
      const outside=Math.max(0,Math.abs((row+step/2)*h-height/2)-fh/2)
      ctx.globalAlpha=Math.max(0,1-outside/Math.max(1,y))
      // Disperse stretched sky highlights without moving the letters or photos.
      const shift=Math.round(Math.min(outside/h,cols*.14)*Math.sin(row*12.9898))
      const cw=w*step,ch=h*step
      let phrase,travel
      if(big){
        const item=bigOrder[band%bigOrder.length]
        const phase=bigOffsets[item]+(bigRows[item].textLen-width/cw)*.5
        phrase=bigStrip
        travel=t*2.4+phase
      }else{
        phrase=normalRows[row%normalRows.length].phrase
        travel=t*1.6
      }
      const first=Math.floor(travel)
      const frac=travel-first
      const bandCols=Math.ceil(width/cw)+1
      ctx.font='bold '+ch+'px monospace'
      for(let col=0;col<=bandCols;col++){
        const drawX=(col-frac)*cw
        const sx=Math.max(0,Math.min(cols-1,Math.floor((drawX+cw*.5)/w)))
        const sy=Math.max(0,Math.min(rows-1,Math.floor((row*h+ch*.5)/h)))
        const p=(sy*cols+(sx+shift+cols)%cols)*4
        const r=frame[p],g=frame[p+1]
        let b=frame[p+2]
        const cyan=b-Math.max(r,g*.72)>28 && b>56
        if(!cyan)continue
        if(memory){
          const photoPixel=(sy*cols+sx)*4
          b+=(exposure[photoPixel]-b)*memory*.92*exposure[photoPixel+3]/255
        }
        if(Math.max(r,g,b)<36)continue
        const strip=!big && b<196?marks[Math.floor(b/32)]:phrase
        const idx=((col+first)%strip.length+strip.length)%strip.length
        ctx.fillStyle=b>190?wave:sky
        ctx.fillText(strip[idx],drawX,row*h+.86*ch)
      }
      row+=step
    }
    ctx.globalAlpha=1
    // Pass 2: Running animation on top at full 1x detail (occluding big bands).
    const travel=t*1.6
    const first=Math.floor(travel)
    const frac=travel-first
    const bandCols=Math.ceil(width/w)+1
    ctx.font='bold '+h+'px monospace'
    // The extended sky is background only. Its dark blue edge pixels can
    // otherwise be misread as white foreground text outside the movie.
    const firstRow=Math.max(0,Math.ceil(y/h))
    const endRow=Math.min(rows,Math.floor((y+fh)/h))
    for(let row=firstRow;row<endRow;row++){
      const phrase=normalRows[row%normalRows.length].phrase
      for(let col=0;col<=bandCols;col++){
        const drawX=(col-frac)*w
        if(x>0 && (drawX<x || drawX+w>x+fw))continue
        const sx=Math.max(0,Math.min(cols-1,Math.floor((drawX+w*.5)/w)))
        const p=(row*cols+sx)*4
        const r=frame[p],g=frame[p+1],b=frame[p+2]
        const cyan=b-Math.max(r,g*.72)>28 && b>56
        if(cyan)continue
        ctx.fillStyle=base
        ctx.fillRect(drawX,row*h,w+.3,h+.3)
        if(Math.max(r,g,b)<36)continue
        const idx=((col+first)%phrase.length+phrase.length)%phrase.length
        const invert=r>120
        ctx.fillStyle=r>b+38?cord:white
        if(invert){
          ctx.fillRect(drawX,row*h,w+.2,h+.2)
          ctx.fillStyle=base
        }
        ctx.fillText(phrase[idx],drawX,row*h+.86*h)
      }
    }
  }
}

export function paint(t) {
  lastPaint=t
  const source=video.readyState>=2?video:opening
  if(!width || !height || (source===opening && !opening.naturalWidth))return
  if(!renderer){
    const gl=stage.getContext('webgl',{alpha:false,antialias:false,depth:false})
    if(gl){
      try {
        renderer=webgl(gl)
      }catch(error){
        // Some mobile GPUs expose WebGL but cannot compile the fragment shader.
        // A canvas that already owns a GL context cannot switch to 2D.
        console.warn('Switching to Canvas 2D',error)
        const fresh=stage.cloneNode(false)
        stage.replaceWith(fresh)
        stage=fresh
      }
    }
    renderer??=fallback(stage.getContext('2d'))
  }
  let visible=0
  if(album.length && t>=start-2){
    const clock=t-start+2
    const phase=clock%7
    // A 1.35s rise, 1.8s hold and 1.35s fall leave the last 2.5s clear.
    const fade=Math.max(0,Math.min(1,phase/1.35,(4.5-phase)/1.35))
    const id=Math.floor(clock/7)%album.length
    if(fade>0){
      press.clearRect(0,0,plate.width,plate.height)
      drawMemory(press,album[id],plate.width,plate.height,t,fade,id*13+40)
      visible=fade
    }
  }
  renderer(visible,t,source)
}
stage.addEventListener('webglcontextlost',e=>e.preventDefault())
stage.addEventListener('webglcontextrestored',()=>{renderer=null;paint(lastPaint)})
