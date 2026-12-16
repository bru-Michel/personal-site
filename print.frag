precision highp float;
uniform sampler2D film;
uniform sampler2D alphabet;
uniform sampler2D memory;
uniform sampler2D periods;
uniform vec2 size;
uniform vec2 glyph;
uniform vec4 stripInfo;
uniform vec4 layoutInfo; // film width, memory height, band spacing, display scale
uniform float seconds;
uniform float photo;
varying vec2 uv;

float hash(vec2 p) {
  vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
  p3+=dot(p3,p3.yzx+33.33);
  return fract((p3.x+p3.y)*p3.z);
}

// The last eight atlas rows hold the marks used in the darker sky.
float glyphAt(vec2 pos, float row, float atlasRows) {
  return texture2D(alphabet,vec2(fract(pos.x/64.),(row+fract(pos.y))/atlasRows)).a;
}
vec3 sampleFilm(vec2 centre, vec2 fit, float seed, float colId, out float vertical) {
  vec2 st=(centre/size-.5)*fit+.5;
  float outside=max(abs(st.y-.5)-.5,0.);
  vertical=1.-smoothstep(.01,max(.24,(fit.y-1.)*.51),outside);
  float shred=hash(vec2(colId,seed));
  st.x+=smoothstep(0.,.24,outside)*(.28*seed-.14);
  // Extend only the empty sky at the edges. Sampling farther in can
  // scatter fragments of the runners above and below the scene on phones.
  st.y=clamp(st.y,.002,.998)-sign(st.y-.5)*min(outside,.026)*shred;
  float margin=max(abs(st.x-.5)-.5,0.);
  st.x=clamp(st.x,.002,.998)-sign(st.x-.5)*.105*abs(sin(margin*9.5));
  return texture2D(film,st).rgb;
}
void main(){
  vec2 p=uv*size;
  vec2 fit=size/vec2(layoutInfo.x,layoutInfo.x*9./16.);

  // Fine 1x grid for the running animation so Nagara & Mizuho stay crisp and
  // pass cleanly on top of the double-height background lyric bands.
  float row=floor(p.y/glyph.y);
  float band=floor(row/layoutInfo.z);
  float bigLine=(band+1.)*layoutInfo.z-layoutInfo.w;
  float big=step(bigLine,row);
  float normalCount=stripInfo.x;
  float bigBands=stripInfo.y;
  float bigAtlasRows=stripInfo.z;
  float bigStripLen=stripInfo.w;
  float metaRows=normalCount+bigBands;
  float textAtlasRows=normalCount+bigAtlasRows;
  float atlasRows=textAtlasRows+8.;

  float normalIdx=mod(row,normalCount);
  float normalPeriod=max(floor(texture2D(periods,vec2(.5,(normalIdx+.5)/metaRows)).r*255.+.5),1.);
  vec2 charLoc=vec2(p.x/glyph.x+seconds*1.6,(p.y-row*glyph.y)/glyph.y);
  vec2 charCentre=p+(.5-fract(charLoc))*glyph;
  float charSeed=hash(vec2(row,91.));
  float vertChar;
  vec3 srcChar=sampleFilm(charCentre,fit,charSeed,floor(charLoc.x),vertChar);

  // Razor-sharp sky mask on the fine 1x grid: Nagara & Mizuho always stay in
  // the foreground above both the big display bands and dissolving memories.
  float blueChar=srcChar.b-max(srcChar.r,srcChar.g*.72);
  float sky=smoothstep(.11,.21,blueChar)*smoothstep(.22,.34,srcChar.b);
  float gold=smoothstep(.08,.33,srcChar.r-srcChar.b)*smoothstep(.23,.75,srcChar.r);
  float lumaChar=dot(srcChar,vec3(.25,.57,.18));
  float brightness=smoothstep(.025,.88,lumaChar);

  // Streaming display bands live strictly in the sky behind the runners.
  float bigBandIdx=normalCount+mod(band,bigBands);
  vec3 bigMeta=floor(texture2D(periods,vec2(.5,(bigBandIdx+.5)/metaRows)).rgb*255.+.5);
  float bigStart=bigMeta.x+bigMeta.y*256.;
  float bigTextLen=bigMeta.z;
  vec2 bigCell=glyph*layoutInfo.w;
  float bigPhase=bigStart+(bigTextLen-size.x/bigCell.x)*.5;
  vec2 bigLoc=vec2(p.x/bigCell.x+seconds*2.4+bigPhase,(p.y-bigLine*glyph.y)/bigCell.y);
  vec2 bigCentre=p+(.5-fract(bigLoc))*bigCell;
  float bigSeed=hash(vec2(bigLine,91.));
  float vertBig;
  vec3 srcBig=sampleFilm(bigCentre,fit,bigSeed,floor(bigLoc.x),vertBig);
  float blueBig=srcBig.b-max(srcBig.r,srcBig.g*.72);
  float skyBig=smoothstep(.11,.21,blueBig)*smoothstep(.22,.34,srcBig.b);

  float bigBg=big*sky;
  float useBigSample=bigBg*skyBig;
  vec3 src=mix(srcChar,srcBig,useBigSample);
  float luma=dot(src,vec3(.25,.57,.18));
  vec2 activeCentre=mix(charCentre,bigCentre,useBigSample);
  float vertical=mix(vertChar,vertBig,bigBg);

  // Background-only liquid emulsion / heat-haze warp + double-exposure contour echo
  // Let photos extend above and below the film on a tall screen without
  // stretching one row of the photo all the way to the top and bottom.
  vec2 baseUV=vec2(activeCentre.x/size.x,(activeCentre.y-size.y*.5)/layoutInfo.y+.5);
  float memoryFade=1.-smoothstep(.42,.55,abs(baseUV.y-.5));
  if(layoutInfo.y>=size.y)memoryFade=1.;
  float dissolve=.55+.45*(1.-photo);
  vec2 w1=vec2(
    sin(baseUV.y*8.5+seconds*1.15)+.5*cos(baseUV.x*5.2-seconds*.75),
    cos(baseUV.x*6.8-seconds*.95)+.5*sin(baseUV.y*4.6+seconds*.65)
  );
  vec2 w2=vec2(
    sin((baseUV.y+w1.x*.09)*17.-seconds*1.7),
    cos((baseUV.x+w1.y*.09)*13.+seconds*1.3)
  );
  vec2 warp=(w1*.024+w2*.013)*dissolve*photo;
  // Gentle horizontal ripple shimmer across the warped emulsion
  float ripple=sin(baseUV.y*42.-seconds*3.2+w1.y*2.4)*.007*photo;
  vec2 memUV=vec2(clamp(baseUV.x+warp.x+ripple,.002,.998),clamp(baseUV.y+warp.y,.002,.998));

  vec4 imprint=texture2D(memory,memUV);
  vec2 echoOff=vec2(cos(seconds*.9)*.022,sin(seconds*.7)*.016)*photo;
  vec4 echoSample=texture2D(memory,clamp(memUV+echoOff,.002,.998));

  float ink=imprint.a*photo*memoryFade;
  float tone=mix(imprint.r,echoSample.r,.26);
  float contour=max(imprint.g,echoSample.g*.75);
  // Subtle topographic iso-line rings drifting through the warped photo tones
  float iso=1.-smoothstep(.0,.14,abs(fract(tone*4.5-seconds*.18)-.5));

  // All glyphs sample strictly from steady coordinates; the liquid warp shapes
  // the memory image, tone, contours and halftone without yanking letters sideways.
  float light=mix(luma*.24+src.b*.75,tone,.84*ink*sky);
  float charPhrase=glyphAt(vec2(mod(charLoc.x,normalPeriod),charLoc.y),normalIdx,atlasRows);
  float bx=mod(bigLoc.x,bigStripLen);
  float bigPhrase=glyphAt(vec2(bx,bigLoc.y),normalCount+floor(bx/64.),atlasRows);
  float bgPhrase=mix(charPhrase,bigPhrase,bigBg);
  float bgMarks=glyphAt(charLoc,textAtlasRows+floor(min(.999,light+.28+contour*.22)*8.),atlasRows);
  float text=mix(charPhrase,mix(bgPhrase,bgMarks,step(light,.72)*(1.-big)),sky);

  vec3 base=vec3(.012,.012,.045);
  vec3 foreground=vec3(1.,.98,.895);
  vec3 accent=vec3(1.,.60,.10);
  vec3 low=vec3(.10,.23,1.);
  vec3 high=vec3(.26,.87,1.);
  float skyLevel=smoothstep(.0,.88,light);
  vec3 stream=mix(low,high,smoothstep(.53,.98,light));
  vec3 cloud=mix(base,stream,(.64+skyLevel*.36));
  vec3 body=mix(base,foreground,brightness);
  vec3 color=mix(body,cloud,sky);
  color=mix(color,accent,gold*(1.-sky));

  // Reverse-set type in bright cells of the running characters (untouched by memories)
  float solid=smoothstep(.57,.84,max(brightness,gold))*(1.-sky);
  text=mix(text,.98-.84*charPhrase,solid);
  text=mix(text,.25+.75*text,sky);
  text=mix(text,charPhrase,.16*(1.-sky));

  // Confine the distorted memory strictly to the background (`sky`)
  float exposure=sky;
  vec3 develop=mix(low,high,smoothstep(.15,.78,tone));
  develop=mix(base,develop,.16+.84*smoothstep(.0,.70,tone));
  develop=mix(develop,foreground,smoothstep(.60,.96,tone)*.82);
  // Soft phosphor glow along warped contours & topographic rings
  develop=mix(develop,accent,clamp(contour*.58+iso*.28,0.,.78));
  float halftone=mix(.14+.86*text,1.-.34*bgPhrase,smoothstep(.16,.94,tone));
  halftone=mix(halftone,max(halftone,bgMarks),contour*.45+iso*.25);
  color=mix(color,develop,ink*exposure*.95);
  text=mix(text,halftone,ink*exposure);
  text*=vertical;
  gl_FragColor=vec4(mix(base,color,text),1.);
}
