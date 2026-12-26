import { useEffect, useRef } from 'react';
import type { CoreState } from './logic';

// WebGL2 Dot Core: a sphere of dots. Pure visual stage — RMS and state are
// pushed in from Kotlin; this component never touches mic or speech APIs.
// Cyan / ice-blue in every state (OpenUltron-grade flagship look); error is a
// muted amber dispersion, never a pink/red ball.
const COLOURS: Record<CoreState,[number,number,number]> = {
  idle:[0.05,0.75,0.95], listening:[0.1,0.95,1], thinking:[0.15,0.65,1],
  acting:[0.05,0.9,0.85], speaking:[0.35,0.85,1], wake:[0.55,1,1], error:[0.95,0.62,0.25],
};
export default function DotCore({state,rmsRef,onTap,onDoubleTap}:{state:CoreState;rmsRef:React.MutableRefObject<number>;onTap:()=>void;onDoubleTap:()=>void}){
  const ref=useRef<HTMLCanvasElement>(null);
  const stateRef=useRef(state); stateRef.current=state;
  const lastTap=useRef(0);
  useEffect(()=>{
    const canvas=ref.current!; const gl=canvas.getContext('webgl2',{alpha:true,antialias:true});
    if(!gl){ // honest fallback: 2D dots
      const ctx=canvas.getContext('2d')!; let raf=0;
      const draw=(t:number)=>{ const w=canvas.width=canvas.clientWidth*2,h=canvas.height=canvas.clientHeight*2;
        ctx.clearRect(0,0,w,h); ctx.fillStyle='#22d3ee';
        for(let i=0;i<300;i++){const a=i*2.399,r=Math.sqrt(i/300)*Math.min(w,h)*0.36*(1+rmsRef.current*0.2);
          ctx.beginPath();ctx.arc(w/2+Math.cos(a+t/3000)*r,h/2+Math.sin(a*1.3)*r*0.9,2.4,0,7);ctx.fill();}
        raf=requestAnimationFrame(draw);};
      raf=requestAnimationFrame(draw); return ()=>cancelAnimationFrame(raf);
    }
    const vs=`#version 300 es
      layout(location=0) in vec3 p; uniform float t; uniform float rms; uniform float mode;
      out float v;
      void main(){ float breathe=1.0+0.03*sin(t*1.4)+rms*0.35;
        float spin=t*(mode==2.0?0.9:mode==1.0?0.45:0.18);
        float c=cos(spin),s=sin(spin);
        vec3 q=vec3(p.x*c-p.z*s,p.y,p.x*s+p.z*c)*breathe;
        float tilt=0.35; float c2=cos(tilt),s2=sin(tilt);
        q=vec3(q.x,q.y*c2-q.z*s2,q.y*s2+q.z*c2);
        v=0.35+0.65*((q.z+1.0)/2.0);
        gl_Position=vec4(q.xy*0.82,0.0,1.0);
        gl_PointSize=(1.4+2.4*v)*(1.0+rms*0.8); }`;
    const fs=`#version 300 es
      precision mediump float; in float v; uniform vec3 col; out vec4 o;
      void main(){ vec2 d=gl_PointCoord-0.5; float a=smoothstep(0.5,0.12,length(d));
        o=vec4(col*(0.55+0.75*v),a); }`;
    const sh=(type:number,src:string)=>{const s=gl.createShader(type)!;gl.shaderSource(s,src);gl.compileShader(s);return s;};
    const prog=gl.createProgram()!; gl.attachShader(prog,sh(gl.VERTEX_SHADER,vs)); gl.attachShader(prog,sh(gl.FRAGMENT_SHADER,fs));
    gl.linkProgram(prog); gl.useProgram(prog);
    const N=2600, pts=new Float32Array(N*3), ga=Math.PI*(3-Math.sqrt(5));
    for(let i=0;i<N;i++){const y=1-(i/(N-1))*2,r=Math.sqrt(Math.max(0,1-y*y)),th=ga*i;
      pts.set([Math.cos(th)*r,y,Math.sin(th)*r],i*3);}
    const buf=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buf);
    gl.bufferData(gl.ARRAY_BUFFER,pts,gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA,gl.ONE);
    const uT=gl.getUniformLocation(prog,'t'),uR=gl.getUniformLocation(prog,'rms'),
          uM=gl.getUniformLocation(prog,'mode'),uC=gl.getUniformLocation(prog,'col');
    const modes:Record<CoreState,number>={idle:0,listening:1,thinking:2,acting:2,speaking:1,wake:1,error:0};
    let raf=0; const t0=performance.now();
    const draw=()=>{ const dpr=Math.min(2,window.devicePixelRatio||1);
      const w=Math.round(canvas.clientWidth*dpr),h=Math.round(canvas.clientHeight*dpr);
      if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
      gl.viewport(0,0,w,h); gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT);
      const st=stateRef.current;
      gl.uniform1f(uT,(performance.now()-t0)/1000);
      gl.uniform1f(uR,Math.min(1,rmsRef.current));
      gl.uniform1f(uM,modes[st]); gl.uniform3fv(uC,COLOURS[st]);
      gl.drawArrays(gl.POINTS,0,N); raf=requestAnimationFrame(draw); };
    raf=requestAnimationFrame(draw);
    return ()=>cancelAnimationFrame(raf);
  },[rmsRef]);
  return <canvas ref={ref} className="dotcore" aria-label="Docktron core. Tap to talk, double-tap to stop."
    onClick={()=>{const now=Date.now(); if(now-lastTap.current<350){lastTap.current=0;onDoubleTap();} else {lastTap.current=now; setTimeout(()=>{if(lastTap.current===now)onTap();},360);}}} />;
}
