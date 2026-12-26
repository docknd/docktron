import { useCallback, useEffect, useRef, useState } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import DotCore from './DotCore';
import { BANK_REFUSAL, fmtClock, isBanking, layoutFor, parseTimer, ramTier, splitSentences, teachParse, type CoreState, speculative, CUES, makePersona, personaAllowed, dockTier, autonomyAllows, type Autonomy, type Persona, type DockStep } from './logic';
import { parseCommand, runCommand } from '../lib/commands';
import { NOTES } from '../lib/releaseNotes';
import { download as dlUpdate, findUpdate, install as installUpdate, phoneApp } from '../lib/update';

export const VERSION = '1.1.1';
type Msg = { role: 'user'|'docktron'; text: string };
type Tel = Record<string, unknown>;
const native = () => typeof window !== 'undefined' && !!(window as unknown as {__TAURI_INTERNALS__?:unknown}).__TAURI_INTERNALS__;
async function inv<T>(cmd:string,args?:Record<string,unknown>):Promise<T>{ return invoke<T>(cmd,args); }
const store = {
  get(k:string,d=''){ try{return localStorage.getItem('docktron.'+k)??d;}catch{return d;} },
  set(k:string,v:string){ try{localStorage.setItem('docktron.'+k,v);}catch{/*ignore*/} },
};

export default function Hud(){
  const [state,setState]=useState<CoreState>('idle');
  const [caption,setCaption]=useState('Tap the core and talk.');
  const [partial,setPartial]=useState('');
  const [msgs,setMsgs]=useState<Msg[]>([]);
  const [sheet,setSheet]=useState<'none'|'transcript'|'settings'|'telemetry'|'onboard'>(
    ()=>store.get('onboarded')?'none':'onboard');
  const [composer,setComposer]=useState('');
  const [layout,setLayout]=useState(()=>layoutFor(innerWidth,innerHeight));
  const [browserUrl,setBrowserUrl]=useState('');
  const [browserOn,setBrowserOn]=useState(false);
  const [approval,setApproval]=useState<{text:string;run:()=>void}|null>(null);
  const [timerEnd,setTimerEnd]=useState(0);
  const [now,setNow]=useState(Date.now());
  const [thumb,setThumb]=useState('');
  const [tel,setTel]=useState<Tel>({});
  const [settingsMsg,setSettingsMsg]=useState('');
  const [keys,setKeys]=useState({google:'',nvidia:'',openrouter:''});
  const [wakeOn,setWakeOn]=useState(store.get('wake')==='1');
  const [aec,setAec]=useState(store.get('aec')==='1');
  const [dl,setDl]=useState('');
  const [spec,setSpec]=useState('');
  const [ripple,setRipple]=useState(0);
  const [pilotMode,setPilotMode]=useState(store.get('pilotMode','act'));
  const [pilotSpeed,setPilotSpeed]=useState(store.get('pilotSpeed','normal'));
  const [micBlocked,setMicBlocked]=useState(false);
  const [personaSite,setPersonaSite]=useState('');
  const [personaAlias,setPersonaAlias]=useState('');
  const [personaKey,setPersonaKey]=useState('');
  const [persona,setPersona]=useState<Persona|null>(null);
  const [showPw,setShowPw]=useState(false);
  const [dockSteps,setDockSteps]=useState<DockStep[]>([]);
  const [dockPaused,setDockPaused]=useState(false);
  const [autonomy,setAutonomy]=useState<Autonomy>((store.get('autonomy','trusted-persona') as Autonomy));
  const dockLog=(label:string)=>setDockSteps(s=>[...s.slice(-7),
    {id:Date.now()+s.length,label,tier:dockTier(label),status:dockTier(label)==='never'?'blocked':'running'}]);
  const rmsRef=useRef(0);
  const busyRef=useRef(false);
  const stopRef=useRef(false);
  const versionTaps=useRef(0);
  const browserPaneRef=useRef<HTMLDivElement>(null);
  const name=store.get('name','Ahmad');

  useEffect(()=>{ const f=()=>setLayout(layoutFor(innerWidth,innerHeight));
    addEventListener('resize',f); return ()=>removeEventListener('resize',f); },[]);
  useEffect(()=>{ const id=setInterval(()=>setNow(Date.now()),500); return ()=>clearInterval(id); },[]);
  useEffect(()=>{ const recheck=()=>{ if(document.visibilityState!=='visible'||!native())return;
      void inv<{result:string}>('plugin:docktronvoice|permissionState').then(r=>{
        if(r.result==='GRANTED'){ setMicBlocked(false);
          setCaption(c=>c.includes('Microphone')?'Microphone allowed — tap the core and talk.':c);
          setState(s=>s==='error'?'idle':s); } }).catch(()=>undefined); };
    document.addEventListener('visibilitychange',recheck); addEventListener('focus',recheck);
    return ()=>{document.removeEventListener('visibilitychange',recheck);removeEventListener('focus',recheck);}; },[]);
  useEffect(()=>{ if(!native()) return;
    const id=setInterval(()=>{ void inv<{action:string;text?:string}>('plugin:docktronextra|wakePending')
      .then(r=>{ if(r.action==='wake'||r.action==='assist'){ setState('wake');
        setCaption('Hey — I heard you.');
        if(native()) void inv('plugin:docktronvoice|feedback').catch(()=>undefined);
        if(r.text) void handle(r.text); else void listen(); } })
      .catch(()=>undefined); },1500);
    return ()=>clearInterval(id); });
  useEffect(()=>{ if(timerEnd&&now>=timerEnd){ setTimerEnd(0); say('Timer done.'); } },[now,timerEnd]);

  const say=useCallback(async(text:string)=>{
    setCaption(text);
    if(!native()) return;
    setState('speaking');
    for(const s of splitSentences(text)){
      if(stopRef.current) break;
      try{ await inv('plugin:docktronvoice|speak',{text:s,lang:'en-GB',male:true,rate:1,voiceName:''}); }catch{ break; }
    }
    if(!stopRef.current) setState('idle');
  },[]);

  const stopAll=useCallback(async()=>{
    stopRef.current=true; busyRef.current=false; rmsRef.current=0;
    setState('idle'); setCaption('Stopped.');
    if(native()){
      try{await inv('plugin:docktronvoice|stop');}catch{/*ignore*/}
      try{await inv('plugin:docktronbrain|aistop');}catch{/*ignore*/}
      try{await inv('plugin:docktronpilot|halt');}catch{/*ignore*/}
      try{await inv('plugin:docktronbrowser|stop');}catch{/*ignore*/}
    }
  },[]);

  // ---- brain: on-device Gemma first if present, else BYOK free key, else honest setup
  const askBrain=useCallback(async(text:string,image=''):Promise<string>=>{
    const system=`You are Docktron, ${name}'s voice assistant on their phone. Answer briefly, in plain UK English, suitable to be spoken aloud. Never claim you did something you did not. Banking, payment and password tasks: refuse.`;
    if(native()){
      try{
        const st=await inv<{state:string}>('plugin:docktronbrain|gemmastatus');
        if(st.state==='ready'){
          const ch=new Channel<{text?:string;end?:boolean}>(); let out='';
          ch.onmessage=(m)=>{ if(m.text) out+=m.text; };
          await inv('plugin:docktronbrain|gemma',{system,turns:msgs.slice(-6).map(m=>({role:m.role==='user'?'user':'assistant',text:m.text})),ask:text,image,onData:ch});
          if(out.trim()) return out.trim();
        }
      }catch{/* fall through to key */}
      const routes=[
        {id:'google',url:'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',model:'gemini-3.5-flash-lite'},
        {id:'nvidia',url:'https://integrate.api.nvidia.com/v1/chat/completions',model:'nvidia/nemotron-3.5-lightning-30b-a3b'},
        {id:'openrouter',url:'https://openrouter.ai/api/v1/chat/completions',model:'nvidia/nemotron-3.5-lightning:free'},
      ] as const;
      for(const r of routes){
        let key='';
        try{ const v=await inv<{value?:string}>('plugin:docktronextra|vaultGet',{key:'byok:'+r.id}); key=v.value||''; }catch{/*ignore*/}
        if(!key) continue;
        try{
          const ch=new Channel<{text?:string;end?:boolean}>(); let out='';
          ch.onmessage=(m)=>{ const line=m.text||'';
            for(const part of line.split('\n')){ const p=part.replace(/^data:\s*/,''); if(!p||p==='[DONE]')continue;
              try{ const j=JSON.parse(p); out+=j.choices?.[0]?.delta?.content||j.choices?.[0]?.message?.content||''; }catch{/*ignore*/} } };
          await inv('plugin:docktronbrain|cloud',{url:r.url,key,body:JSON.stringify({model:r.model,stream:true,messages:[{role:'system',content:system},{role:'user',content:text}]}),onData:ch});
          if(out.trim()) return out.trim();
        }catch{/* next route */}
      }
    }
    return 'I can do instant commands offline — timers, alarms, torch, volume, battery, open apps. For questions, download the on-device brain or add a free key in Settings (gear, top right).';
  },[msgs,name]);

  const handle=useCallback(async(raw:string,image='')=>{
    const text=raw.trim(); if(!text&&!image) return;
    stopRef.current=false;
    setMsgs(m=>[...m.slice(-40),{role:'user',text:text||'(photo)'}]);
    const reply=async(t:string,speak=true)=>{ setMsgs(m=>[...m,{role:'docktron',text:t}]); if(speak) await say(t); else setCaption(t); };
    if(isBanking(text)){ setState('error'); await reply(BANK_REFUSAL); return; }
    const taught=teachParse(text);
    if(taught){ store.set('teach:'+taught.phrase,taught.meaning); await reply(`Got it — when you say “${taught.phrase}”, I'll do: ${taught.meaning}.`); return; }
    const learned=store.get('teach:'+text.toLowerCase().replace(/[.!]$/,''));
    const effective=learned||text;
    const secs=parseTimer(effective);
    if(secs){ setTimerEnd(Date.now()+secs*1000);
      if(native()){ try{await inv('plugin:docktroncommand|run',{action:'timer',number:secs});}catch{/*pill still ticks*/} }
      await reply(`Timer started: ${fmtClock(secs)}.`); return; }
    if(/^(stop|halt|panic)$/i.test(text)){ await stopAll(); return; }
    if(/\b(brightness)\b/i.test(effective)){
      const m=effective.match(/(\d{1,3})\s*(%|percent)?/);
      if(m&&native()){ try{ const r=await inv<{said?:string}>('plugin:docktroncommand|offline',{action:'brightness',number:+m[1]});
        await reply(r.said||'Brightness set.'); return; }catch{/*brain*/} } }
    const cmd=parseCommand(effective);
    if(cmd&&native()){
      setState('acting');
      const said=await runCommand(cmd);
      if(said){ await reply(said); return; }
    }
    const search=effective.match(/^(?:search(?: the web)? for|look up|google)\s+(.+)/i);
    if(search){ const q=search[1];
      setBrowserOn(true); dockLog('Search: '+q); setBrowserUrl('https://duckduckgo.com/?q='+encodeURIComponent(q));
      setState('acting'); await reply(`Searching for ${q} — watch the page, tap Take over any time.`,false);
      if(native()){ try{await inv('plugin:docktronbrowser|open',{url:'https://duckduckgo.com/?q='+encodeURIComponent(q),manual:false});}catch(e){ setCaption('Browser: '+String(e)); } }
      setState('idle'); return; }
    const site=effective.match(/^(?:open|go to)\s+((?:https?:\/\/)?[\w-]+\.[a-z]{2,}(?:\/\S*)?)$/i);
    if(site){ const url=site[1].startsWith('http')?site[1]:'https://'+site[1];
      if(isBanking(url)){ await reply(BANK_REFUSAL); return; }
      setBrowserOn(true); setBrowserUrl(url); setState('acting');
      if(native()){ try{await inv('plugin:docktronbrowser|open',{url,manual:true});}catch(e){ setCaption('Browser: '+String(e)); } }
      await reply('Opening '+url,false); setState('idle'); return; }
    if(/\b(send|post|delete|buy|pay|whatsapp|text|message)\b/i.test(effective)&&!approval&&!autonomyAllows(autonomy,effective,!!persona)){
      dockLog('Approval needed: '+effective); setApproval({text:effective,run:()=>{ setApproval(null);
        void (async()=>{ // VoiceID/PIN gate for sensitive actions only; casual chat stays open
          if(native()&&store.get('voiceEnrolled')==='1'){
            setCaption('Checking it is you — say a few words…');
            try{ const v=await inv<{ok:boolean;score:number}>('plugin:docktronvoice|verifyVoice');
              if(!v.ok){ setCaption(`Voice check failed (score ${v.score.toFixed(2)}). Nothing sent.`); setState('error'); return; }
            }catch{ setCaption('Voice check unavailable. Nothing sent.'); return; }
          }
          void handle('approved: '+effective); })(); }});
      setCaption('Approval needed — check the card. Nothing sent yet.'); setState('idle'); return; }
    setState('thinking'); setCaption(image?'THINKING — looking at your photo…':'THINKING…');
    const out=await askBrain(effective.replace(/^approved:\s*/,''),image);
    if(stopRef.current) return;
    await reply(out);
  },[approval,askBrain,say,stopAll]);

  const listen=useCallback(async(auto=false)=>{
    if(busyRef.current){ await stopAll(); return; } // tap = barge-in
    if(!native()){ setCaption('Voice needs the Android app. Type below, or use the keyboard pill.'); setSheet('transcript'); return; }
    busyRef.current=true; stopRef.current=false; setPartial('');
    setState('thinking'); setCaption('Opening the microphone…'); // NOT listening yet: Kotlin confirms real frames
    try{
      let perm:{result:string};
      try{ perm=await inv<{result:string}>('plugin:docktronvoice|requestMic'); }
      catch(e){ busyRef.current=false; setState('error');
        setCaption('Microphone bridge error: '+String(e).replace(/^Error:\s*/,'')+' — please update Docktron.'); return; }
      if(perm.result!=='GRANTED'){
        setState('error'); setMicBlocked(perm.result==='OPEN_SETTINGS');
        setCaption(perm.result==='OPEN_SETTINGS'
          ? 'Microphone is blocked for Docktron. Tap Open Settings, then Permissions, Microphone, Allow — then come back.'
          : 'Microphone not allowed yet. Tap the core and choose Allow on Android\'s prompt.');
        busyRef.current=false; return;
      }
      setMicBlocked(false);
      const ch=new Channel<{type:string;rms?:number;db?:number;text?:string;vad?:boolean}>();
      ch.onmessage=(m)=>{
        if(m.type==='state'&&m.text==='listening'){ setState('listening'); setCaption('Listening…'); }
        if(m.type==='rms'){ rmsRef.current=Math.max(0,Math.min(1,((m.db??-60)+60)/45)); }
        if(m.type==='partial'&&m.text){ setPartial(m.text);
          const sp=speculative(m.text); setSpec(sp?sp.label:'');
          if(sp?.kind==='search') setBrowserOn(true); // pre-warm stage only; commit on final
        }
        if(m.type==='error'&&m.text){ setCaption(m.text); }
      };
      const r=await inv<{text?:string}>('plugin:docktronvoice|listen',{lang:'en-GB',onData:ch});
      rmsRef.current=0; setPartial('');
      const heard=(r.text||'').trim(); setSpec(''); if(!heard) setBrowserOn(false); // retract speculative stage
      busyRef.current=false;
      if(heard){ await handle(heard);
        // auto-reopen for 8s conversation window
        if(!stopRef.current&&store.get('handsfree')!=='0'){ setTimeout(()=>{ if(!busyRef.current) void listen(true); },600); }
      } else if(!auto){ setState('idle'); setCaption("I didn't catch that — tap and try again."); }
      else { setState('idle'); setCaption('Tap the core and talk.'); }
    }catch(e){
      busyRef.current=false; rmsRef.current=0; setState('error');
      setCaption(String(e).replace(/^Error:\s*/,''));
    }
  },[handle,stopAll]);

  // browser pane placement (native WebView inset into the rectangle)
  useEffect(()=>{
    if(!browserOn||!native()) return;
    const place=()=>{ const el=browserPaneRef.current; if(!el) return;
      const r=el.getBoundingClientRect();
      void inv('plugin:docktronbrowser|place',{x:r.x,y:r.y,width:r.width,height:r.height}).catch(()=>undefined); };
    place(); const id=setInterval(place,800);
    addEventListener('resize',place);
    return ()=>{clearInterval(id);removeEventListener('resize',place);};
  },[browserOn,layout]);

  const closeBrowser=async()=>{ setBrowserOn(false); if(native()){try{await inv('plugin:docktronbrowser|close');}catch{/*ignore*/}} };

  const onPhoto=(f:File)=>{
    const url=URL.createObjectURL(f); setThumb(url);
    setState('thinking'); setCaption('THINKING — looking at your photo…');
    const img=new Image();
    img.onload=()=>{ const c=document.createElement('canvas'); const scale=Math.min(1,1024/img.width);
      c.width=img.width*scale; c.height=img.height*scale;
      c.getContext('2d')!.drawImage(img,0,0,c.width,c.height);
      const b64=c.toDataURL('image/jpeg',0.8).split(',')[1];
      void handle('What is in this photo? Describe it briefly.',b64); };
    img.src=url;
  };

  const openTelemetry=async()=>{
    setSheet('telemetry');
    if(native()){ try{ setTel(await inv<Tel>('plugin:docktronvoice|telemetry')); }catch(e){ setTel({error:String(e)}); } }
    else setTel({note:'Telemetry needs the Android app.'});
  };

  const settingsAction=async(fn:()=>Promise<string>)=>{
    setSettingsMsg('Working…');
    try{ setSettingsMsg(await fn()); }catch(e){ setSettingsMsg(String(e)); }
  };

  const corePane=(
    <div className="core-pane">
      <div className="core-wrap" onClick={()=>{ setRipple(Date.now());
        if(native()) void inv('plugin:docktronvoice|feedback').catch(()=>undefined); }}>
        <DotCore state={state} rmsRef={rmsRef} onTap={()=>void listen()} onDoubleTap={()=>void stopAll()} />
        {ripple>0&&<span key={ripple} className="tap-ripple" />}
      </div>
      {thumb&&<img className="thumb" src={thumb} alt="Your photo" />}
      <div className="state-label">{state.toUpperCase()}</div>
      <p className="caption">{partial||caption}</p>
{micBlocked&&<div className="row"><button className="btn primary" onClick={()=>void inv('plugin:docktronvoice|openMicSettings').catch(()=>undefined)}>Open Settings</button>
        <button className="btn" onClick={()=>void listen()}>Try again</button></div>}
      {timerEnd>now&&<div className="timer-pill">{fmtClock((timerEnd-now)/1000)}</div>}
      {dl&&<div className="dl-pill">{dl}</div>}
      {spec&&<div className="dl-pill">{CUES.onIt} {spec}</div>}
      {approval&&<div className="approval" role="alertdialog" aria-label="Approval needed">
        <p><strong>Approve?</strong> {approval.text}</p>
        <p className="dim">Nothing has been sent, posted or paid yet.</p>
        <div className="row"><button className="btn primary" onClick={approval.run}>Approve</button>
        <button className="btn" onClick={()=>{setApproval(null);setCaption('Cancelled. Nothing sent.');}}>Cancel</button></div>
      </div>}
    </div>
  );

  return (
    <main className={`hud ${layout} ${browserOn?'browsing':''}`}
      onTouchStart={(e)=>{ (e.currentTarget as HTMLElement).dataset.y=String(e.touches[0].clientY); }}
      onTouchEnd={(e)=>{ const y0=Number((e.currentTarget as HTMLElement).dataset.y||0);
        if(y0-e.changedTouches[0].clientY>90&&sheet==='none') setSheet('transcript'); }}>
      <header className="topbar">
        <span className="brand">Docktron</span>
        <button className="icon-btn" aria-label="Settings" onClick={()=>setSheet(sheet==='settings'?'none':'settings')}><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M19 12a7 7 0 0 0-.14-1.4l2-1.55-2-3.46-2.36.95a7 7 0 0 0-2.42-1.4L13.7 2.6h-3.4l-.38 2.54a7 7 0 0 0-2.42 1.4l-2.36-.95-2 3.46 2 1.55a7 7 0 0 0 0 2.8l-2 1.55 2 3.46 2.36-.95a7 7 0 0 0 2.42 1.4l.38 2.54h3.4l.38-2.54a7 7 0 0 0 2.42-1.4l2.36.95 2-3.46-2-1.55c.09-.45.14-.92.14-1.4Z"/></svg></button>
      </header>

      {browserOn?(
        <section className="stage">
          <div className="stage-core">{corePane}</div>
          <div className="stage-browser">
            <div className="browser-bar">
              <button className="btn small" onClick={()=>void inv('plugin:docktronbrowser|back').catch(()=>undefined)}>‹</button>
              <button className="btn small" onClick={()=>void inv('plugin:docktronbrowser|forward').catch(()=>undefined)}>›</button>
              <span className="url">{browserUrl}</span>
              <button className="btn small" onClick={()=>void inv('plugin:docktronbrowser|pause').then(()=>setCaption('You have the page. Tap Give back when ready.')).catch(()=>undefined)}>Take over</button>
              <button className="btn small" onClick={()=>void inv('plugin:docktronbrowser|resume').then(()=>setCaption('Docktron has the page again.')).catch(()=>undefined)}>Give back</button>
              <button className="btn small danger" onClick={()=>void stopAll()}>STOP</button>
              <button className="btn small" onClick={()=>void closeBrowser()}>✕</button>
            </div>
            <div className="browser-pane" ref={browserPaneRef}>
              {!native()&&<p className="dim pad">Live page appears here in the Android app.<br/>{browserUrl}</p>}
            </div>
          </div>
        </section>
      ):corePane}


      {(browserOn||state==='acting'||dockSteps.length>0)&&<section className="command-dock" aria-label="Command dock">
        <div className="row between"><strong>COMMAND DOCK</strong>
          <span className="dim">{dockPaused?'PAUSED — you have control':'Highlight before tap · secrets as {{VAULT_ALIAS}}'}</span></div>
        <div className="dock-log">{dockSteps.map(s=><div key={s.id}>
          <span className={'tier '+s.tier}>{s.tier.toUpperCase()}</span> {s.label} <span className="dim">[{s.status}]</span></div>)}
          {!dockSteps.length&&<div className="dim">Queue empty. Say a command or use quick bar.</div>}</div>
        <div className="row">
          <button className="btn small" onClick={()=>{setDockPaused(true);dockLog('Paused for takeover');
            if(native())void inv('plugin:docktronbrowser|pause').catch(()=>undefined);}}>Pause / Take over</button>
          <button className="btn small" onClick={()=>{setDockPaused(false);dockLog('Resumed');
            if(native())void inv('plugin:docktronbrowser|resume').catch(()=>undefined);}}>Resume</button>
          <button className="btn small" onClick={()=>dockLog('Handover: CAPTCHA/password/verification — you complete it, then tap Resume')}>Handover</button>
          <button className="btn small stop-red" onClick={()=>void stopAll()}>STOP</button>
        </div>
        <div className="row"><span className="dim">Autonomy:</span>{(['supervised','trusted-persona','locked'] as Autonomy[]).map(a=>
          <button key={a} className={'btn small'+(autonomy===a?' primary':'')} onClick={()=>{setAutonomy(a);store.set('autonomy',a);dockLog('Autonomy: '+a);}}>{a==='trusted-persona'?'Trusted Persona':a==='supervised'?'Supervised':'Locked'}</button>)}
          <span className="dim">Trusted = alias tasks end-to-end, watch/STOP anytime, summary after. Real identity/banking/payment always locked.</span></div>
        <form className="composer" onSubmit={(e)=>{e.preventDefault();const t=composer;setComposer('');dockLog('Quick: '+t);void handle(t);}}>
          <input value={composer} onChange={(e)=>setComposer(e.target.value)} placeholder="Quick command… (routines: timer, torch, search…)" />
          <button className="btn primary" type="submit">Run</button></form>
      </section>}
      <nav className="dock">
        <label className="icon-btn" aria-label="Camera"><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.4"/></svg>
          <input type="file" accept="image/*" capture="environment" hidden
            onChange={(e)=>{const f=e.target.files?.[0]; if(f)onPhoto(f); e.target.value='';}} />
        </label>
        <button className="pill" onClick={()=>setSheet('transcript')}><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10"/></svg> Type</button>
        <button className="icon-btn" aria-label="Pilot" title="Pilot"
          onClick={()=>setCaption('Pilot: say “Pilot, open Settings and turn on Wi-Fi” — it asks before anything risky, and STOP halts it. Banking apps are refused.')}><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg></button>
        <button className="icon-btn danger" aria-label="Stop" onClick={()=>void stopAll()}><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none"/></svg></button>
      </nav>

      {sheet==='transcript'&&<section className="sheet">
        <div className="row between"><strong>Conversation</strong>
          <button className="btn small" onClick={()=>setSheet('none')}>Close</button></div>
        <div className="msgs">{msgs.map((m,i)=><p key={i} className={m.role}><b>{m.role==='user'?'You':'Docktron'}:</b> {m.text}</p>)}
          {!msgs.length&&<p className="dim">Nothing yet. Tap the core, or type below.</p>}</div>
        <form className="composer" onSubmit={(e)=>{e.preventDefault(); const t=composer; setComposer(''); setSheet('none'); void handle(t);}}>
          <input value={composer} onChange={(e)=>setComposer(e.target.value)} placeholder="Type to Docktron…" autoFocus />
          <button className="btn primary" type="submit">Send</button>
        </form>
      </section>}

      {sheet==='settings'&&<section className="sheet tall">
        <div className="row between"><strong>Settings</strong>
          <button className="btn small" onClick={()=>setSheet('none')}>Close</button></div>
        <p className="dim">Version <button className="linklike" onClick={()=>{ versionTaps.current+=1;
          if(versionTaps.current>=3){versionTaps.current=0; void openTelemetry();} }}>{VERSION}</button> · Dot Core · UK voice</p>
        {settingsMsg&&<p className="caption small">{settingsMsg}</p>}
        <div className="grid">
          <button className="btn" onClick={()=>void settingsAction(async()=>{
            const phone=await phoneApp(); const u=await findUpdate(phone);
            if(!u) return `You're on the newest version (${phone.version}).`;
            await dlUpdate(u,(p)=>setDl(`Update ${u.version}: ${p}%`)); setDl('');
            await installUpdate(); return 'Android installer opened — tap Install.'; })}>Check for updates</button>
          <button className="btn" onClick={()=>void settingsAction(async()=>{
            const next=!wakeOn; setWakeOn(next); store.set('wake',next?'1':'0');
            if(next){ await inv('plugin:docktronextra|wakeModelDownload');
              await inv('plugin:docktronextra|wakeStart',{phrase:'Hey Docktron',engine:'kws',sensitivity:0.5,autoOffMinutes:0,greeting:''});
              return 'Wake word on: say “Hey Docktron” (screen on, app open or charging). First time downloads ~16 MB.'; }
            await inv('plugin:docktronextra|wakeStop'); return 'Wake word off.'; })}>{wakeOn?'Wake word: ON':'Wake word: OFF'}</button>
          <button className="btn" onClick={()=>void settingsAction(async()=>{
            await inv('plugin:docktronvoice|downloadVoiceModels');
            return 'Downloading voice models (Silero VAD + speaker ID, ~27 MB, checksum-checked). Progress in telemetry.'; })}>Download voice models</button>
          <button className="btn" onClick={()=>void settingsAction(async()=>{
            await inv('plugin:docktronbrain|gemmaget');
            return 'Downloading on-device brain (Gemma, ~2.5 GB, Wi-Fi only, checksum-checked).'; })}>Download on-device brain</button>
          <button className="btn" onClick={()=>void settingsAction(async()=>{
            const next=!aec; setAec(next); store.set('aec',next?'1':'0');
            await inv('plugin:docktronvoice|setAec',{enabled:next});
            return next?'Echo cancellation on (applies next listen).':'Echo cancellation off.'; })}>Echo cancel: {aec?'ON':'OFF'}</button>
          <button className="btn" onClick={()=>void settingsAction(async()=>{
            await inv('plugin:docktronextra|assistantRequest');
            return 'Android is asking — choose Docktron as your assistant app.'; })}>Make default assistant</button>
          <button className="btn" onClick={()=>void settingsAction(async()=>{
            await inv('plugin:docktronpilot|allow');
            return 'Android Accessibility settings opened — switch Docktron Pilot on there. Banking apps stay refused.'; })}>Pilot permission</button>
          <button className="btn" onClick={()=>void settingsAction(async()=>{
            const next=pilotMode==='act'?'coach':'act'; setPilotMode(next); store.set('pilotMode',next);
            await inv('plugin:docktronpilot|setPrefs',{mode:next,speed:pilotSpeed});
            return next==='coach'?'Pilot Coach: highlights where to tap, never taps for you.':'Pilot Act: taps for you, cyan ripple shows where.'; })}>Pilot: {pilotMode==='act'?'Act':'Coach'}</button>
          <button className="btn" onClick={()=>void settingsAction(async()=>{
            const next=pilotSpeed==='normal'?'fast':'normal'; setPilotSpeed(next); store.set('pilotSpeed',next);
            await inv('plugin:docktronpilot|setPrefs',{mode:pilotMode,speed:next});
            return 'Pilot speed: '+next+'. Touching the screen always pauses Pilot instantly.'; })}>Pilot speed: {pilotSpeed}</button>
          <button className="btn" onClick={()=>void settingsAction(async()=>{
            const r=await inv<{ok:boolean;said?:string}>('plugin:docktronvoice|enrolVoice');
            if(r.ok) store.set('voiceEnrolled','1'); return r.said||(r.ok?'Voice enrolled.':'Enrolment failed.'); })}>Enrol my voice (3 clips)</button>
        </div>

        <h3>Persona Vault</h3>
        <p className="dim">A fake identity per site. Your real identity stays in the encrypted vault and is never filled. Banking, payment and password-manager sites are refused. Every creation is audit-logged on this phone.</p>
        <div className="row"><input className="key" placeholder="Site, e.g. example.com" value={personaSite} onChange={(e)=>setPersonaSite(e.target.value)} /></div>
        <div className="row"><input className="key" type="password" placeholder="SimpleLogin API key (optional, Keystore)" value={personaKey} onChange={(e)=>setPersonaKey(e.target.value)} />
          <button className="btn small" onClick={()=>void settingsAction(async()=>{
            await inv('plugin:docktronextra|vaultSet',{key:'simplelogin',value:personaKey.trim()}); setPersonaKey('');
            return 'Alias key saved in Keystore vault.'; })}>Save key</button></div>
        <div className="row"><input className="key" placeholder="Manual alias email (fallback)" value={personaAlias} onChange={(e)=>setPersonaAlias(e.target.value)} /></div>
        <div className="row">
          <button className="btn primary" onClick={()=>void settingsAction(async()=>{
            const site=personaSite.trim().toLowerCase(); if(!site) return 'Type the site first.';
            if(!personaAllowed(site)) return BANK_REFUSAL;
            let email=personaAlias.trim();
            if(!email){ const v=await inv<{value?:string}>('plugin:docktronextra|vaultGet',{key:'simplelogin'});
              if(!v.value) return 'No alias yet: save a SimpleLogin key or paste a manual alias.';
              const r=await inv<{email:string}>('plugin:docktronextra|aliasCreate',{apiKey:v.value,hostname:site}); email=r.email; }
            const made=makePersona(site,email);
            await inv('plugin:docktronextra|vaultSet',{key:'persona:'+site,value:JSON.stringify(made)});
            const log=JSON.parse(store.get('personaAudit','[]')) as string[];
            log.push(new Date().toISOString()+' created persona for '+site+' ('+email+')');
            store.set('personaAudit',JSON.stringify(log.slice(-50)));
            setPersona(made); setShowPw(false);
            return 'Persona created for '+site+'. Approve before any signup submit.'; })}>Create persona</button>
          {persona&&<button className="btn" onClick={()=>void settingsAction(async()=>{
            setSheet('none'); setBrowserOn(true); setBrowserUrl('https://'+persona.site);
            await inv('plugin:docktronbrowser|open',{url:'https://'+persona.site,manual:true});
            return 'Opened '+persona.site+'. I will fill name/email only after your approval; password fields are never auto-filled — reveal it in Persona Vault and paste it yourself.'; })}>Open site &amp; fill</button>}
          {persona&&<button className="btn danger" onClick={()=>void settingsAction(async()=>{
            await inv('plugin:docktronextra|vaultDelete',{key:'persona:'+persona.site});
            const log=JSON.parse(store.get('personaAudit','[]')) as string[];
            log.push(new Date().toISOString()+' deleted persona for '+persona.site);
            store.set('personaAudit',JSON.stringify(log.slice(-50)));
            setPersona(null); return 'Persona deleted from vault. Delete the alias in SimpleLogin too if you created one there.'; })}>Delete persona</button>}
        </div>
        {persona&&<p className="caption small">{persona.name} · {persona.email}<br/>
          Password: {showPw?persona.password:'••••••••••••'} <button className="linklike" onClick={()=>setShowPw(!showPw)}>{showPw?'Hide':'Reveal'}</button><br/>
          <span className="dim">Verification link goes to the alias inbox and forwards to you — open it, check the site matches {persona.site}, then approve. Never enter codes on banking/payment pages.</span></p>}
        <h3>Free AI keys (optional, stored in Android Keystore)</h3>
        {(['google','nvidia','openrouter'] as const).map(id=>(
          <div className="row" key={id}>
            <input className="key" type="password" placeholder={id+' key'} value={keys[id]}
              onChange={(e)=>setKeys({...keys,[id]:e.target.value})} />
            <button className="btn small" onClick={()=>void settingsAction(async()=>{
              await inv('plugin:docktronextra|vaultSet',{key:'byok:'+id,value:keys[id].trim()});
              setKeys({...keys,[id]:''}); return id+' key saved in Keystore. Offline stays default.'; })}>Save</button>
            <button className="btn small" onClick={()=>void settingsAction(async()=>{
              await inv('plugin:docktronbrain|open',{page:id}); return 'Opened '+id+' key page.'; })}>Get free key</button>
          </div>))}
        <h3>What's new in {NOTES[0].version}</h3>
        {NOTES[0].items.map(([t,b])=><p key={t}><b>{t}.</b> <span className="dim">{b}</span></p>)}
        <p className="dim">Licences: sherpa-onnx / Silero / Gemma notices are in the project credits. No cloud backend; nothing leaves this phone unless you add a key or ask to browse.</p>
      </section>}

      {sheet==='telemetry'&&<section className="sheet tall">
        <div className="row between"><strong>Telemetry (hidden)</strong>
          <button className="btn small" onClick={()=>setSheet('none')}>Close</button></div>
        <button className="btn" onClick={()=>void openTelemetry()}>Refresh</button>{' '}
        <button className="btn" onClick={()=>void settingsAction(async()=>{
          const r=await inv<{said?:string}>('plugin:docktronvoice|saveLog'); return r.said||'Log saved.'; })}>Save log to Downloads</button>
        {settingsMsg&&<p className="caption small">{settingsMsg}</p>}
        <div className="rmsbar"><div style={{width:`${Math.max(0,Math.min(100,((Number(tel.rmsDb??-60))+60)/60*100))}%`}}/></div>
        <pre className="tel">{JSON.stringify(tel,null,2)}</pre>
      </section>}

      {sheet==='onboard'&&<Onboard onDone={()=>{store.set('onboarded','1');setSheet('none');}}
        say={say} listenOnce={async()=>{ await listen(); }} setDl={setDl} />}
    </main>
  );
}

function Onboard({onDone,say,listenOnce,setDl}:{onDone:()=>void;say:(t:string)=>Promise<void>;listenOnce:()=>Promise<void>;setDl:(s:string)=>void}){
  const [step,setStep]=useState(0);
  const [name,setName]=useState(store.get('name',''));
  const [tone,setTone]=useState('friendly');
  const [pin,setPin]=useState('');
  const [ram,setRam]=useState('');
  useEffect(()=>{ if(native()){ void inv<{totalRamBytes:number}>('plugin:docktronextra|deviceInfo')
    .then(d=>setRam(ramTier(d.totalRamBytes/1e9))).catch(()=>undefined); } },[]);
  const finish=async()=>{
    store.set('name',name||'Ahmad'); store.set('tone',tone);
    if(native()){
      try{ await inv('plugin:docktronextra|vaultSet',{key:'profile',value:JSON.stringify({name:name||'Ahmad',tone,pin})}); }catch{/*ignore*/}
      // background downloads with progress arc text; never block onboarding
      void inv('plugin:docktronvoice|downloadVoiceModels').catch(()=>undefined);
      void inv('plugin:docktronextra|wakeModelDownload').catch(()=>undefined);
      setDl('Voice models downloading in background…');
      setTimeout(()=>setDl(''),20000);
    }
    onDone();
    void say(`Hello ${name||'Ahmad'}. I'm Docktron. Tap my core and talk, or say Hey Docktron once the wake model lands.`);
  };
  return <section className="sheet tall onboard">
    <h2>Docktron</h2>
    {step===0&&<><p>One microphone prompt, three quick questions, done in under a minute. Everything stays on this phone.</p>
      {ram&&<p className="dim">{ram}</p>}
      <button className="btn primary" onClick={async()=>{
        if(native()){ try{await inv('plugin:docktronvoice|requestMic');}catch{/*ignore*/} }
        void say('Hello. I am Docktron, in a UK voice. What should I call you?');
        setStep(1); }}>Allow microphone &amp; start</button>{' '}
      <button className="btn" onClick={onDone}>Skip</button></>}
    {step===1&&<><p>1 of 3 — What should I call you?</p>
      <input className="key" value={name} onChange={(e)=>setName(e.target.value)} placeholder="Your name" />
      <div className="row"><button className="btn" onClick={()=>void listenOnce()}>Say it</button>
      <button className="btn primary" onClick={()=>{void say('How should I sound: friendly, brief, or formal?');setStep(2);}}>Next</button></div></>}
    {step===2&&<><p>2 of 3 — Tone?</p>
      <div className="row">{['friendly','brief','formal'].map(t=>
        <button key={t} className={'btn'+(tone===t?' primary':'')} onClick={()=>setTone(t)}>{t}</button>)}</div>
      <button className="btn primary" onClick={()=>{void say('Optional: a PIN for sensitive actions like Pilot or sending. You can skip.');setStep(3);}}>Next</button></>}
    {step===3&&<><p>3 of 3 — PIN for sensitive actions (optional, Keystore-backed)</p>
      <input className="key" type="password" inputMode="numeric" value={pin} onChange={(e)=>setPin(e.target.value)} placeholder="PIN or blank" />
      <p className="dim">Voice models (~27 MB) and wake model (~16 MB) download in the background with checksum checks. Pilot, overlay and camera permissions are asked only when you first use them.</p>
      <button className="btn primary" onClick={()=>void finish()}>Finish</button></>}
  </section>;
}
