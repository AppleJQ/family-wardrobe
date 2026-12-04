import { localPath, readBase64, writeBase64 } from './files';

const MAX_RECORDING_DURATION_MS = 60_000;
const H5_UPLOAD_CHUNK_SECONDS = 15;

export interface RecordedAudio { chunks:string[]; format:'wav'|'mp3' }
export interface ActiveRecording { result:Promise<RecordedAudio>; stop:()=>void }
let currentPlayback:{stop:()=>void}|null=null;
let playbackGeneration=0;
export function stopSpeechPlayback(){playbackGeneration++;currentPlayback?.stop();}
// #ifndef H5
let activeResult:{resolve:(value:RecordedAudio)=>void;reject:(reason:unknown)=>void}|null=null;
let recorder:ReturnType<typeof uni.getRecorderManager>|null=null;
const nativePathsKey='family-home-speech-temporary-files';
async function removeTemp(path:string):Promise<void>{
  // #ifdef MP-WEIXIN
  await new Promise<void>((resolve,reject)=>wx.getFileSystemManager().unlink({filePath:path,success:()=>resolve(),fail:error=>/no such file|not exist/i.test(error.errMsg)?resolve():reject(error)}));return;
  // #endif
  // #ifdef APP-HARMONY
  await new Promise<void>((resolve,reject)=>uni.getFileSystemManager().unlink({filePath:path,success:()=>resolve(),fail:error=>/no such file|not exist/i.test(error.errMsg)?resolve():reject(error)}));return;
  // #endif
  // #ifdef APP-PLUS
  await new Promise<void>((resolve,reject)=>plus.io.resolveLocalFileSystemURL(path,entry=>entry.remove(()=>resolve(),reject),error=>error.code===1?resolve():reject(error)));return;
  // #endif
}
async function trackTemp(path:string,add:boolean){
  const current=uni.getStorageSync(nativePathsKey);const paths=Array.isArray(current)?current.filter((item):item is string=>typeof item==='string'):[];
  if(add&&!paths.includes(path)){paths.push(path);uni.setStorageSync(nativePathsKey,paths);}
  if(!add){await removeTemp(path);uni.setStorageSync(nativePathsKey,paths.filter(item=>item!==path));}
}
function isPlaybackTemp(path:string):boolean{return /(?:^|[\\/])speech-playback-[^\\/]+\.mp3$/i.test(path);}
async function cleanupTemps(){
  const current=uni.getStorageSync(nativePathsKey);if(!Array.isArray(current))return;
  const remaining:string[]=[];
  for(const path of current){
    if(typeof path!=='string'||!isPlaybackTemp(path))continue;
    try{await trackTemp(path,false);}catch{remaining.push(path);}
  }
  uni.setStorageSync(nativePathsKey,remaining);
  if(remaining.length)throw new Error('上次录音文件清理失败，请稍后重试。');
}
function recordingError(reason:unknown):Error {
  const detail=reason&&typeof reason==='object'?reason as {errMsg?:unknown;message?:unknown}:{};
  const message=typeof detail.errMsg==='string'?detail.errMsg:typeof detail.message==='string'?detail.message:'';
  if(message)console.warn('SPEECH_RECORDING_START_FAILURE',message.slice(0,200));
  if(/api scope is not declared in the privacy agreement/i.test(message))return new Error('小程序隐私指引尚未声明录音，请联系管理员补充后重试。');
  if(/auth deny|auth denied|permission denied|authorize.*fail/i.test(message))return new Error('未获得麦克风权限，请在设置中开启录音权限后重试。');
  if(/notfounderror|not found/i.test(message))return new Error('未检测到可用麦克风，请检查设备录音输入后重试。');
  return new Error('录音启动失败，请稍后重试。');
}
function nativeRecorder() {
  if(recorder)return recorder;
  recorder=uni.getRecorderManager();
  recorder.onStop(async event=>{
    const pending=activeResult;activeResult=null;
    try { const audio=await readBase64(event.tempFilePath);pending?.resolve({chunks:[audio],format:'mp3'}); }
    catch(error){pending?.reject(error);}
  });
  recorder.onError(error=>{const pending=activeResult;activeResult=null;pending?.reject(recordingError(error));});
  return recorder;
}
// #endif

// Recordings stay in temporary files or memory and are removed after reading.
export async function startSpeechRecording():Promise<ActiveRecording> {
  // #ifdef H5
  {
  if(!navigator.mediaDevices?.getUserMedia)throw new Error('当前浏览器无法使用麦克风');
  const stream=await navigator.mediaDevices.getUserMedia({audio:true});
  const context=new AudioContext();
  const source=context.createMediaStreamSource(stream), processor=context.createScriptProcessor(4096,1,1);
  const parts:Float32Array[]=[]; let stopped=false;
  processor.onaudioprocess=event=>parts.push(new Float32Array(event.inputBuffer.getChannelData(0)));
  const silent=context.createGain();silent.gain.value=0;source.connect(processor);processor.connect(silent);silent.connect(context.destination);
  let resolveResult:(value:RecordedAudio)=>void=()=>{};
  const result=new Promise<RecordedAudio>(resolve=>{resolveResult=resolve;});
  const stop=()=>{
    if(stopped)return;stopped=true;clearTimeout(timer);processor.disconnect();silent.disconnect();source.disconnect();stream.getTracks().forEach(track=>track.stop());
    const sampleRate=context.sampleRate;void context.close();
    const count=parts.reduce((sum,part)=>sum+part.length,0),all=new Float32Array(count);let position=0;
    for(const part of parts){all.set(part,position);position+=part.length;}
    // Split into short WAVs to stay below the HTTP gateway body limit.
    const chunks:string[]=[];const inputChunk=Math.floor(sampleRate*H5_UPLOAD_CHUNK_SECONDS);
    for(let offset=0;offset<all.length;offset+=inputChunk){
      const end=Math.min(all.length,offset+inputChunk),samples=Math.floor((end-offset)*16000/sampleRate),buffer=new ArrayBuffer(44+samples*2),view=new DataView(buffer);
      const str=(at:number,value:string)=>{for(let i=0;i<value.length;i++)view.setUint8(at+i,value.charCodeAt(i));};
      str(0,'RIFF');view.setUint32(4,36+samples*2,true);str(8,'WAVE');str(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);str(36,'data');view.setUint32(40,samples*2,true);
      for(let i=0;i<samples;i++){const sample=Math.max(-1,Math.min(1,all[offset+Math.floor(i*sampleRate/16000)]||0));view.setInt16(44+i*2,sample<0?sample*32768:sample*32767,true);}
      if(samples)chunks.push(uni.arrayBufferToBase64(buffer));
    }
    resolveResult({chunks,format:'wav'});
  };
  const timer=setTimeout(stop,MAX_RECORDING_DURATION_MS);
  return {result,stop};
  }
  // #endif
  // #ifndef H5
  if(activeResult)throw new Error('录音正在进行');
  try{await cleanupTemps();}catch{throw new Error('上次录音文件清理失败，请稍后重试。');}
  let manager:ReturnType<typeof uni.getRecorderManager>;
  try{manager=nativeRecorder();}catch(error){throw recordingError(error);}
  const result=new Promise<RecordedAudio>((resolve,reject)=>{activeResult={resolve,reject};});
  // WeChat requires 24–96 kbps at a 16 kHz sample rate.
  try{manager.start({duration:MAX_RECORDING_DURATION_MS,sampleRate:16000,numberOfChannels:1,encodeBitRate:48000,format:'mp3'});}
  catch(error){activeResult=null;throw recordingError(error);}
  return {result,stop:()=>manager.stop()};
  // #endif
}

export async function playSpeechAudio(base64:string):Promise<void> {
  stopSpeechPlayback();const generation=playbackGeneration;
  const audio=uni.createInnerAudioContext();let path='';let playback:{stop:()=>void}|null=null;
  // #ifdef H5
  path=`data:audio/mpeg;base64,${base64}`;
  // #endif
  // #ifndef H5
  await cleanupTemps();
  path=localPath(`speech-playback-${Date.now()}-${Math.random().toString(36).slice(2)}.mp3`);
  await trackTemp(path,true);
  // #endif
  try {
    // #ifndef H5
    await writeBase64(path,base64);
    // #endif
    if(generation!==playbackGeneration)return;
    await new Promise<void>((resolve,reject)=>{
      playback={stop:()=>{audio.stop();resolve();}};currentPlayback=playback;
      audio.onEnded(resolve);audio.onError(()=>reject(new Error('语音播放失败')));audio.src=path;audio.play();
    });
  }
  finally { audio.destroy();
    if(currentPlayback===playback)currentPlayback=null;
    // #ifndef H5
    if(path)await trackTemp(path,false);
    // #endif
  }
}
