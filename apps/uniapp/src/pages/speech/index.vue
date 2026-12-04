<script setup lang="ts">
import { computed, reactive } from 'vue';
import { onShow, onHide, onUnload, onBackPress } from '@dcloudio/uni-app';
import { call, type FamilySnapshot } from '../../services/cloud';
import { storageScope, onSessionChanged } from '../../services/session';
import { speechApi, type SpeechAiResult, type SpeechEntry } from '../../services/speech';
import { startSpeechRecording, playSpeechAudio, stopSpeechPlayback, type ActiveRecording } from '../../platform/speech-audio';
import { isWechat, platform } from '../../platform/runtime';
import { APP_ROUTES } from '../../config/app';
import { commonScenarios, filterScenarioCategories, scenarioCategories } from './scenarios';

type Page='home'|'word'|'script'|'scenario'|'dialog'|'read'|'feedback'|'records'|'edit';
type Message={role:'ai'|'user';content:string};
const s=reactive({page:'home' as Page,familyId:'',owner:'',entries:[] as SpeechEntry[],loading:false,syncing:false,syncError:'',syncCursor:'',busy:false,error:'',word:'',dailyWord:'',duration:'1',style:'自然真诚',audience:'',scriptTitle:'',scriptBody:'',favorite:false,scenario:'',scenarioQuery:'',scenarioCategory:'日常沟通',mode:'text' as 'text'|'voice',messages:[] as Message[],input:'',feedback:'',selected:null as SpeechEntry|null,editTitle:'',editBody:'',recording:false,privacyRequired:false,privacyContractName:'隐私保护指引',pending:null as {action:'ai.word'|'ai.script'|'ai.reply'|'ai.feedback';text:string;requestId:string}|null});
const visibleScenarioCategories=computed(()=>filterScenarioCategories(s.scenarioQuery,s.scenarioCategory));
const pageHistory:Page[]=[];
function showPage(next:Page,replace=false){
  if(next===s.page)return;
  const previous=pageHistory.lastIndexOf(next);
  if(next==='home')pageHistory.length=0;
  else if(replace&&previous>=0)pageHistory.splice(previous);
  else if(!replace)pageHistory.push(s.page);
  s.page=next;
}
const statusBarHeight=platform.getWindowInfo().statusBarHeight;
const topInsetStyle=statusBarHeight>0?{paddingTop:`${statusBarHeight}px`}:{};
const history=computed(()=>s.messages.map(m=>`${m.role==='ai'?'对方':'我'}：${m.content}`).join('\n'));
let active:ActiveRecording|null=null,epoch=0,disposed=false;
type SpeechSync={owner:string;family:string;token:number;changed:Map<string,SpeechEntry>;deleted:Set<string>};
let speechSync:SpeechSync|null=null;
const unsubscribe=onSessionChanged(()=>{epoch++;stopSpeechPlayback();if(active){active.stop();active=null;}s.busy=false;s.recording=false;clear();});
const requestId=()=>`${Date.now().toString(36)}${Math.random().toString(36).slice(2,14)}`;
const today=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
const wordKey=(owner:string,family:string)=>`speech-word/${owner}/${family}/${today()}`;
const still=(owner:string,family:string,token:number)=>!disposed&&token===epoch&&storageScope()===owner&&s.familyId===family;
function message(error:unknown){s.error=error instanceof Error?error.message:'操作失败，请稍后重试';}
function clear(){speechSync=null;s.familyId='';s.entries=[];s.syncing=false;s.syncError='';s.syncCursor='';s.scriptTitle='';s.scriptBody='';s.messages=[];s.input='';s.feedback='';s.selected=null;s.pending=null;pendingSave=null;s.word='';s.dailyWord='';s.scenario='';s.privacyRequired=false;showPage('home');}
async function refresh(){
  speechSync=null;const token=++epoch,owner=storageScope();s.loading=true;s.syncing=false;s.syncError='';s.syncCursor='';s.error='';
  if(s.owner&&s.owner!==owner)clear();
  try{
    const snapshot=await call<FamilySnapshot>('bootstrapUser','bootstrap');
    if(disposed||token!==epoch||owner!==storageScope())return;
    const family=snapshot.family?.id||'';
    if(!family){clear();s.error='请先创建或加入家庭';return;}
    if(s.familyId&&s.familyId!==family)clear();s.familyId=family;s.owner=owner;
    const firstPage=await speechApi.list(family,'');if(!still(owner,family,token))return;
    s.entries=firstPage.items;s.owner=owner;s.syncCursor=firstPage.cursor||'';s.syncing=!!firstPage.cursor;
    speechSync=firstPage.cursor?{owner,family,token,changed:new Map(),deleted:new Set()}:null;
    const stored=uni.getStorageSync(wordKey(owner,family));s.dailyWord=typeof stored==='string'?stored:'';
    s.loading=false;
    if(firstPage.cursor)void syncSpeechPages(owner,family,token,firstPage.cursor);
  }catch(error){if(token===epoch){clear();message(error);}}
  finally{if(token===epoch)s.loading=false;}
}
function mergeSpeechPage(items:SpeechEntry[],sync:SpeechSync){
  const merged=new Map(s.entries.filter(entry=>!sync.deleted.has(entry.id)).map(entry=>[entry.id,entry] as const));
  for(const entry of items){
    if(sync.deleted.has(entry.id))continue;
    const local=sync.changed.get(entry.id);
    if(local)merged.set(entry.id,local);
    else if(!merged.has(entry.id))merged.set(entry.id,entry);
  }
  for(const [id,entry] of sync.changed)if(!sync.deleted.has(id))merged.set(id,entry);
  s.entries=Array.from(merged.values());
}
async function syncSpeechPages(owner:string,family:string,token:number,cursor:string){
  const sync=speechSync;if(!sync||sync.owner!==owner||sync.family!==family||sync.token!==token||!still(owner,family,token))return;
  s.syncing=true;s.syncError='';
  while(cursor){
    const requestCursor=cursor;
    try{
      const page=await speechApi.list(family,requestCursor);if(!still(owner,family,token)||speechSync!==sync)return;
      mergeSpeechPage(page.items,sync);cursor=page.cursor||'';s.syncCursor=cursor;
    }catch(error){
      if(still(owner,family,token)&&speechSync===sync){s.syncing=false;s.syncCursor=requestCursor;s.syncError=error instanceof Error?error.message:'同步练习记录失败，请重试';}
      return;
    }
  }
  if(still(owner,family,token)&&speechSync===sync){s.syncing=false;s.syncCursor='';s.syncError='';speechSync=null;}
}
function retrySpeechSync(){const sync=speechSync;if(sync&&s.syncCursor)void syncSpeechPages(sync.owner,sync.family,sync.token,s.syncCursor);}
function rememberSpeechChange(entry:SpeechEntry){if(speechSync&&still(speechSync.owner,speechSync.family,speechSync.token)){speechSync.changed.set(entry.id,entry);speechSync.deleted.delete(entry.id);}}
function rememberSpeechDelete(id:string){if(speechSync&&still(speechSync.owner,speechSync.family,speechSync.token)){speechSync.deleted.add(id);speechSync.changed.delete(id);}}
async function work<T>(fn:(family:string)=>Promise<T>,done:(value:T)=>void,onError?:(error:unknown)=>void){
  if(s.busy||!s.familyId)return;s.busy=true;s.error='';const owner=storageScope(),family=s.familyId,token=epoch;
  try{const result=await fn(family);if(still(owner,family,token))done(result);}
  catch(error){if(still(owner,family,token)){onError?.(error);message(error);}}
  finally{if(still(owner,family,token))s.busy=false;}
}
async function ai(action:'ai.word'|'ai.script'|'ai.reply'|'ai.feedback',text:string,done:(value:SpeechAiResult)=>void,recheck=false){
  if(!recheck&&s.pending){s.error='上次请求结果尚未确认，请先查询原请求。';return;}
  if(!s.pending)s.pending={action,text,requestId:requestId()};
  const pending=s.pending;
  await work(async family=>recheck? speechApi.aiGet(family,pending.requestId):speechApi.ai(family,pending.action,pending.text,pending.requestId),result=>{
    if(result.status==='succeeded'){s.pending=null;done(result);}
    else if(result.status==='failed'){s.pending=null;s.error=result.error||'没有生成结果，请重试';}
    else s.error=result.error||'正在处理，请查询原请求';
  },error=>{if(['INVALID_INPUT','AI_NOT_CONFIGURED','RATE_LIMITED','REQUEST_CONFLICT','NOT_FOUND'].includes((error as {code?:string})?.code||''))s.pending=null;});
}
function finishAi(result:SpeechAiResult){
  const action=s.pending?.action;
  if(action==='ai.word'){s.dailyWord=result.title||result.content;s.word=s.dailyWord;showPage('word');try{uni.setStorageSync(wordKey(storageScope(),s.familyId),s.dailyWord);}catch{/* The recommendation can be generated again. */}}
  else if(action==='ai.script'){s.scriptTitle=result.title;s.scriptBody=result.content;s.favorite=false;showPage('script');}
  else if(action==='ai.reply'){s.messages.push({role:'ai',content:result.content});}
  else if(action==='ai.feedback'){s.feedback=result.content;showPage('feedback');}
}
// Keep the action before clearing the request; rechecks follow the same completion path.
async function runAi(action:'ai.word'|'ai.script'|'ai.reply'|'ai.feedback',text:string,recheck=false){
  const selected=recheck?s.pending?.action:action;
  let spoken='';
  await ai(action,text,result=>{s.pending={action:selected!,text:'',requestId:result.requestId};finishAi(result);s.pending=null;if(selected==='ai.reply'&&s.mode==='voice')spoken=result.content;},recheck);
  if(spoken)await speak(spoken);
}
function word(){void runAi('ai.word','');}
function generate(){if(!s.word.trim()){s.error='请先输入词汇或短语';return;}void runAi('ai.script',`词汇：${s.word}\n时长：约${s.duration}分钟\n风格：${s.style}\n听众和场合：${s.audience||'日常分享'}`);}
function startScenario(){if(s.pending){s.error='上次请求结果尚未确认，请先查询原请求。';return;}if(!s.scenario){s.error='请先选择一个场景';return;}s.messages=[];s.input='';showPage('dialog');void runAi('ai.reply',`场景：${s.scenario}。请扮演对话对象，先提出一句自然的开场。`);}
function send(){if(!s.input.trim()||s.pending||s.busy)return;const text=s.input.trim();if(history.value.length+text.length>12000){s.error='本次对话已较长，请结束练习并查看反馈。';return;}s.messages.push({role:'user',content:text});s.input='';void runAi('ai.reply',`场景：${s.scenario}\n对话记录：\n${history.value}\n请作为对话对象继续回应。`);}
async function abandonPending(){const result=await uni.showModal({title:'放弃查询原请求？',content:'原请求可能已经产生费用；重新生成会发起新的请求。',confirmText:'放弃查询'});if(result.confirm){s.pending=null;s.error='';}}
function feedback(){const text=s.page==='read'?`演讲稿：${s.scriptBody}\n朗读转写：${s.input}`:`场景：${s.scenario}\n对话：\n${history.value}`;if(s.page==='read'&&!s.input.trim()){s.error='请先朗读并完成转写';return;}void runAi('ai.feedback',text);}
async function ensureSpeechPrivacy():Promise<boolean>{
  if(!isWechat)return true;
  const privacy=await new Promise<WechatMiniprogram.GetPrivacySettingSuccessCallbackResult>((resolve,reject)=>platform.getPrivacySetting({success:resolve,fail:reject})).catch(()=>null);
  if(privacy?.needAuthorization){s.privacyRequired=true;s.privacyContractName=privacy.privacyContractName||'隐私保护指引';return false;}
  return true;
}
function agreePrivacy(){s.privacyRequired=false;void toggleRecording();}
function declinePrivacy(){s.privacyRequired=false;}
async function save(kind:'script'|'practice'){
  const entry=kind==='script'?{kind,title:s.scriptTitle,body:s.scriptBody,favorite:s.favorite}:{kind,title:s.scenario||s.scriptTitle||'朗读练习',body:`${s.page==='feedback'&&s.scenario?history.value:s.input}\n\n练习反馈：\n${s.feedback}`,favorite:false};
  const signature=JSON.stringify(entry);
  if(pendingSave&&pendingSave.signature!==signature){s.error='上次保存结果尚未确认，请先重试原内容。';return;}
  if(!pendingSave)pendingSave={signature,id:requestId()};
  await work(family=>speechApi.create(family,entry,pendingSave!.id),row=>{pendingSave=null;rememberSpeechChange(row);s.entries=[row,...s.entries.filter(v=>v.id!==row.id)];uni.showToast({title:'已保存',icon:'success'});},error=>{if(['INVALID_INPUT','REQUEST_CONFLICT'].includes((error as {code?:string}).code||''))pendingSave=null;});
}
let pendingSave:{signature:string;id:string}|null=null;
function edit(entry:SpeechEntry){s.selected=entry;s.editTitle=entry.title;s.editBody=entry.body;showPage('edit');}
async function saveEdit(){const entry=s.selected;if(!entry)return;await work(async family=>{try{return await speechApi.update(family,entry.id,entry.version,{title:s.editTitle,body:s.editBody});}catch(error){if(['NETWORK','CONFLICT'].includes((error as {code?:string}).code||'')){const current=await speechApi.get(family,entry.id);if(current.version>entry.version&&current.title===s.editTitle.trim()&&current.body===s.editBody.trim())return current;}throw error;}},row=>{rememberSpeechChange(row);s.entries=s.entries.map(v=>v.id===row.id?row:v);s.selected=row;showPage('records',true);});}
async function remove(entry:SpeechEntry){const result=await uni.showModal({title:'删除练习记录',content:`删除“${entry.title}”？家庭成员将无法再查看。`,confirmText:'删除'});if(!result.confirm)return;await work(family=>speechApi.remove(family,entry.id,entry.version),()=>{rememberSpeechDelete(entry.id);s.entries=s.entries.filter(v=>v.id!==entry.id);s.selected=null;showPage('records',true);});}
async function speak(text:string){
  const owner=storageScope(),token=epoch;
  await work(async family=>{for(let i=0;i<text.length;i+=150){if(!still(owner,family,token))return;const audio=await speechApi.synthesize(family,text.slice(i,i+150));if(!still(owner,family,token))return;await playSpeechAudio(audio.audio);}},()=>{});
}
async function toggleRecording(){
  if(s.recording){active?.stop();return;}
  if(s.busy||!s.familyId)return;
  if(!(await ensureSpeechPrivacy()))return;
  const owner=storageScope(),family=s.familyId,token=epoch;
  try{
    active=await startSpeechRecording();if(!still(owner,family,token)){active.stop();active=null;return;}
    s.recording=true;const recorded=await active.result;active=null;s.recording=false;
    if(!still(owner,family,token))return;
    if(!recorded.chunks.length){s.error='没有录到声音，请重试';return;}
    let transcribed=false;
    await work(async current=>{let transcript='';for(const chunk of recorded.chunks){if(!still(owner,current,token))return '';const result=await speechApi.transcribe(current,chunk,recorded.format);transcript+=result.text;}if(!transcript.trim())throw new Error('没有识别到内容，请重试');return transcript;},text=>{s.input=[s.input,text].filter(Boolean).join('');transcribed=true;});
    if(transcribed&&still(owner,family,token)&&s.page==='dialog'&&s.mode==='voice')send();
  }catch(error){active=null;s.recording=false;if(still(owner,family,token))message(error);}
}
function back(){
  if(s.privacyRequired){s.privacyRequired=false;return;}
  if(s.busy||s.recording)return;
  if(s.page!=='home'){s.page=pageHistory.pop()||'home';return;}
  if(getCurrentPages().length>1)uni.navigateBack();else uni.reLaunch({url:APP_ROUTES.home});
}
onShow(()=>{disposed=false;void refresh();});
onHide(()=>{epoch++;speechSync=null;stopSpeechPlayback();s.busy=false;s.loading=false;s.syncing=false;s.syncError='';s.syncCursor='';if(active){active.stop();active=null;}s.recording=false;});
onUnload(()=>{disposed=true;epoch++;stopSpeechPlayback();if(active){active.stop();active=null;}unsubscribe();clear();});
onBackPress(()=>{if(s.page!=='home'||s.busy||s.recording||s.privacyRequired){back();return true;}return false;});
</script>
<template>
  <view class="sp-page" :style="topInsetStyle">
    <view class="sp-bar"><button class="sp-back" @tap="back">‹</button><text>口才练习</text><button class="sp-link" @tap="showPage('records')">记录</button></view>
    <scroll-view scroll-y class="sp-scroll"><view class="sp-content">
      <view v-if="s.loading" class="sp-muted">正在打开练习…</view>
      <view v-if="s.error" class="sp-error">{{s.error}} <button v-if="s.pending" class="sp-link" :disabled="s.busy" @tap="runAi(s.pending.action,s.pending.text,true)">查询原请求</button><button v-if="s.pending" class="sp-link" :disabled="s.busy" @tap="abandonPending">放弃查询</button><button v-if="!s.familyId" class="sp-link" @tap="refresh">重新加载</button></view>
      <template v-if="s.familyId">
        <template v-if="s.page==='home'">
          <text class="sp-title">今天练一点，</text><text class="sp-subtitle">说得更清楚，也更从容。</text>
          <view class="sp-hero"><text class="sp-caption">✦ 今日词汇</text><text class="sp-word">{{s.dailyWord||'为今天选一个词'}}</text><text class="sp-muted">从一个词开始，练习把想法说清楚。</text></view>
          <button class="sp-primary" :disabled="s.busy" @tap="s.dailyWord?(s.word=s.dailyWord,showPage('word')):word()">{{s.dailyWord?'围绕词汇生成演讲稿':'获取今日词汇'}}</button>
          <view class="sp-grid"><button class="sp-card sp-tile" @tap="s.word='';showPage('word')"><text class="sp-card-title">自选词汇</text><text class="sp-muted">写下想练的词</text></button><button class="sp-card sp-tile" @tap="showPage('scenario')"><text class="sp-card-title">情景模拟</text><text class="sp-muted">文字与语音对练</text></button></view>
          <view class="sp-row"><text class="sp-section">最近练习</text><button class="sp-link" @tap="showPage('records')">查看全部 ›</button></view>
          <button v-if="s.entries.length" class="sp-card sp-record" @tap="edit(s.entries[0])"><text class="sp-card-title">{{s.entries[0].title}}</text><text class="sp-muted">家庭共享 · 点击查看</text></button><text v-else class="sp-muted">还没有练习记录。</text><text v-if="s.syncing" class="sp-muted">正在同步其余练习记录…</text><view v-else-if="s.syncError" class="sp-error">{{s.syncError}} <button class="sp-link" @tap="retrySpeechSync">重试同步</button></view>
        </template>
        <template v-if="s.page==='word'">
          <text class="sp-title">用一个词练习表达</text><view class="sp-card"><text class="sp-label">词汇或短语</text><input v-model="s.word" maxlength="30" placeholder="例如：勇气、陪伴"/><button class="sp-link" :disabled="s.busy" @tap="word">换一个词</button></view>
          <text class="sp-section">演讲时长</text><view class="sp-pills"><button v-for="v in ['1','3','5']" :key="v" :class="['sp-pill',{active:s.duration===v}]" @tap="s.duration=v">约 {{v}} 分钟</button></view>
          <text class="sp-section">表达风格</text><view class="sp-pills"><button v-for="v in ['自然真诚','有感染力','轻松幽默']" :key="v" :class="['sp-pill',{active:s.style===v}]" @tap="s.style=v">{{v}}</button></view>
          <view class="sp-card"><text class="sp-label">听众与场合（选填）</text><input v-model="s.audience" maxlength="120" placeholder="例如：家人、日常分享"/></view><button class="sp-primary" :disabled="s.busy" @tap="generate">生成演讲稿</button>
        </template>
        <template v-if="s.page==='script'">
          <text class="sp-caption">家庭共享 · 演讲稿</text><view class="sp-card"><input v-model="s.scriptTitle" class="sp-card-title" maxlength="120"/><textarea v-model="s.scriptBody" class="sp-editor" maxlength="12000" auto-height/><text class="sp-muted">可以直接修改稿件内容</text></view>
          <view class="sp-pills"><button class="sp-pill" @tap="s.favorite=!s.favorite">{{s.favorite?'★ 已收藏':'☆ 收藏'}}</button><button class="sp-pill" :disabled="s.busy" @tap="generate">重新生成</button></view>
          <button class="sp-primary" :disabled="s.busy" @tap="s.input='';s.scenario='';showPage('read')">朗读这篇稿子</button><button class="sp-secondary" :disabled="s.busy" @tap="save('script')">保存稿件</button>
        </template>
        <template v-if="s.page==='scenario'">
          <text class="sp-title">选一个场景，开始练习。</text>
          <view class="sp-search-row"><input v-model="s.scenarioQuery" class="sp-scenario-search" maxlength="40" confirm-type="search" placeholder="搜索场景或分类"/><button v-if="s.scenarioQuery" class="sp-link" @tap="s.scenarioQuery=''">清空</button></view>
          <view class="sp-common"><text class="sp-section">常用场景</text><view class="sp-pills"><button v-for="item in commonScenarios" :key="item" :class="['sp-pill',{active:s.scenario===item}]" @tap="s.scenario=item">{{item}}</button></view></view>
          <text class="sp-section">场景分类</text><scroll-view scroll-x class="sp-category-scroll"><view class="sp-category-strip"><button v-for="category in scenarioCategories" :key="category.title" :class="['sp-pill',{active:!s.scenarioQuery.trim()&&s.scenarioCategory===category.title}]" @tap="s.scenarioCategory=category.title;s.scenarioQuery=''">{{category.title}}</button></view></scroll-view>
          <view v-if="s.scenarioQuery.trim()&&!visibleScenarioCategories.length" class="sp-card sp-empty"><text>没有找到相关场景</text><button class="sp-link" @tap="s.scenarioQuery=''">清除搜索</button></view>
          <view v-for="category in visibleScenarioCategories" :key="category.title" class="sp-card sp-scenario-group"><text class="sp-section">{{category.title}}</text><view class="sp-pills"><button v-for="item in category.items" :key="item" :class="['sp-pill',{active:s.scenario===item}]" @tap="s.scenario=item">{{item}}</button></view></view>
          <text class="sp-section">练习方式</text><view class="sp-pills"><button :class="['sp-pill',{active:s.mode==='text'}]" @tap="s.mode='text'">文字对练</button><button :class="['sp-pill',{active:s.mode==='voice'}]" @tap="s.mode='voice'">轮流语音</button></view><button class="sp-primary" :disabled="s.busy" @tap="startScenario">开始练习</button>
        </template>
        <template v-if="s.page==='dialog'">
          <text class="sp-title">{{s.scenario}}</text><text class="sp-muted">AI扮演对话对象 · {{s.mode==='voice'?'语音对练':'文字对练'}}</text><text v-if="s.mode==='voice'" class="sp-muted">录音用于本次转写，转写内容发送给AI；原始录音不保存到家庭记录。</text><view v-for="(m,i) in s.messages" :key="i" :class="['sp-bubble',m.role==='user'?'mine':'']"><text class="sp-caption">{{m.role==='user'?'你':'对方 · AI'}}</text><text>{{m.content}}</text><button v-if="m.role==='ai'&&s.mode==='voice'" class="sp-link" :disabled="s.busy" @tap="speak(m.content)">播放语音</button></view>
          <textarea v-model="s.input" class="sp-input" maxlength="2000" placeholder="写下或说出你的回应" auto-height/><button v-if="s.mode==='voice'" class="sp-secondary" :disabled="s.busy" @tap="toggleRecording">{{s.recording?'结束录音':'开始录音'}}</button><button class="sp-primary" :disabled="s.busy||s.recording" @tap="send">发送回应</button><button class="sp-secondary" :disabled="s.busy||!s.messages.length" @tap="feedback">结束并查看反馈</button>
        </template>
        <template v-if="s.page==='read'">
          <text class="sp-title">朗读练习</text><view class="sp-card"><text class="sp-card-title">{{s.scriptTitle}}</text><text class="sp-body">{{s.scriptBody}}</text></view><text class="sp-muted">每段最多60秒，可以多次录音；原始录音只用于当次分析。</text><button class="sp-primary" :disabled="s.busy" @tap="toggleRecording">{{s.recording?'结束录音':'开始录音'}}</button><view class="sp-card"><text class="sp-label">朗读转写（可修改）</text><textarea v-model="s.input" class="sp-editor" maxlength="8000" placeholder="录音转写显示在这里" auto-height/></view><button class="sp-secondary" :disabled="s.busy||s.recording" @tap="feedback">查看反馈</button>
        </template>
        <template v-if="s.page==='feedback'">
          <text class="sp-title">练习反馈</text><view class="sp-card"><text class="sp-body">{{s.feedback}}</text></view><text class="sp-muted">反馈基于转写内容；原始录音不会保存。</text><button class="sp-primary" :disabled="s.busy" @tap="save('practice')">保存练习记录</button><button class="sp-secondary" @tap="showPage('home')">返回练习首页</button>
        </template>
        <template v-if="s.page==='records'">
          <text class="sp-title">家庭练习记录</text><text class="sp-muted">家庭成员可以查看、修改和删除。</text><view v-if="s.syncing" class="sp-muted">正在同步其余练习记录…</view><view v-else-if="s.syncError" class="sp-error">{{s.syncError}} <button class="sp-link" @tap="retrySpeechSync">重试同步</button></view><view v-if="!s.entries.length" class="sp-card sp-muted">还没有练习记录。</view><view v-for="entry in s.entries" :key="entry.id" class="sp-card"><text class="sp-caption">{{entry.kind==='script'?'演讲稿':'练习记录'}} {{entry.favorite?'· 已收藏':''}}</text><text class="sp-card-title">{{entry.title}}</text><view class="sp-row"><button class="sp-link" @tap="edit(entry)">查看 / 修改</button><button class="sp-link" :disabled="s.busy" @tap="remove(entry)">删除</button></view></view>
        </template>
        <template v-if="s.page==='edit'">
          <text class="sp-title">编辑记录</text><view class="sp-card"><input v-model="s.editTitle" maxlength="120"/><textarea v-model="s.editBody" class="sp-editor" maxlength="24000" auto-height/></view><button class="sp-primary" :disabled="s.busy" @tap="saveEdit">保存修改</button><button class="sp-secondary" @tap="showPage('records',true)">返回记录</button>
        </template>
      </template>
      <view class="sp-bottom"/>
    </view></scroll-view>
    <view v-if="s.privacyRequired" class="sp-privacy-mask">
      <view class="sp-privacy-dialog">
        <text class="sp-card-title">开始录音前，请阅读</text>
        <text class="sp-body">仅在你主动点击“开始录音”时采集声音，用于本次口才练习的转写和分析；原始录音不会保存到家庭记录。</text>
        <text class="sp-link" @tap="platform.openPrivacyContract()">{{s.privacyContractName}}</text>
        <button v-if="isWechat" class="sp-primary" open-type="agreePrivacyAuthorization" @agreeprivacyauthorization="agreePrivacy">同意并开始录音</button>
        <button v-else class="sp-primary" @tap="agreePrivacy">同意并开始录音</button>
        <button class="sp-secondary" @tap="declinePrivacy">暂不使用</button>
      </view>
    </view>
  </view>
</template>
<style src="./speech.css"></style>
