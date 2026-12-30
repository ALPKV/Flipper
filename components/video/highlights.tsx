"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { exportReelHardware, hardwareExportPossible } from "@/lib/video/hw-export";
import { canSaveToPhotos, download, exportReel, isApple, isTouchDevice, releaseEngine, saveToPhotos } from "@/lib/video/ffmpeg";
import { fastMemoryLimit, planExport } from "@/lib/video/export-plan";
import { Button, Meter, Panel } from "../ui";
import { Stage } from "./stage";
import { FileBar, VideoDrop, clock } from "./video-drop";
import {beatReel} from "@/lib/video/beat-reel";
import {reelRanges} from "@/lib/video/reel-ranges";
import { useVideo } from "./video-context";

type SaveHandle = { getFile: () => Promise<File>; createWritable: () => Promise<WritableStream & { abort: () => Promise<void> }>; name: string };
type SavePicker = (o: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<SaveHandle>;
const subscribe = () => () => {};
const serverFalse = () => false;

function rejectionKey(file: File) { return `flipper:rejected:v1:${file.name}:${file.size}:${file.lastModified}`; }
function rejected(file: File | null): Set<string> {
  if (!file || typeof localStorage === "undefined") return new Set();
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(rejectionKey(file)) ?? "[]");
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : []);
  } catch { return new Set(); }
}
function rememberRejection(file: File, id: string, remove = false) {
  const ids = rejected(file);
  if (remove) ids.delete(id); else ids.add(id);
  try { localStorage.setItem(rejectionKey(file), JSON.stringify([...ids])); } catch { /* Session exclusion still works when storage is unavailable. */ }
}


/** A labelled slider with its current value; keeps the controls simple and the method private. */
function Slider({label,min,max,step,value,format,disabled,onChange}:{label:string;min:number;max:number;step:number;value:number;format:(n:number)=>string;disabled?:boolean;onChange:(n:number)=>void}) {
  const v=Math.min(max,Math.max(min,value));
  return <label className="mt-4 block text-sm first:mt-0">
    <span className="flex items-baseline justify-between"><span>{label}</span><span className="tabular-nums text-mute">{format(v)}</span></span>
    <input type="range" aria-label={label} className="mt-2 w-full accent-[var(--color-navy,#1f2a44)]" min={min} max={max} step={step} value={v} disabled={disabled} onChange={e=>onChange(Number(e.target.value))}/>
  </label>;
}

type Output = { url: string; blob: Blob; signature: string; name:string; saved?:boolean };
export function Highlights() {
  const v = useVideo();
  const { cancelScan } = v;
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [pinned, setPinned] = useState<Set<string>>(new Set());
  const [forFile, setForFile] = useState(v.file);
  const [output, setOutput] = useState<Output | null>(null);
  const [beatMode,setBeatMode]=useState(false),[bpmText,setBpmText]=useState("120"),[beats,setBeats]=useState(4);
  const [visibleCount,setVisibleCount]=useState(100);
  const bpm=Number(bpmText);
  const validBpm=Number.isFinite(bpm)&&bpm>=40&&bpm<=240;
  const [exporting, setExporting] = useState(false);
  const [fastChoice,setFastChoice]=useState<boolean|null>(null);
  const [unplayable,setUnplayable]=useState<string|null>(null);
  const resultRef=useRef<HTMLDivElement>(null);
  const fastAbort=useRef<AbortController|null>(null);
  const [progress, setProgress] = useState(0);
  const [exportStatus,setExportStatus]=useState("Creating MP4");
  const [error, setError] = useState<string | null>(null);
  const quality="compact";
  const [undo,setUndo]=useState<string|null>(null);
  const shareable=useSyncExternalStore(subscribe,canSaveToPhotos,serverFalse);
  const [sourceOpen,setSourceOpen]=useState(false);
  const [showAll, setShowAll] = useState(false);
  const generation = useRef(0);
  const exportJob=useRef(false);
  const touch = useSyncExternalStore(subscribe, isTouchDevice, serverFalse);
  const hardware = useSyncExternalStore(subscribe, hardwareExportPossible, serverFalse);
  useEffect(() => () => { cancelScan(); generation.current++; releaseEngine(); }, [cancelScan]);
  useEffect(() => () => { if (output) URL.revokeObjectURL(output.url); }, [output]);
  useEffect(() => { generation.current++; exportJob.current=false; }, [v.file]);
  useEffect(() => { if (output) resultRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, [output]);
  if (forFile !== v.file) {
    setForFile(v.file); setSkip(new Set()); setPinned(new Set());
    setOutput(null); setExporting(false); setError(null); setUndo(null); setVisibleCount(100); setFastChoice(null);
  }
  if (!v.file) return <VideoDrop />;
  const file = v.file;
  const audioRunning = v.audio.status === "loading";
  const pending = audioRunning;
  const candidates = v.clips.filter(c => !skip.has(c.id) && (!c.reviewRequired || pinned.has(c.id)))
    .map(c=>({...c, priority: pinned.has(c.id) ? 100 : c.kind === "bat" ? 2 : 1}));
  const selected = candidates.sort((a,b)=>a.start-b.start);
  const selectedIds = new Set(selected.map(c=>c.id));
  const clipNumbers=new Map(v.clips.map((c,i)=>[c.id,i+1]));
  const beatPlan=beatReel(selected,bpm,beats,v.meta?.duration??0,v.settings.offset);
  const ranges=beatMode?beatPlan.cuts:reelRanges(selected);
  const frameCounts=beatMode?beatPlan.cuts.map(c=>c.frames):undefined;
  const locked=exporting;
  const seconds = frameCounts?frameCounts.reduce((n,v)=>n+v/30,0):ranges.reduce((n,c)=>n+c.end-c.start,0);
  const duration = v.meta?.duration ?? 1;
  const beatReady=!beatMode||(validBpm&&!!v.meta&&Number.isFinite(v.meta.duration)&&v.meta.duration>0);
  const plan = planExport(file.size, duration, seconds, ranges.length, beatMode?"compact":quality, touch, hardware);
  // Copied clips start on a keyframe (about 1 s apart on phones), so allow ~1 s extra per clip.
  const copyBytes = (length: number, count: number) => (file.size / Math.max(1, duration)) * (length + count);
  const fastBytes = copyBytes(seconds, ranges.length);
  const canPickFile = typeof window !== "undefined" && "showSaveFilePicker" in window;
  // Up to this size the reel is held by the browser, ready to watch; past it, it needs a file to go to.
  const memoryLimit = fastMemoryLimit(canPickFile, touch && isApple());
  const fastFits = canPickFile || fastBytes <= memoryLimit;
  // Fast = copy the original video (no re-encode). The default whenever it fits; not for beat reels.
  const fast = !beatMode && (fastChoice ?? fastFits);
  const signature = (beatMode?`beat:${bpm}:${beats}:${v.settings.offset}|`:"normal|")+(fast?"fast":quality)+"|"+selected.map(c=>`${c.id}:${c.start}:${c.end}`).join("|");
  const ready = output && (output.signature===signature || v.clips.some(c=>output.signature===`single:${c.id}|${signature}`)) ? output : null;
  const rows = showAll ? v.clips : v.clips.filter(c=>selectedIds.has(c.id));
  function toggle(id: string) {
    if (selectedIds.has(id)) setSkip(old=>new Set(old).add(id));
    else { setSkip(old=>{const n=new Set(old); n.delete(id); return n;}); setPinned(old=>new Set(old).add(id)); }
  }
  async function build(single?: (typeof v.clips)[number]) {
    if(exportJob.current)return;
    exportJob.current=true;
    const token = ++generation.current;
    v.playerRef.current?.pause();
    setExporting(true); setProgress(0); setError(null); setExportStatus("Creating MP4"); setOutput(null);
    try {
      const beatCut=single&&beatMode?beatPlan.cuts.find(c=>c.id===single.id):undefined;
      const clips=single?[beatCut??single]:ranges,counts=single?(beatCut?[beatCut.frames]:undefined):frameCounts;
      let blob:Blob|null=null;
      if(hardwareExportPossible()){
        const controller=new AbortController(); fastAbort.current=controller;
        try{blob=await exportReelHardware(file,clips,p=>{if(generation.current===token)setProgress(p);},controller.signal,{frameCounts:counts});}
        catch(err){if(controller.signal.aborted||generation.current!==token)throw err;console.warn("Fast export unavailable, using the software export:",err);setProgress(0);}
      }
      if(!blob)blob = await exportReel(file, clips, p=>{if(generation.current===token)setProgress(p);}, {onStatus:message=>{if(generation.current===token)setExportStatus(message);},precise: plan.precise,frameCounts:counts});
      if (generation.current === token) setOutput({blob,url:URL.createObjectURL(blob),signature:single?`single:${single.id}|${signature}`:signature,name:`${file.name.replace(/\.[^.]+$/,"")}_${single?"clip_"+single.id:"highlights"}.mp4`});
    } catch(err) { if(generation.current===token)setError(err instanceof Error?err.message:"Export failed."); }
    finally { if(generation.current===token){exportJob.current=false;setExporting(false);} }
  }
  async function buildFast(single?: (typeof v.clips)[number]) {
    if(exportJob.current)return;
    exportJob.current=true;
    const token = ++generation.current;
    v.playerRef.current?.pause();
    const controller=new AbortController(); fastAbort.current=controller;
    const clips=single?[single]:ranges;
    const name=`${file.name.replace(/\.[^.]+$/,"")}_${single?"clip_"+single.id:"highlights"}_original.mp4`;
    const outputSignature=single?`single:${single.id}|${signature}`:signature;
    // Normally held in memory so it can be watched before saving. Very large reels go straight to disk.
    const toDisk=canPickFile&&copyBytes(clips.reduce((n,c)=>n+c.end-c.start,0),clips.length)>memoryLimit;
    let writable: Awaited<ReturnType<SaveHandle["createWritable"]>>|null=null;
    let handle: SaveHandle|null=null;
    setError(null); setOutput(null);
    try {
      // The save dialog must open straight from the click, before anything slow.
      if (toDisk) {
        handle = await (window as unknown as { showSaveFilePicker: SavePicker }).showSaveFilePicker({ suggestedName: name, types: [{ description: "MP4 video", accept: { "video/mp4": [".mp4"] } }] });
        writable = await handle.createWritable();
      }
      if (generation.current !== token) return;
      setExporting(true); setProgress(0); setExportStatus("Copying clips");
      const mb = await import("mediabunny");
      const [{ exportCopyReel }, { fileSource }, { BlobParts }] = await Promise.all([import("@/lib/video/copy-export"), import("@/lib/video/file-source"), import("@/lib/video/blob-target")]);
      const parts = new BlobParts();
      const target = new mb.StreamTarget((writable ?? parts.writable) as unknown as WritableStream<import("mediabunny").StreamTargetChunk>, { chunked: true });
      await exportCopyReel(fileSource(file), clips, target, p=>{if(generation.current===token)setProgress(p);}, controller.signal);
      if (generation.current !== token) return;
      const blob = handle ? await handle.getFile() : parts.blob("video/mp4");
      if (generation.current === token) setOutput({blob,url:URL.createObjectURL(blob),signature:outputSignature,name:handle?.name??name,saved:!!handle});
    } catch(err) {
      if (writable) await writable.abort().catch(()=>{});
      if (err instanceof DOMException && err.name === "AbortError") { if(generation.current===token&&controller.signal.aborted)setError("Export canceled. Your choices are still here."); }
      else if(generation.current===token)setError(err instanceof Error?err.message:"Export failed.");
    } finally { if(generation.current===token){exportJob.current=false;setExporting(false);} if(fastAbort.current===controller)fastAbort.current=null; }
  }
  return <div className="space-y-5">
    <FileBar disabled={locked}/>
    {v.loadError?<p role="alert" className="text-sm text-risk">{v.loadError}</p>:null}
    {v.previewError?<p role="status" className="text-sm">{v.previewError}</p>:null}
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-5">
        <details className="editor-source" open={sourceOpen} onToggle={e=>setSourceOpen(e.currentTarget.open)}><summary>Original recording & frame controls</summary><div className="border-t border-line">        <Stage clip={v.clips.find(c=>c.id===v.selectedId)??null} showAnalysis={false}/></div></details>
        <Panel title="Clips" action={<Button size="sm" tone="ghost" onClick={()=>setShowAll(!showAll)}>{showAll?"Show chosen":"Show all clips"}</Button>}>
          <p className="mb-3 text-sm text-slate">{selected.length} of {v.clips.length} clips selected.</p>
          <div className="mb-3 flex flex-wrap gap-2">
            <Button size="sm" tone="ghost" disabled={locked} onClick={()=>{v.clips.forEach(c=>rememberRejection(file,c.id,true));setSkip(new Set());setPinned(new Set(v.clips.map(c=>c.id)));}}>Select all</Button>
            <Button size="sm" tone="ghost" disabled={locked} onClick={()=>setSkip(new Set(v.clips.map(c=>c.id)))}>Select none</Button>
            <Button size="sm" tone="ghost" title="Keep alternating entries from the full chronological list. Select all restores them." disabled={locked||pending} onClick={()=>{setSkip(new Set(v.clips.filter((_,i)=>i%2===1).map(c=>c.id)));setPinned(new Set(v.clips.filter((_,i)=>i%2===0).map(c=>c.id)));setUndo(null);}}>Keep 1st, 3rd, 5th...</Button>
            <Button size="sm" tone="ghost" disabled={locked} onClick={()=>{const c=v.addManualClip(v.playhead());v.select(c.id);setPinned(old=>new Set(old).add(c.id));}}>Add at playhead</Button>
            {undo?<Button size="sm" tone="ghost" disabled={locked} onClick={()=>{rememberRejection(file,undo,true);setSkip(old=>{const n=new Set(old);n.delete(undo);return n;});setUndo(null);}}>Undo exclusion</Button>:null}
          </div>
          <ol className="max-h-[540px] overflow-y-auto divide-y divide-line">{rows.slice(0,visibleCount).map((c,index)=><li key={c.id} className={`flex flex-wrap items-center gap-3 py-3 ${selectedIds.has(c.id)?"":"opacity-60"}`}>
            <input type="checkbox" aria-label={`Include clip ${clipNumbers.get(c.id)??index+1}`} disabled={locked} checked={selectedIds.has(c.id)} onChange={()=>toggle(c.id)}/>
            <button className="flex-1 text-left text-sm" onClick={()=>{setSourceOpen(true);v.select(c.id);v.seek(c.start,true);}}><span className="mr-2 text-xs text-mute">{String(clipNumbers.get(c.id)??index+1).padStart(2,"0")}</span><b>{clock(c.start)}</b> · {(c.end-c.start).toFixed(1)}s<span className="block text-xs text-mute">{beatMode?(beatPlan.cuts.some(b=>b.id===c.id)?"Included in beat reel":"Waiting for recording information"):c.manual?"Added by you":"Auto clip"}</span></button>
            <Button size="sm" tone="ghost" disabled={locked||pending} onClick={()=>void (fast?buildFast(c):build(c))}>Export clip</Button>
            <Button size="sm" tone="ghost" disabled={locked} onClick={()=>{setUndo(c.id);rememberRejection(file,c.id);setSkip(old=>new Set(old).add(c.id));}}>Not a delivery</Button>
          </li>)}</ol>
          {rows.length>visibleCount?<div className="mt-3 flex items-center justify-between gap-3 text-xs text-mute"><span>Showing {visibleCount} of {rows.length}. All selected clips stay in the export.</span><Button size="sm" tone="ghost" onClick={()=>setVisibleCount(n=>n+100)}>Show 100 more</Button></div>:null}
          {!rows.length ? <p className="text-sm">{pending?"Clips will appear after analysis.":v.audio.status==="none"?"No audio track: use the original recording controls and Add at playhead to make clips manually.":v.audio.status==="error"?"Analysis could not finish. See the message in Clip settings, or add clips manually.":"No clips selected. Show all clips to review your choices."}</p> : null}
        </Panel>
      </div>
      <aside className="space-y-5">
        <Panel title="Edit style">
          <div className="flex flex-wrap gap-2"><Button size="sm" tone={beatMode?"ghost":"gold"} disabled={locked} onClick={()=>setBeatMode(false)}>Normal highlights</Button><Button size="sm" tone={beatMode?"gold":"ghost"} disabled={locked} onClick={()=>setBeatMode(true)}>Beat sync</Button></div>
          {beatMode?<div className="mt-4 space-y-3">
            <p className="text-sm">{validBpm?`${(beats*60/bpm).toFixed(2)}s per clip · ${(beats*30/bpm).toFixed(2)}s each side of the sound`:"Enter your song’s tempo below."}</p>
            <div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Tempo (BPM)<input aria-label="Tempo (BPM)" className="field mt-1" type="number" min="40" max="240" disabled={locked} value={bpmText} onChange={e=>setBpmText(e.target.value)}/></label><label className="text-sm">One hit every<select aria-label="One hit every" className="field mt-1" disabled={locked} value={beats} onChange={e=>setBeats(Number(e.target.value))}><option value="1">1 beat · quick cuts</option><option value="2">2 beats · fast</option><option value="4">4 beats · recommended</option><option value="8">8 beats · more buildup</option></select></label></div>
            <p className="text-sm">{beatReady?`${beatPlan.cuts.length} clips kept.`:"Reading timing… your selected clips are still kept."}</p>
            <p className="text-xs text-mute">In your reel editor, line up {beatPlan.cuts[0]?.hitAt.toFixed(3)??"—"}s with a beat. No song upload needed.</p>
          </div>:null}
        </Panel>
        <Panel title="Clip settings">
          {!beatMode?<Slider label="Clip length" min={1} max={10} step={0.5} disabled={locked} value={v.settings.length} format={n=>`${n.toFixed(1)} s`}
            onChange={n=>v.setSettings({...v.settings,length:n,leadIn:n/2})}/>:<p className="text-sm text-slate">Clip length follows your tempo.</p>}
          <Slider label="Offset" min={-3} max={3} step={0.1} disabled={locked} value={v.settings.offset} format={n=>`${n>0?"+":""}${n.toFixed(1)} s`}
            onChange={n=>v.setSettings({...v.settings,offset:Math.round(n*10)/10})}/>
          <Slider label="Merge" min={0} max={3} step={0.1} disabled={locked} value={v.settings.groupEchoes?v.settings.echoGap:0} format={n=>n===0?"Off":`${n.toFixed(1)} s`}
            onChange={n=>v.setSettings({...v.settings,groupEchoes:n>0,echoGap:n>0?Math.round(n*10)/10:v.settings.echoGap})}/>
          <p className="mt-3 text-xs text-mute">Getting two clips for one shot? Raise Merge.</p>
          {audioRunning ? <div role="status" className="mt-3"><p className="mb-2 text-sm">Analyzing · {Math.round(v.audio.progress*100)}%</p><Meter value={v.audio.progress} max={1}/></div> : null}
          {v.audio.error ? <p role="alert" className="mt-3 text-sm text-risk">{v.audio.error}</p> : null}

        </Panel>
        <Panel title="Export reel">
          <p className="text-4xl font-semibold tracking-tight tabular-nums text-ink">{clock(seconds)}</p><p className="mt-2 text-sm">{beatMode?beatPlan.cuts.length:selected.length} {beatMode?"beat-timed hits":"selected clips"} · no time limit</p>
          {!beatMode?<div className="mt-4 flex flex-wrap gap-2"><Button size="sm" tone={fast?"gold":"ghost"} disabled={locked} onClick={()=>setFastChoice(true)}>Original quality, fast</Button><Button size="sm" tone={fast?"ghost":"gold"} disabled={locked} onClick={()=>setFastChoice(false)}>Exact 720p</Button></div>:null}
          <p className="mt-3 text-sm">{fast?"Original quality MP4 · clips may start up to a second early":"720p MP4"} · stays on this device</p>
          <p className="mt-2 text-xs text-mute">Estimated size: {Math.ceil((fast?fastBytes:plan.estimatedBytes)/1e6)} MB{fast&&canPickFile&&fastBytes>memoryLimit?" · large reel, saved straight to a file you choose":""}</p>
          <Button className="mt-4 w-full" tone="gold" disabled={pending || locked || !beatReady || !ranges.length || (fast ? !fastFits : !plan.fits)} onClick={()=>void (fast?buildFast():build())}>{exporting?"Making your reel…":"Create highlights"}</Button>
          {exporting ? <p role="status" className="mt-2 text-xs text-mute">{exportStatus} · {Math.round(progress*100)}%</p> : null}
          {exporting ? <div className="mt-3"><Meter value={progress} max={1}/><Button className="mt-2" size="sm" tone="ghost" onClick={()=>{fastAbort.current?.abort();generation.current++;releaseEngine();exportJob.current=false;setExporting(false);setError("Export canceled. Your choices are still here.");}}>Cancel export</Button></div> : null}
          {!fast && !plan.fits ? <p className="mt-3 text-sm text-risk">This output exceeds this device&apos;s memory budget. Exclude some clips, or use Original quality, fast.</p> : null}
          {fast && !fastFits ? <p className="mt-3 text-sm text-risk">This export is too big to hold in this browser. Use Chrome or Edge on a computer, or select fewer clips.</p> : null}
          {error ? <p role="alert" className="mt-3 text-sm text-risk">{error}</p> : null}
        </Panel>
        {ready ? <div ref={resultRef}><Panel title="Your reel">
          <video key={ready.url} aria-label="Finished reel preview" controls playsInline preload="auto" src={ready.url} className="max-h-[55vh] w-full bg-navy-950" onError={()=>setUnplayable(ready.url)}/>
          {unplayable===ready.url?<p role="status" className="mt-3 text-sm">This browser can&apos;t play this file here (common with iPhone HEVC). You can still save it, or choose Exact 720p and create again.</p>:null}
          <p className="my-3 text-xs">One MP4 · {(ready.blob.size/1e6).toFixed(1)} MB</p>
          {ready.saved?<p role="status" className="text-sm">Already saved as {ready.name}.</p>:<><Button tone="gold" onClick={()=>download(ready.blob,ready.name)}>Save video</Button>{shareable?<Button tone="ghost" onClick={()=>{void saveToPhotos(ready.blob,ready.name).catch(err=>setError(err instanceof Error?err.message:"Sharing failed."));}}>{isApple()?"Save to Photos":"Share to gallery"}</Button>:null}</>}
        </Panel></div> : null}
        <p className="text-xs text-mute">Everything runs on this device. No account, no upload.</p>
      </aside>
    </div>
  </div>;
}
