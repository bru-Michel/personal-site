// ZIP exports often mix camera rolls, screenshots, downloads and JSON sidecars.
// Prefer camera tags. Only trust a few common camera names if EXIF is missing.
async function* cameraRoll(file) {
  const [{ZipReader, BlobReader, BlobWriter}, {parse}] = await Promise.all([
    import('@zip.js/zip.js'), import('exifr/dist/lite.esm.mjs')
  ])
  const archive=new ZipReader(new BlobReader(file))
  try {
    for await (const entry of archive.getEntriesGenerator()) {
      const name=entry.filename.split('/').pop()
      if(entry.directory || entry.encrypted || entry.uncompressedSize>64*1024*1024)continue
      if(!/\.(jpe?g|webp|avif)$/i.test(name) || /screen[ _-]?(shot|record)|meme|^\./i.test(name))continue
      try {
        const blob=await entry.getData(new BlobWriter())
        const tags=await parse(blob,['Make','Model','ExposureTime','FNumber']).catch(()=>null)
        if(tags?.Model || tags?.ExposureTime || tags?.FNumber || /^(IMG_\d{4}|DSC_?\d+|PXL_\d{8}|\d{8}_\d{6})[.\d_]/i.test(name))yield blob
      }catch{ /* A malformed entry need not stop the rest of the roll. */ }
    }
  } finally {
    await archive.close()
  }
}
export async function* selections(files) {
  for(const file of files) {
    if(/\.zip$/i.test(file.name)){
      try {yield* cameraRoll(file)}catch{ /* Ignore unreadable archives. */ }
    }else if(/^image\/(jpe?g|png|webp|avif|heic|heif)$/i.test(file.type) || /\.(jpe?g|png|webp|avif|heic|heif)$/i.test(file.name))yield file
  }
}

export async function downsample(file) {
  const image=new Image()
  image.src=URL.createObjectURL(file)
  try {
    await image.decode()
    const sc=Math.min(1,960/Math.max(image.width,image.height))
    const frame=document.createElement('canvas')
    frame.width=Math.max(1,Math.round(image.width*sc))
    frame.height=Math.max(1,Math.round(image.height*sc))
    frame.getContext('2d').drawImage(image,0,0,frame.width,frame.height)
    return frame
  }finally{URL.revokeObjectURL(image.src)}
}
