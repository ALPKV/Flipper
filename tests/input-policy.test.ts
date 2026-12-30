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
test("a phone with WebCodecs takes a full-size 20-minute session; an old browser keeps the 1 GB limit",()=>{
 const g=globalThis as {window?:unknown};
 try{
  g.window={AudioDecoder:class{},VideoDecoder:class{},matchMedia:()=>({matches:true})};
  assert.equal(largeFilesSupported(),true);
  assert.doesNotThrow(()=>validateRecording(2.6e9,1200));
  g.window={VideoDecoder:class{}};
  assert.throws(()=>validateRecording(2.6e9,1200),/1 GB/);
 }finally{delete g.window;}
});
test("silent recording and unsupported playback have actionable, separate guidance",()=>{
 const error=new RecordingInputError("no-audio",NO_AUDIO_MESSAGE);
 assert.equal(error.code,"no-audio");assert.match(error.message,/manually/i);
 assert.match(PLAYBACK_MESSAGE,/H.264/);assert.match(PLAYBACK_MESSAGE,/Create highlights/);
});

test("720p export size fits the frame without upscaling", async () => {
  const { fit720 } = await import("../lib/video/hw-export.ts");
  assert.deepEqual(fit720(3840, 2160), { w: 1280, h: 720 });
  assert.deepEqual(fit720(2160, 3840), { w: 720, h: 1280 });
  assert.deepEqual(fit720(640, 360), { w: 640, h: 360 });
  assert.deepEqual(fit720(1920, 1440), { w: 960, h: 720 });
});

test("a beat slot samples every 30 fps frame and holds the edges", async () => {
  const { slotTimes } = await import("../lib/video/hw-export.ts");
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) <= 1e-3 + 1e-9, `${a} vs ${b}`);
  const plain = slotTimes({ start: 5, end: 7 }, 60);
  assert.equal(plain.length, 60); near(plain[0], 5); near(plain[59], 5 + 59 / 30);
  // Hit 0.5 s into the recording, centred in a 2 s slot: half a second is held on the first frame.
  const early = slotTimes({ start: 0, end: 1.5, padBefore: 0.5 }, 60, 0.02);
  assert.equal(early[0], 0.02); assert.equal(early[14], 0.02); near(early[30], 0.5);
});

test("beat export refuses mismatched frame counts instead of dropping a clip", async () => {
  const { exportHardware } = await import("../lib/video/hw-export.ts");
  const bad = (clips: { start: number; end: number }[], frameCounts: number[]) =>
    assert.rejects(exportHardware(null as never, clips, null as never, undefined, undefined, { frameCounts }), /Invalid beat timing/);
  await bad([{ start: 0, end: 1 }], []);
  await bad([{ start: 0, end: 1 }, { start: 3, end: 3 }], [30, 30]);
  await bad([{ start: 0, end: 1 }], [1.5]);
});
