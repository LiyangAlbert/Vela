// Recompute the light field only on size changes. The composited canvas moves with the pointer.
export function paintSail(canvas) {
 if(!canvas)return
 const r=canvas.getBoundingClientRect()
 const w=canvas.width=Math.ceil(Math.min(2400,r.width*2)),h=canvas.height=Math.ceil(r.height*2)
 const dark=document.documentElement.dataset.theme==='dark'
 let c=canvas.getContext('2d')
 c.scale(w/1050,h/239)
 function ribbon(a,b,stops,front,back,n=180){
   for(let i=n;i>=0;i--){
    let t=i/n,s=1-t,k=a.map((v,j)=>s*v+t*b[j]),g=c.createLinearGradient(340,0,1080,0)
    for(let j=0;j<stops.length;j++){
     let u=front[j],v=back[j]
     let rgb=u.map((l,m)=>Math.round(l*s+v[m]*t))
     if(dark){
       const [r,b,a]=rgb
       rgb=[Math.round(r*.36+8),Math.round(b*.51+7),Math.round(a*.68+25)]
       if(r<120){rgb[1]+=16;rgb[2]+=35}
     }
     g.addColorStop(stops[j],'rgba('+rgb.join(',')+','+(j===0?0:j===1?.48:.96)+')')
    }
    c.beginPath(); c.moveTo(285,k[0]); c.bezierCurveTo(510,k[1],535+62*t,k[2],715+32*t,k[3]);c.bezierCurveTo(875+18*t,k[4],890+115*t,k[5],1120,k[6]);c.lineWidth=2.25;c.strokeStyle=g;c.stroke()

   }
 }
 let back=[255,255,255], blue=[144,184,252], violet=[172,164,244]
 let loc=[0,.23,.47,.66,.84,1]
 ribbon([168,207,84,45,11,32,154],[235,281,112,130,144,217,202],loc,[back,back,[240,248,255],[255,255,255],[201,222,254],blue],[back,[188,226,254],[171,207,253],blue,[120,158,249],[230,233,255]])
 ribbon([223,296,175,119,69,-70,-12],[290,322,243,270,294,36,33],loc,[back,[235,249,255],[173,208,254],[92,144,242],[136,165,244],[192,203,253]],[back,[162,201,252],[86,153,244],[43,98,216],[82,122,222],[228,237,255]])
 ribbon([241,198,62,93,123,260,126],[330,197,244,289,324,233,168],loc,[back,[249,250,255],[228,248,255],[198,228,255],[134,185,247],[180,201,254]],[back,[191,219,255],[143,188,253],[83,134,233],[50,103,208],violet])
 ribbon([285,277,279,176,88,65,82],[352,388,349,306,269,278,174],loc,[back,back,[246,246,255],[248,234,244],[255,239,219],[255,248,232]],[back,back,[193,204,255],[174,183,255],[153,166,245],[251,208,193]])
 ribbon([275,300,143,211,271,176,124],[283,310,245,311,373,197,197],loc,[back,[230,243,255],[169,204,252],[193,210,255],[236,232,254],[255,255,255]],[back,back,[221,232,255],blue,[148,182,250],[225,225,250]])
 let g=c.createLinearGradient(305,0,560,0);g.addColorStop(0,'#0000');g.addColorStop(1,'#000')
 c.globalCompositeOperation='destination-in';c.fillStyle=g;c.fillRect(0,0,1050,239)
 canvas.style.transition='transform .8s cubic-bezier(.22,.7,.3,1)'
 let par=canvas.parentNode
 if(!matchMedia('(prefers-reduced-motion:reduce)').matches){
  par.onpointermove=e=>{const p=par.getBoundingClientRect();canvas.style.transform='scale(1.04) translate('+((e.clientX-p.left)/p.width-.5)*1.8+'%,'+((e.clientY-p.top)/p.height-.5)*3+'%)'}
  par.onpointerleave=()=>{canvas.style.transform='none'}
 }
}
