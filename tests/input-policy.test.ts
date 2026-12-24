import assert from "node:assert/strict";
import {test} from "node:test";
import {validateRecording,MAX_LARGE_INPUT_BYTES,largeFilesSupported,MAX_INPUT_BYTES,MAX_INPUT_SECONDS,RecordingInputError,NO_AUDIO_MESSAGE,PLAYBACK_MESSAGE} from "../lib/video/input-policy.ts";
test("file size and duration are bounded before allocating decoded audio",()=>{
 assert.doesNotThrow(()=>validateRecording(MAX_INPUT_BYTES,MAX_INPUT_SECONDS));
 for(const size of [0,NaN,Infinity,MAX_INPUT_BYTES+1])assert.throws(()=>validateRecording(size),RecordingInputError);
 for(const duration of [0,NaN,Infinity,MAX_INPUT_SECONDS+1])assert.throws(()=>validateRecording(100,duration),RecordingInputError);
 assert.throws(()=>validateRecording(MAX_INPUT_BYTES+1),/Chrome or Edge|trim/i);
 // Large-file mode (desktop Chrome/Edge) lifts the size limit, not the duration limit.
 assert.equal(largeFilesSupported(),false); // Node has no WebCodecs/window
 assert.doesNotThrow(()=>validateRecording(10*1024**3,3600,true));
 assert.throws(()=>validateRecording(MAX_LARGE_INPUT_BYTES+1,3600,true),/64 GB/);
 assert.throws(()=>validateRecording(10*1024**3,MAX_INPUT_SECONDS+1,true),/shorter sessions/i);
 assert.throws(()=>validateRecording(100,MAX_INPUT_SECONDS+1),/shorter sessions/i);
});
test("silent recording and unsupported playback have actionable, separate guidance",()=>{
 const error=new RecordingInputError("no-audio",NO_AUDIO_MESSAGE);
 assert.equal(error.code,"no-audio");assert.match(error.message,/manually/i);
 assert.match(PLAYBACK_MESSAGE,/H.264/);assert.match(PLAYBACK_MESSAGE,/Prepare preview/);
});

test("720p export size fits the frame without upscaling", async () => {
  const { fit720 } = await import("../lib/video/hw-export.ts");
  assert.deepEqual(fit720(3840, 2160), { w: 1280, h: 720 });
  assert.deepEqual(fit720(2160, 3840), { w: 720, h: 1280 });
  assert.deepEqual(fit720(640, 360), { w: 640, h: 360 });
  assert.deepEqual(fit720(1920, 1440), { w: 960, h: 720 });
});

test("preview size is at most 480p in either orientation, without upscaling", async () => {
  const { fit480 } = await import("../lib/video/hw-export.ts");
  assert.deepEqual(fit480(1920, 1080), { w: 854, h: 480 });
  assert.deepEqual(fit480(1080, 1920), { w: 480, h: 854 });
  assert.deepEqual(fit480(640, 360), { w: 640, h: 360 });
});
