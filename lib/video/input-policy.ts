export const MAX_INPUT_BYTES=1024**3;
/** Desktop Chrome/Edge read only the sound and the selected clips, so file size barely matters there. */
export const MAX_LARGE_INPUT_BYTES=64*1024**3;
export const MAX_INPUT_SECONDS=7200;
export const INPUT_GUIDANCE="Limits: up to 64 GB and 2 hours in Chrome or Edge on a computer; 1 GB on phones and other browsers. For longer sessions, split the recording first.";
/** Large-file mode: a desktop browser with WebCodecs (Chrome, Edge). Phones keep the 1 GB limit. */
export function largeFilesSupported():boolean{
 if(typeof window==="undefined"||!("AudioDecoder" in window)||!("VideoDecoder" in window))return false;
 const touch=typeof matchMedia==="function"&&matchMedia("(pointer: coarse)").matches&&navigator.maxTouchPoints>0;
 return !touch;
}
export const NO_AUDIO_MESSAGE="This video has no audio track, so sounds cannot be detected. Choose a recording with sound, or add clips manually using the original recording controls.";
export const PLAYBACK_MESSAGE="This browser cannot play the original video (some iPhone HEVC/MOV recordings need codec support). Sound analysis may still work: choose Exact 720p, then Create highlights, to make an H.264 copy you can play. If that also fails, convert the recording to H.264 MP4 on your device.";
export class RecordingInputError extends Error{
 code:"size"|"duration"|"video"|"no-audio";
 constructor(code:"size"|"duration"|"video"|"no-audio",message:string){super(message);this.code=code;this.name="RecordingInputError";}
}
export function validateRecording(size:number,duration?:number,large=largeFilesSupported()){
 if(!Number.isFinite(size)||size<=0)throw new RecordingInputError("size","This video is empty or unreadable. Choose another recording.");
 if(large&&size>MAX_LARGE_INPUT_BYTES)throw new RecordingInputError("size","This recording is larger than 64 GB. Split it into shorter sessions and try again. Nothing has been uploaded.");
 if(!large&&size>MAX_INPUT_BYTES)throw new RecordingInputError("size","This recording is larger than 1 GB, the limit on this device. Open it in Chrome or Edge on a computer (up to 64 GB), or trim it first. Nothing has been uploaded.");
 if(duration!==undefined&&(!Number.isFinite(duration)||duration<=0))throw new RecordingInputError("duration","The video duration could not be read. Re-save it as an H.264 MP4 on your device and try again.");
 if(duration!==undefined&&duration>MAX_INPUT_SECONDS)throw new RecordingInputError("duration","This recording is longer than the 2-hour safety limit. Trim it into shorter sessions on your device and try again.");
}
