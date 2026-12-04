import { createHash, createHmac, randomUUID } from 'node:crypto';
import { VoiceProvider } from './speech-voice';
import { BusinessError } from './service';

interface Credentials { secretId:string; secretKey:string; token?:string }
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const hmac=(key:string|Buffer,value:string)=>createHmac('sha256',key).update(value).digest();
export function createTencentVoice(options:{credentials:()=>Credentials;fetchImpl?:typeof fetch;now?:()=>number}):VoiceProvider {
  const fetchImpl=options.fetchImpl||fetch,now=options.now||Date.now;
  async function request(service:'asr'|'tts',action:string,version:string,payload:Record<string,unknown>):Promise<Record<string,unknown>> {
    const credential=options.credentials();
    if(!credential.secretId||!credential.secretKey)throw new BusinessError('VOICE_NOT_CONFIGURED','语音服务尚未配置');
    const timestamp=Math.floor(now()/1000),date=new Date(timestamp*1000).toISOString().slice(0,10),host=`${service}.tencentcloudapi.com`;
    const body=JSON.stringify(payload),contentType='application/json; charset=utf-8',signedHeaders='content-type;host';
    const canonical=`POST\n/\n\ncontent-type:${contentType}\nhost:${host}\n\n${signedHeaders}\n${digest(body)}`;
    const scope=`${date}/${service}/tc3_request`,toSign=`TC3-HMAC-SHA256\n${timestamp}\n${scope}\n${digest(canonical)}`;
    const key=hmac(hmac(hmac(`TC3${credential.secretKey}`,date),service),'tc3_request');
    const signature=createHmac('sha256',key).update(toSign).digest('hex');
    const headers:Record<string,string>={'Content-Type':contentType,'X-TC-Action':action,'X-TC-Version':version,'X-TC-Timestamp':String(timestamp),Authorization:`TC3-HMAC-SHA256 Credential=${credential.secretId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`};
    if(credential.token)headers['X-TC-Token']=credential.token;
    let response:Response;
    try { response=await fetchImpl(`https://${host}/`,{method:'POST',headers,body,signal:AbortSignal.timeout(20000),redirect:'error'}); }
    catch { console.error('SPEECH_VOICE_NETWORK_ERROR',service);throw new BusinessError('VOICE_UNAVAILABLE','语音服务暂不可用，请稍后重试'); }
    if(!response.ok){console.error('SPEECH_VOICE_HTTP_ERROR',service,response.status);throw new BusinessError('VOICE_UNAVAILABLE','语音服务暂不可用，请稍后重试');}
    const json=await response.json() as {Response?:Record<string,unknown>};
    if(!json.Response||json.Response.Error){
      const error=json.Response?.Error as {Code?:unknown}|undefined;
      const code=typeof error?.Code==='string'&&/^[a-zA-Z0-9.]{1,100}$/.test(error.Code)?error.Code:'UNKNOWN';
      console.error('SPEECH_VOICE_UPSTREAM_ERROR',service,code);
      throw new BusinessError('VOICE_UNAVAILABLE','语音服务暂不可用，请稍后重试');
    }
    return json.Response;
  }
  return {
    get configured(){const c=options.credentials();return Boolean(c.secretId&&c.secretKey);},
    async transcribe(audio,format,language='zh'){
      const engine=language==='en'?'16k_en':language==='mixed'?'16k_zh-PY':'16k_zh';
      const value=await request('asr','SentenceRecognition','2019-06-14',{EngSerViceType:engine,SourceType:1,VoiceFormat:format,Data:audio,DataLen:Buffer.from(audio,'base64').length});
      if(typeof value.Result!=='string')throw new BusinessError('VOICE_INVALID_RESPONSE','语音识别结果无效');
      return {text:value.Result,durationMs:typeof value.AudioDuration==='number'?value.AudioDuration:0};
    },
    async synthesize(text,language='zh',speed='normal'){
      const english=language==='en'||language==='mixed'&&/[A-Za-z]/.test(text)&&!/[\u4e00-\u9fff]/.test(text);
      const value=await request('tts','TextToVoice','2019-08-23',{Text:text,SessionId:randomUUID(),ModelType:1,VoiceType:english?101050:1001,PrimaryLanguage:english?2:1,Speed:speed==='slow'?-1:0,SampleRate:16000,Codec:'mp3'});
      if(typeof value.Audio!=='string'||value.Audio.length>700000||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.Audio))throw new BusinessError('VOICE_INVALID_RESPONSE','语音播放暂不可用');
      return value.Audio;
    },
  };
}
