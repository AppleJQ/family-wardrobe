import { call } from './cloud';
import type { SpeechEntry, SpeechWrite, SpeechAiResult } from '../../../../cloud/src/speech-model';
export type { SpeechEntry, SpeechWrite, SpeechAiResult } from '../../../../cloud/src/speech-model';
const scoped=<T>(familyId:string,action:string,data:Record<string,unknown>={})=>call<T>('speech',action,{...data,expectedFamilyId:familyId});
export const speechApi={
  list:(familyId:string,cursor='')=>scoped<{items:SpeechEntry[];cursor:string}>(familyId,'list',{cursor,limit:100}),
  get:(familyId:string,entryId:string)=>scoped<SpeechEntry>(familyId,'get',{entryId}),
  create:(familyId:string,entry:SpeechWrite,requestId:string)=>scoped<SpeechEntry>(familyId,'create',{entry,requestId}),
  update:(familyId:string,entryId:string,version:number,patch:Partial<SpeechWrite>)=>scoped<SpeechEntry>(familyId,'update',{entryId,version,patch}),
  remove:(familyId:string,entryId:string,version:number)=>scoped<SpeechEntry>(familyId,'delete',{entryId,version}),
  ai:(familyId:string,action:'ai.word'|'ai.script'|'ai.reply'|'ai.feedback',text:string,requestId:string)=>scoped<SpeechAiResult>(familyId,action,{text,requestId}),
  aiGet:(familyId:string,requestId:string)=>scoped<SpeechAiResult>(familyId,'ai.get',{requestId}),
  transcribe:(familyId:string,audio:string,format:string,language:'zh'|'en'|'mixed'='zh')=>scoped<{text:string;durationMs:number}>(familyId,'voice.transcribe',{audio,format,language}),
  synthesize:(familyId:string,text:string,language:'zh'|'en'|'mixed'='zh',speed:'normal'|'slow'='normal')=>scoped<{audio:string}>(familyId,'voice.synthesize',{text,language,speed}),
};
