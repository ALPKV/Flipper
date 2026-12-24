"use client";
import type { PoseAction } from "../tracking/pose-actions";
import { PoseTracker, poseWorkers, splitFrames } from "../tracking/pose-tracker";
export type PoseScan={events:PoseAction[];duration:number;decoded:number;withPose:number;observed:number[]};

/** One worker's share of the scan: frames [from, to) of the grid `start + k * step` seconds. */
export type PosePart={start:number;step:number;from:number;to:number};
export type PoseRow={t:number;people:Float32Array};

/**
 * Follows every body in the recording and returns the bowling actions. The video is split between
 * several workers, one per spare core; the results are joined in order, so they match a single pass.
 * No video or frames leave this device.
 */
export async function scanPoses(file:File,signal:AbortSignal,progress:(p:number,phase:string)=>void,factor=1,hz=12):Promise<PoseScan> {
  const canceled=()=>{if(signal.aborted)throw new DOMException("Canceled","AbortError");};
  canceled();progress(0,"Loading pose model");
  const {ALL_FORMATS,BlobSource,Input}=await import("mediabunny");
  const input=new Input({formats:ALL_FORMATS,source:new BlobSource(file)});
  let duration:number,start:number,aspect:number;
  try{
    const track=await input.getPrimaryVideoTrack();
    if(!track)throw new Error("Pose analysis needs a browser-supported video codec. Try an H.264 MP4.");
    duration=await input.computeDuration();start=Math.max(0,await track.getFirstTimestamp()); // frames before 0 were trimmed off and are never shown
    aspect=track.displayWidth/track.displayHeight;
  }finally{input.dispose();}
  canceled();
  if(!Number.isFinite(duration)||duration<=0||duration>7200)throw new Error("Choose a recording shorter than two hours.");
  const step=factor/hz,frames=Math.max(1,Math.ceil((duration-start)/step-1e-9));
  const touch=navigator.maxTouchPoints>0&&matchMedia("(pointer: coarse)").matches;
  const memory=(navigator as Navigator&{deviceMemory?:number}).deviceMemory;
  const run=(count:number)=>scanParts(file,signal,splitFrames(frames,count).map(p=>({...p,start,step})),
    done=>progress(Math.min(.99,done/frames),"Following bowling actions"));
  const count=poseWorkers(frames,navigator.hardwareConcurrency||2,touch,memory);
  let parts:PoseRow[][];
  try{parts=await run(count);}
  catch(err){
    if(signal.aborted||count===1)throw err;
    // Usually too little memory for several copies of the model: one at a time still works.
    console.warn("Split pose scan failed, scanning in one pass:",err);progress(0,"Loading pose model");
    parts=await run(1);
  }
  const tracker=new PoseTracker(aspect,factor);
  let n=0;
  for(const rows of parts)for(const row of rows){
    tracker.add(row.t,row.people);
    if(++n%500===0){await new Promise(r=>setTimeout(r,0));canceled();}
  }
  return {events:tracker.events.sort((a,b)=>a.t-b.t),duration,decoded:tracker.observed.length,withPose:tracker.withPose,observed:tracker.observed};
}

/** Terminating the workers also cancels their decoders and inference. */
function scanParts(file:File,signal:AbortSignal,parts:PosePart[],progress:(framesDone:number)=>void):Promise<PoseRow[][]>{
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(new DOMException("Canceled","AbortError"));return;}
    const rows:PoseRow[][]=parts.map(()=>[]),done=parts.map(()=>0),workers:Worker[]=[];
    let left=parts.length,timer:ReturnType<typeof setTimeout>;
    const finish=(error?:Error)=>{clearTimeout(timer);signal.removeEventListener("abort",abort);for(const w of workers)w.terminate();if(error)reject(error);else resolve(rows);};
    const abort=()=>finish(new DOMException("Canceled","AbortError"));
    const reset=()=>{clearTimeout(timer);timer=setTimeout(()=>finish(new Error("Pose analysis stalled. Try a shorter H.264 clip or a desktop browser.")),60000);};
    signal.addEventListener("abort",abort,{once:true});reset();
    parts.forEach((part,i)=>{
      const worker=new Worker(new URL("./pose-worker.ts",import.meta.url),{type:"module"});
      workers.push(worker);
      worker.onmessage=({data})=>{
        reset();
        if(data.error){finish(new Error(data.error));return;}
        if(!data.rows)return;
        for(const row of data.rows as PoseRow[])rows[i].push(row);
        done[i]=data.done;progress(done.reduce((a,b)=>a+b,0));
        if(data.result){worker.terminate();if(--left===0)finish();}
      };
      worker.onerror=event=>finish(new Error(event.message||"The pose worker could not start. Try Chrome or Edge."));
      worker.postMessage({file,part});
    });
  });
}

export type PoseAt={frames:{t:number;people:{wrists:{x:number;y:number;visibility:number}[];torso:number}[]}[]};
/** Wrist positions at the given video timestamps (0-1 display coordinates). Runs locally in a worker. */
export function posesAt(file:File,timestamps:number[],signal:AbortSignal):Promise<PoseAt>{
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(new DOMException("Canceled","AbortError"));return;}
    const worker=new Worker(new URL("./pose-worker.ts",import.meta.url),{type:"module"});
    const timer=setTimeout(()=>finish(undefined,new Error("Pose check stalled.")),60000);
    const finish=(result?:PoseAt,error?:Error)=>{clearTimeout(timer);signal.removeEventListener("abort",abort);worker.terminate();if(error)reject(error);else resolve(result!);};
    const abort=()=>finish(undefined,new DOMException("Canceled","AbortError"));
    worker.onmessage=({data})=>{if(data.error)finish(undefined,new Error(data.error));else if(data.result)finish(data.result);};
    worker.onerror=event=>finish(undefined,new Error(event.message||"The pose worker could not start."));
    signal.addEventListener("abort",abort,{once:true});worker.postMessage({file,at:timestamps});
  });
}
