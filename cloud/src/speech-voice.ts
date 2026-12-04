import { Identity, Input, Repository } from './model';
import { identityUserId } from './identity';
import { recipeAuth } from './recipe-access';
import { recipeFail, recipeText } from './recipe-core';
export interface VoiceProvider { configured:boolean; transcribe(audio:string,format:string,language?:'zh'|'en'|'mixed'):Promise<{text:string;durationMs:number}>; synthesize(text:string,language?:'zh'|'en'|'mixed',speed?:'normal'|'slow'):Promise<string> }
export function createSpeechVoice(repo:Repository,options:{provider:VoiceProvider;now?:()=>number}) {
  const now=options.now||Date.now;
  async function handle(input:Input,identity:Identity):Promise<{text:string;durationMs:number}|{audio:string}> {
    const userId=identityUserId(identity);
    if(!userId)return recipeFail('UNAUTHENTICATED','请重新登录');
    const familyId=recipeText(input.expectedFamilyId,120), action=recipeText(input.action,40);
    if(!['voice.transcribe','voice.synthesize'].includes(action))return recipeFail('INVALID_ACTION','语音操作无效');
    if(Object.keys(input).some(key=>!['action','expectedFamilyId','audio','format','text','language','speed'].includes(key)))return recipeFail('INVALID_INPUT','语音请求字段无效');
    const language=input.language===undefined?'zh':input.language;
    if(language!=='zh'&&language!=='en'&&language!=='mixed')return recipeFail('INVALID_INPUT','语音语言无效');
    const speed=input.speed===undefined?'normal':input.speed;
    if(speed!=='normal'&&speed!=='slow')return recipeFail('INVALID_INPUT','语速设置无效');
    if(!options.provider.configured)return recipeFail('VOICE_NOT_CONFIGURED','语音服务尚未配置');
    await repo.transaction(async unit=>{
      const scope=await recipeAuth(unit,userId,familyId,now,identity);
      const day=new Date(now()+8*3600000).toISOString().slice(0,10),used=scope.user.speechVoiceDay===day?(scope.user.speechVoiceCalls||0):0;
      if(used>=300)return recipeFail('RATE_LIMITED','今天的语音练习次数已用完');
      await unit.put('users',{...scope.user,speechVoiceDay:day,speechVoiceCalls:used+1,updatedAt:now()});
    });
    let result:{text:string;durationMs:number}|{audio:string};
    if(action==='voice.transcribe') {
      const audio=recipeText(input.audio,700000), format=recipeText(input.format,16);
      if(!['mp3','wav','aac','m4a','ogg-opus','pcm'].includes(format)||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(audio)||Buffer.from(audio,'base64').length>512*1024)return recipeFail('INVALID_INPUT','录音格式或大小不支持');
      const transcript=await options.provider.transcribe(audio,format,language);
      result={text:recipeText(transcript.text,8000,true),durationMs:Number.isFinite(transcript.durationMs)?transcript.durationMs:0};
    } else {
      const text=recipeText(input.text,150);
      result={audio:await options.provider.synthesize(text,language,speed)};
    }
    await repo.transaction(unit=>recipeAuth(unit,userId,familyId,now,identity));
    return result;
  }
  return {handle};
}
