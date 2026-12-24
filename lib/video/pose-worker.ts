import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import { ALL_FORMATS, BlobSource, CanvasSink, Input } from "mediabunny";
import type { PosePart, PoseRow } from "./pose-scan";

const scope=self as unknown as { onmessage: ((event:MessageEvent)=>void)|null; postMessage:(v:unknown)=>void; location:Location };
const WARM_UP=12;
// The tracker refuses negative times, and a trimmed video's first shown frame can start just before 0.
const clock=(t:number)=>(t+1)*1000;
scope.onmessage=async ({data}:{data:{file:File;part?:PosePart;at?:number[]}})=> {
  let detector:PoseLandmarker|undefined;
  const input=new Input({formats:ALL_FORMATS,source:new BlobSource(data.file)});
  try {
    scope.postMessage({phase:"Loading pose model",progress:0});
    const root=scope.location.origin;
    const files=await FilesetResolver.forVisionTasks(`${root}/vendor/mediapipe`);
    detector=await PoseLandmarker.createFromOptions(files,{
      baseOptions:{modelAssetPath:`${root}/models/pose_landmarker_lite.task`,delegate:"CPU"},
      canvas:new OffscreenCanvas(256,256),runningMode:"VIDEO",numPoses:3,
      minPoseDetectionConfidence:.5,minPosePresenceConfidence:.5,minTrackingConfidence:.5,
    });
    const track=await input.getPrimaryVideoTrack();
    if (!track || !await track.canDecode()) throw new Error("Pose analysis needs a browser-supported video codec. Try an H.264 MP4.");
    if(data.at){
      // Wrists at specific frames (Speed Check release confirmation). Coordinates are 0-1 of the display frame.
      const scale=Math.min(1,720/Math.max(track.displayWidth,track.displayHeight));
      const sink=new CanvasSink(track,{width:Math.round(track.displayWidth*scale),height:Math.round(track.displayHeight*scale),fit:"fill",poolSize:1});
      const frames:{t:number;people:{wrists:{x:number;y:number;visibility:number}[];torso:number}[]}[]=[];
      let last=-Infinity;
      for await(const frame of sink.canvasesAtTimestamps([...data.at].sort((a,b)=>a-b))){
        if(!frame)continue;
        const ts=Math.max(clock(frame.timestamp),last+1);last=ts;
        const result=detector.detectForVideo(frame.canvas,ts);
        frames.push({t:frame.timestamp,people:result.landmarks.map(l=>({
          wrists:[15,16].map(i=>({x:l[i].x,y:l[i].y,visibility:l[i].visibility??0})),
          torso:Math.hypot((l[11].x+l[12].x)/2-(l[23].x+l[24].x)/2,(l[11].y+l[12].y)/2-(l[23].y+l[24].y)/2)}))});
      }
      scope.postMessage({result:{frames}});
      return;
    }
    const part=data.part!;
    const scale=Math.min(1,720/Math.max(track.displayWidth,track.displayHeight));
    const sink=new CanvasSink(track,{width:Math.round(track.displayWidth*scale),height:Math.round(track.displayHeight*scale),fit:"fill",poolSize:1});
    // A few frames before this part are tracked but not reported, so bodies are already being
    // followed at its first frame, as if one worker had scanned the whole video.
    const begin=Math.max(0,part.from-WARM_UP);
    const timestamps=(function*(){for(let k=begin;k<part.to;k++)yield part.start+k*part.step;})();
    let last=-Infinity,k=begin-1,rows:PoseRow[]=[];
    for await(const frame of sink.canvasesAtTimestamps(timestamps)) {
      k++;
      if (!frame || frame.timestamp<=last) continue;
      last=frame.timestamp;
      const result=detector.detectForVideo(frame.canvas,clock(last));
      if(k<part.from)continue;
      rows.push({t:last,people:Float32Array.from(result.landmarks.flatMap(l=>
        [11,12,13,14,15,16,23,24].flatMap(i=>[l[i].x,l[i].y,l[i].visibility??0])))});
      if(rows.length===8){scope.postMessage({rows,done:k+1-part.from});rows=[];}
    }
    scope.postMessage({rows,done:part.to-part.from,result:true});
  }catch(error){scope.postMessage({error:error instanceof Error?error.message:"Pose analysis failed."});}
  finally{detector?.close();input.dispose();}
};
