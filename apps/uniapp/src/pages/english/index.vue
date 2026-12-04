<script setup lang="ts">
import { computed, nextTick, reactive } from 'vue';
import { onShow, onHide, onUnload, onBackPress } from '@dcloudio/uni-app';
import { call, type FamilySnapshot, prepareProcessingImage } from '../../services/cloud';
import { getSession, requireLogin, storageScope, onSessionChanged } from '../../services/session';
import { translationApi, type TranslationDirection, type TranslationEntry, type TranslationSource, type TranslationTaskResult, type TranslationWordStudy, type TranslationSentenceExplanation } from '../../services/translation';
import { speechApi } from '../../services/speech';
import { startSpeechRecording, playSpeechAudio, stopSpeechPlayback, type ActiveRecording } from '../../platform/speech-audio';
import { isWechat, platform } from '../../platform/runtime';
import { APP_ROUTES } from '../../config/app';

type Screen = 'home'|'input'|'photo'|'result'|'words'|'history'|'conversationSetup'|'conversation'|'feedback'|'wordEdit'|'historyEdit';
type LearningMessage = { role:'user'|'assistant'|'hint'; english:string; chinese:string };
type Pending = { action:'text'|'photo'|'chat'|'feedback'|'lookup'|'explain'; requestId:string; text:string; direction:TranslationDirection; base64?:string; mimeType?:string; term?:string; context?:string };
const s=reactive({screen:'home' as Screen,familyId:'',owner:'',accounts:[] as FamilySnapshot['accounts'],loading:false,syncingHistory:false,syncHistoryError:'',syncHistoryCursor:'',syncingWords:false,syncWordsError:'',syncWordsCursor:'',busy:false,error:'',direction:'en-zh' as TranslationDirection,entryMode:'text' as TranslationSource,
  inputText:'',sourceText:'',targetText:'',resultDirection:'en-zh' as TranslationDirection,resultSource:'text' as TranslationSource,resultId:'',resultRequestId:'',photoPath:'',photoBase64:'',photoMime:'image/jpeg',photoWidth:0,photoHeight:0,cropOpen:false,cropViewWidth:0,cropViewHeight:0,cropRect:{x:0,y:0,width:0,height:0},cropGesture:null as {corner:'nw'|'ne'|'sw'|'se';left:number;top:number;rect:{x:number;y:number;width:number;height:number}}|null,cropCanvasWidth:1,cropCanvasHeight:1,
  history:[] as TranslationEntry[],words:[] as TranslationEntry[],search:'',lookupTerm:'',directionFilter:'',selectedSentence:'',editingWord:null as TranslationEntry|null,wordForm:{word:'',meaning:'',sentence:'',sourceText:''},
  editingHistory:null as TranslationEntry|null,historyForm:{sourceText:'',targetText:''},pending:null as Pending|null,
  scenario:'日常聊天',practiceSeed:'',level:'初级' as '初级'|'中级'|'进阶',messages:[] as LearningMessage[],chatText:'',recording:false,autoListen:false,slowNext:false,privacyRequired:false,privacyContractName:'隐私保护指引',feedback:'',study:null as TranslationWordStudy|null,explanation:null as TranslationSentenceExplanation|null});
const screenHistory:Screen[]=[];
function showScreen(next:Screen,replace=false){
  if(next===s.screen)return;
  const previous=screenHistory.lastIndexOf(next);
  if(next==='home')screenHistory.length=0;
  else if(replace&&previous>=0)screenHistory.splice(previous);
  else if(!replace)screenHistory.push(s.screen);
  s.screen=next;
}
const statusBarHeight=platform.getWindowInfo().statusBarHeight;
const topInsetStyle=statusBarHeight>0?{paddingTop:`${statusBarHeight}px`}:{ };
const filteredWords=computed(()=>s.words.filter(item=>`${item.word} ${item.meaning} ${item.sentence}`.toLowerCase().includes(s.search.trim().toLowerCase())));
const filteredHistory=computed(()=>s.history.filter(item=>!s.directionFilter||item.direction===s.directionFilter));
const englishResult=computed(()=>s.resultDirection==='en-zh'?s.sourceText:s.targetText);
const englishTokens=computed(()=>englishResult.value.match(/\s+|[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*|[^A-Za-z0-9\s]+/g)||[]);
const englishSentences=computed(()=>englishResult.value.match(/[^.!?]+[.!?]+|[^.!?]+$/g)?.map(sentence=>sentence.trim()).filter(Boolean)||[]);
const cropRectStyle=computed(()=>({left:`${s.cropRect.x}px`,top:`${s.cropRect.y}px`,width:`${s.cropRect.width}px`,height:`${s.cropRect.height}px`}));
const directionLabel=(direction:TranslationDirection)=>direction==='en-zh'?'英语 → 中文':'中文 → 英语';
const pendingKey=(owner:string,family:string)=>`english-pending/${owner}/${family}`;
const requestId=()=>`${Date.now().toString(36)}${Math.random().toString(36).slice(2,14)}`;
let epoch=0,disposed=false,speechGeneration=0,active:ActiveRecording|null=null;
type TranslationList='history'|'word';
type TranslationSync={owner:string;family:string;token:number;changed:Map<string,TranslationEntry>;deleted:Set<string>};
let translationSyncs:Partial<Record<TranslationList,TranslationSync>>={};
const still=(owner:string,family:string,token:number)=>!disposed&&token===epoch&&owner===storageScope()&&family===s.familyId;
const unsubscribe=onSessionChanged(()=>{epoch++;stopSpeechPlayback();active?.stop();active=null;s.busy=false;s.recording=false;reset();});
function fail(error:unknown){s.error=error instanceof Error?error.message:'操作失败，请稍后重试';}
function reset(){translationSyncs={};s.familyId='';s.accounts=[];s.history=[];s.words=[];s.syncingHistory=false;s.syncHistoryError='';s.syncHistoryCursor='';s.syncingWords=false;s.syncWordsError='';s.syncWordsCursor='';s.sourceText='';s.targetText='';s.resultId='';s.resultRequestId='';s.photoPath='';s.photoBase64='';s.photoWidth=0;s.photoHeight=0;s.cropOpen=false;s.cropGesture=null;s.lookupTerm='';s.selectedSentence='';s.study=null;s.explanation=null;s.messages=[];s.pending=null;s.autoListen=false;s.slowNext=false;s.privacyRequired=false;showScreen('home');}
async function refresh(){
  if(!isWechat&&!getSession()){requireLogin(APP_ROUTES.english);return;}
  translationSyncs={};const token=++epoch,owner=storageScope();s.loading=true;s.syncingHistory=false;s.syncHistoryError='';s.syncHistoryCursor='';s.syncingWords=false;s.syncWordsError='';s.syncWordsCursor='';s.error='';if(s.owner&&s.owner!==owner)reset();
  try{
    const snapshot=await call<FamilySnapshot>('bootstrapUser','bootstrap');if(disposed||token!==epoch||owner!==storageScope())return;
    const family=snapshot.family?.id||'';if(!family){reset();s.error='请先创建或加入家庭';return;}if(s.familyId&&s.familyId!==family)reset();s.familyId=family;s.owner=owner;s.accounts=snapshot.accounts;
    const [historyPage,wordPage]=await Promise.all([translationApi.list(family,''),translationApi.words(family,'')]);
    if(!still(owner,family,token))return;s.history=historyPage.items;s.words=wordPage.items;
    s.syncHistoryCursor=historyPage.cursor||'';s.syncWordsCursor=wordPage.cursor||'';s.syncingHistory=!!historyPage.cursor;s.syncingWords=!!wordPage.cursor;
    translationSyncs={
      history:historyPage.cursor?{owner,family,token,changed:new Map(),deleted:new Set()}:undefined,
      word:wordPage.cursor?{owner,family,token,changed:new Map(),deleted:new Set()}:undefined,
    };
    if(!s.pending){const saved=platform.getStorageSync(pendingKey(owner,family));if(saved&&typeof saved==='object'&&typeof saved.requestId==='string')s.pending=saved as Pending;}
    const saved=platform.getStorageSync(`english-direction/${owner}/${family}`);if(saved==='zh-en'||saved==='en-zh')s.direction=saved;
    s.loading=false;
    if(historyPage.cursor)void syncTranslationPages('history',owner,family,token,historyPage.cursor);
    if(wordPage.cursor)void syncTranslationPages('word',owner,family,token,wordPage.cursor);
  }catch(error){if(token===epoch){reset();fail(error);}}
  finally{if(token===epoch)s.loading=false;}
}
function mergeTranslationPage(type:TranslationList,items:TranslationEntry[],sync:TranslationSync){
  const current=type==='history'?s.history:s.words;
  const merged=new Map(current.filter(item=>!sync.deleted.has(item.id)).map(item=>[item.id,item] as const));
  for(const item of items){
    if(sync.deleted.has(item.id))continue;
    const local=sync.changed.get(item.id);
    if(local)merged.set(item.id,local);
    else if(!merged.has(item.id))merged.set(item.id,item);
  }
  for(const [id,item] of sync.changed)if(!sync.deleted.has(id))merged.set(id,item);
  if(type==='history')s.history=Array.from(merged.values());else s.words=Array.from(merged.values());
}
async function syncTranslationPages(type:TranslationList,owner:string,family:string,token:number,cursor:string){
  const sync=translationSyncs[type];if(!sync||sync.owner!==owner||sync.family!==family||sync.token!==token||!still(owner,family,token))return;
  if(type==='history'){s.syncingHistory=true;s.syncHistoryError='';}else{s.syncingWords=true;s.syncWordsError='';}
  while(cursor){
    const requestCursor=cursor;
    try{
      const page=type==='history'?await translationApi.list(family,requestCursor):await translationApi.words(family,requestCursor);
      if(!still(owner,family,token)||translationSyncs[type]!==sync)return;
      mergeTranslationPage(type,page.items,sync);cursor=page.cursor||'';
      if(type==='history')s.syncHistoryCursor=cursor;else s.syncWordsCursor=cursor;
    }catch(error){
      if(still(owner,family,token)&&translationSyncs[type]===sync){
        if(type==='history'){s.syncingHistory=false;s.syncHistoryCursor=requestCursor;s.syncHistoryError=error instanceof Error?error.message:'同步学习记录失败，请重试';}
        else{s.syncingWords=false;s.syncWordsCursor=requestCursor;s.syncWordsError=error instanceof Error?error.message:'同步家庭单词失败，请重试';}
      }
      return;
    }
  }
  if(still(owner,family,token)&&translationSyncs[type]===sync){
    if(type==='history'){s.syncingHistory=false;s.syncHistoryCursor='';s.syncHistoryError='';}
    else{s.syncingWords=false;s.syncWordsCursor='';s.syncWordsError='';}
    delete translationSyncs[type];
  }
}
function retryTranslationSync(type:TranslationList){const sync=translationSyncs[type],cursor=type==='history'?s.syncHistoryCursor:s.syncWordsCursor;if(sync&&cursor)void syncTranslationPages(type,sync.owner,sync.family,sync.token,cursor);}
function rememberTranslationChange(type:TranslationList,item:TranslationEntry){const sync=translationSyncs[type];if(sync&&still(sync.owner,sync.family,sync.token)){sync.changed.set(item.id,item);sync.deleted.delete(item.id);}}
function rememberTranslationDelete(type:TranslationList,id:string){const sync=translationSyncs[type];if(sync&&still(sync.owner,sync.family,sync.token)){sync.deleted.add(id);sync.changed.delete(id);}}
function rememberDirection(direction:TranslationDirection){s.direction=direction;platform.setStorageSync(`english-direction/${storageScope()}/${s.familyId}`,direction);}
function openInput(){s.entryMode='text';s.inputText='';s.direction=storedDirection();showScreen('input');}
function storedDirection():TranslationDirection{const value=platform.getStorageSync(`english-direction/${storageScope()}/${s.familyId}`);return value==='zh-en'?'zh-en':'en-zh';}
function accountLabel(userId:string){return s.accounts.find(account=>account.userId===userId)?.label||'家庭成员';}
function busyWork<T>(fn:(family:string,owner:string,token:number)=>Promise<T>,done:(value:T)=>void){
  if(s.busy||!s.familyId)return Promise.resolve();const owner=storageScope(),family=s.familyId,token=epoch;s.busy=true;s.error='';
  return fn(family,owner,token).then(value=>{if(still(owner,family,token))done(value);}).catch(error=>{if(still(owner,family,token)){const code=(error as {code?:string})?.code;if(s.pending&&['INVALID_INPUT','AI_NOT_CONFIGURED','RATE_LIMITED','REQUEST_CONFLICT','NO_FAMILY','UNAUTHENTICATED','IMAGE_TOO_LARGE','PAYLOAD_TOO_LARGE'].includes(code||'')){s.pending=null;platform.removeStorageSync(pendingKey(owner,family));}fail(error);}}).finally(()=>{if(still(owner,family,token))s.busy=false;});
}
function setPending(action:Pending['action'],text:string,direction:TranslationDirection,base64?:string,mimeType?:string,extra:Partial<Pending>={}){
  if(s.pending){s.error='上次请求结果尚未确认，请先查询原请求。';return null;}
  const pending={action,requestId:requestId(),text,direction,mimeType,...extra};
  s.pending={...pending,base64};platform.setStorageSync(pendingKey(storageScope(),s.familyId),pending);return s.pending;
}
async function translateText(){
  const text=s.inputText.trim();if(!text){s.error='请先输入或粘贴要翻译的内容';return;}
  const pending=setPending('text',text,s.direction);if(!pending)return;await runPending();
}
async function choosePhoto(){
  try{
    const result=await uni.chooseImage({count:1,sourceType:['camera','album'],sizeType:['compressed']});
    const path=typeof result.tempFilePaths==='string'?result.tempFilePaths:result.tempFilePaths[0];if(!path)return;
    const info=await uni.getImageInfo({src:path});s.photoPath=path;s.photoWidth=info.width;s.photoHeight=info.height;s.entryMode='photo';s.direction=storedDirection();showScreen('photo');s.error='';
  }catch(error){if((error as {errMsg?:string})?.errMsg?.includes('cancel'))return;fail(error);}
}
function openCrop(){
  if(!s.photoPath||!s.photoWidth||!s.photoHeight)return;
  const screen=platform.getWindowInfo(),maxWidth=screen.windowWidth*0.88,maxHeight=screen.windowHeight*0.46,scale=Math.min(maxWidth/s.photoWidth,maxHeight/s.photoHeight,1);
  s.cropViewWidth=Math.max(1,Math.round(s.photoWidth*scale));s.cropViewHeight=Math.max(1,Math.round(s.photoHeight*scale));
  const inset=Math.max(8,Math.min(s.cropViewWidth,s.cropViewHeight)*0.06);
  s.cropRect={x:inset,y:inset,width:s.cropViewWidth-inset*2,height:s.cropViewHeight-inset*2};s.cropOpen=true;
}
function cropTouchStart(corner:'nw'|'ne'|'sw'|'se',event:TouchEvent){
  const touch=event.touches[0];if(!touch)return;
  uni.createSelectorQuery().select('.en-crop-stage').boundingClientRect(rect=>{
    const bounds=Array.isArray(rect)?rect[0]:rect;if(!bounds||bounds.left===undefined||bounds.top===undefined)return;
    s.cropGesture={corner,left:bounds.left,top:bounds.top,rect:{...s.cropRect}};
  }).exec();
}
function cropTouchMove(event:TouchEvent){
  const gesture=s.cropGesture,touch=event.touches[0];if(!gesture||!touch)return;
  const x=Math.max(0,Math.min(s.cropViewWidth,touch.clientX-gesture.left)),y=Math.max(0,Math.min(s.cropViewHeight,touch.clientY-gesture.top)),min=48,original=gesture.rect;
  const left=gesture.corner.includes('w')?Math.min(x,original.x+original.width-min):original.x;
  const right=gesture.corner.includes('e')?Math.max(x,original.x+min):original.x+original.width;
  const top=gesture.corner.includes('n')?Math.min(y,original.y+original.height-min):original.y;
  const bottom=gesture.corner.includes('s')?Math.max(y,original.y+min):original.y+original.height;
  s.cropRect={x:left,y:top,width:right-left,height:bottom-top};
}
function cropTouchEnd(){s.cropGesture=null;}
function exportPhotoCanvas(width:number,height:number,draw:(context:UniApp.CanvasContext)=>void):Promise<string>{
  return new Promise((resolve,reject)=>{s.cropCanvasWidth=width;s.cropCanvasHeight=height;void nextTick(()=>{const context=uni.createCanvasContext('english-crop-canvas');draw(context);context.draw(false,()=>uni.canvasToTempFilePath({canvasId:'english-crop-canvas',x:0,y:0,width,height,destWidth:width,destHeight:height,success:result=>resolve(result.tempFilePath),fail:reject}));});});
}
async function rotatePhoto(){
  if(!s.photoPath||s.busy)return;
  try{const width=s.photoWidth,height=s.photoHeight,path=s.photoPath;s.busy=true;const rotated=await exportPhotoCanvas(height,width,context=>{context.translate(height/2,width/2);context.rotate(Math.PI/2);context.drawImage(path,-width/2,-height/2,width,height);});const info=await uni.getImageInfo({src:rotated});s.photoPath=rotated;s.photoWidth=info.width;s.photoHeight=info.height;s.cropOpen=false;}
  catch(error){fail(error);}finally{s.busy=false;}
}
async function useCrop(){
  if(!s.photoPath||s.busy)return;
  const sourceWidth=s.photoWidth,sourceHeight=s.photoHeight,scaleX=sourceWidth/s.cropViewWidth,scaleY=sourceHeight/s.cropViewHeight;
  const sx=Math.max(0,Math.floor(s.cropRect.x*scaleX)),sy=Math.max(0,Math.floor(s.cropRect.y*scaleY)),sw=Math.min(sourceWidth-sx,Math.max(1,Math.ceil(s.cropRect.width*scaleX))),sh=Math.min(sourceHeight-sy,Math.max(1,Math.ceil(s.cropRect.height*scaleY))),outScale=Math.min(1,2048/Math.max(sw,sh)),width=Math.max(1,Math.round(sw*outScale)),height=Math.max(1,Math.round(sh*outScale)),path=s.photoPath;
  try{s.busy=true;const cropped=await exportPhotoCanvas(width,height,context=>context.drawImage(path,sx,sy,sw,sh,0,0,width,height));const info=await uni.getImageInfo({src:cropped});s.photoPath=cropped;s.photoWidth=info.width;s.photoHeight=info.height;s.cropOpen=false;}
  catch(error){fail(error);}finally{s.busy=false;}
}
async function translatePhoto(){
  if(!s.photoPath){s.error='請先拍照或从相册选择图片';return;}
  const pending=setPending('photo','',s.direction);if(!pending)return;
  await busyWork(async(family,owner,token)=>{
    const prepared=await prepareProcessingImage(s.photoPath);if(!still(owner,family,token))return null;
    pending.base64=prepared.base64;pending.mimeType=prepared.base64.startsWith('iVBORw0KGgo')?'image/png':'image/jpeg';s.photoPath=prepared.path;s.photoBase64=prepared.base64;s.photoMime=pending.mimeType;
    return translationApi.photo(family,pending.direction,prepared.base64,pending.mimeType,pending.requestId);
  },result=>{if(result)finishTask(result,pending);});
}
async function runPending(recheck=false){
  const pending=s.pending;if(!pending)return;
  await busyWork(async family=>{
    if(recheck)return translationApi.aiGet(family,pending.requestId);
    if(pending.action==='text')return translationApi.text(family,pending.direction,pending.text,pending.requestId);
    if(pending.action==='photo'&&pending.base64)return translationApi.photo(family,pending.direction,pending.base64,pending.mimeType||'image/jpeg',pending.requestId);
    if(pending.action==='chat')return translationApi.chat(family,pending.text,s.level,s.scenario,pending.requestId);
    if(pending.action==='feedback')return translationApi.feedback(family,pending.text,s.level,s.scenario,pending.requestId);
    if(pending.action==='lookup')return translationApi.lookup(family,pending.direction,pending.term||'',pending.context||'',pending.requestId);
    if(pending.action==='explain')return translationApi.explain(family,pending.direction,pending.text,pending.requestId);
    throw new Error('找不到待恢复的照片内容，请重新选择图片');
  },result=>finishTask(result,pending));
}
function finishTask(result:TranslationTaskResult,pending:Pending){
  if(result.status==='succeeded'){
    s.pending=null;platform.removeStorageSync(pendingKey(storageScope(),s.familyId));
    if(pending.action==='chat'){
      s.messages.push({role:'assistant',english:result.sourceText,chinese:result.targetText});s.chatText='';showScreen('conversation');const speed=s.slowNext?'slow':'normal';s.slowNext=false;setTimeout(()=>{void speakEnglish(result.sourceText,speed);},0);return;
    }
    if(pending.action==='feedback'){s.feedback=result.targetText;showScreen('feedback');return;}
    if(pending.action==='lookup'){s.study=result.study||null;return;}
    if(pending.action==='explain'){s.explanation=result.explanation||null;return;}
      s.sourceText=result.sourceText;s.targetText=result.targetText;s.resultDirection=pending.direction;s.resultSource=pending.action==='photo'?'photo':'text';s.resultId=result.entry?.id||'';s.resultRequestId=pending.requestId;s.lookupTerm='';s.selectedSentence='';s.study=null;s.explanation=null;showScreen('result');
      if(result.entry){rememberTranslationChange('history',result.entry);s.history=[result.entry,...s.history.filter(item=>item.id!==result.entry!.id)];}else setTimeout(()=>{void saveCurrentResult();},0);
  }else if(result.status==='failed'){s.pending=null;platform.removeStorageSync(pendingKey(storageScope(),s.familyId));s.error=result.error||'没有获得翻译结果';}
  else{s.error=result.error||'处理中，请稍后查询原请求';}
}
async function saveCurrentResult(){
  if(!s.sourceText||!s.targetText||s.resultId||!s.resultRequestId)return;
  await busyWork(family=>translationApi.create(family,{source:s.resultSource,direction:s.resultDirection,sourceText:s.sourceText,targetText:s.targetText},s.resultRequestId),row=>{rememberTranslationChange('history',row);s.resultId=row.id;s.history=[row,...s.history.filter(item=>item.id!==row.id)];});
}
async function swapResult(){
  rememberDirection(s.resultDirection==='en-zh'?'zh-en':'en-zh');
  const original=s.sourceText;
  if(s.resultSource==='photo'&&s.photoBase64){
    const pending=setPending('photo',original,s.direction,s.photoBase64,s.photoMime);if(pending)await runPending();
  }else{s.inputText=original;s.direction=s.direction;const pending=setPending('text',original,s.direction);if(pending)await runPending();}
}
function correctSource(){s.inputText=s.sourceText;s.direction=s.resultDirection;s.entryMode='text';showScreen('input');}
async function lookupWord(term:string){
  const selected=term.trim();if(!selected||!/[A-Za-z]/.test(selected)){s.error='请输入一个英文单词或短语';return;}s.lookupTerm=selected;
  s.study=null;const pending=setPending('lookup',selected,s.resultDirection,undefined,undefined,{term:selected,context:englishResult.value});if(pending)await runPending();
}
async function explainSentence(selected=''){
  const sentence=(selected||s.selectedSentence).trim();if(!sentence){s.error='请先选择要讲解的英文句子';return;}s.selectedSentence=sentence;
  s.explanation=null;const pending=setPending('explain',sentence,s.resultDirection);if(pending)await runPending();
}
async function addStudyWord(){
  const study=s.study;if(!study)return;
  await busyWork(family=>translationApi.wordCreate(family,{word:study.word,meaning:study.meaning,sentence:study.example,sourceText:englishResult.value,direction:s.resultDirection,translationId:s.resultId},requestId()),row=>{rememberTranslationChange('word',row);s.words=[row,...s.words.filter(item=>item.id!==row.id)];s.study=null;uni.showToast({title:'已加入家庭单词本',icon:'success'});});
}
function submitWord(){
  s.wordForm={word:'',meaning:'',sentence:'',sourceText:s.sourceText};s.editingWord=null;showScreen('wordEdit');
}
async function saveWord(){
  const form={...s.wordForm,word:s.wordForm.word.trim(),meaning:s.wordForm.meaning.trim(),sentence:s.wordForm.sentence.trim(),sourceText:s.wordForm.sourceText.trim(),direction:s.editingWord?.direction||s.resultDirection,translationId:s.editingWord?.translationId||s.resultId};
  if(!form.word||!form.meaning){s.error='请填写单词和释义';return;}
  await busyWork(family=>s.editingWord?translationApi.wordUpdate(family,s.editingWord!.id,s.editingWord!.version,form):translationApi.wordCreate(family,form,requestId()),row=>{rememberTranslationChange('word',row);s.words=[row,...s.words.filter(item=>item.id!==row.id)];showScreen(s.editingWord?'words':'result',true);s.editingWord=null;});
}
function editWord(item:TranslationEntry){s.editingWord=item;s.wordForm={word:item.word||'',meaning:item.meaning||'',sentence:item.sentence||'',sourceText:item.sourceText||''};showScreen('wordEdit');}
async function deleteWord(item:TranslationEntry){const result=await uni.showModal({title:'删除家庭词条',content:`删除“${item.word}”？家庭成员将无法再查看。`,confirmText:'删除'});if(!result.confirm)return;await busyWork(family=>translationApi.wordRemove(family,item.id,item.version),()=>{rememberTranslationDelete('word',item.id);s.words=s.words.filter(value=>value.id!==item.id);});}
function editHistory(item:TranslationEntry){s.editingHistory=item;s.historyForm={sourceText:item.sourceText||'',targetText:item.targetText||''};showScreen('historyEdit');}
async function saveHistory(){const item=s.editingHistory;if(!item)return;await busyWork(family=>translationApi.update(family,item.id,item.version,s.historyForm),row=>{rememberTranslationChange('history',row);s.history=[row,...s.history.filter(value=>value.id!==row.id)];s.editingHistory=null;showScreen('history',true);});}
async function deleteHistory(item:TranslationEntry){const result=await uni.showModal({title:'删除翻译记录',content:'删除后，同家庭成员也无法继续查看这条翻译。已保存的单词快照会保留。',confirmText:'删除'});if(!result.confirm)return;await busyWork(family=>translationApi.remove(family,item.id,item.version),()=>{rememberTranslationDelete('history',item.id);s.history=s.history.filter(value=>value.id!==item.id);});}
async function copy(text:string){await platform.setClipboardData({data:text});uni.showToast({title:'已复制',icon:'success'});}
async function speakEnglish(text:string,speed:'normal'|'slow'='normal'){
  const owner=storageScope(),token=epoch,speechToken=++speechGeneration;
  await busyWork(async family=>{for(let i=0;i<text.length;i+=120){if(!still(owner,family,token)||speechToken!==speechGeneration)return;const result=await speechApi.synthesize(family,text.slice(i,i+120),'en',speed);if(!still(owner,family,token)||speechToken!==speechGeneration)return;await playSpeechAudio(result.audio);}},()=>{});
  if(s.autoListen&&s.screen==='conversation')setTimeout(()=>{if(s.autoListen&&!s.busy&&!s.recording)void toggleRecording();},0);
}
async function ensureSpeechPrivacy():Promise<boolean>{
  if(!isWechat)return true;
  const privacy=await new Promise<WechatMiniprogram.GetPrivacySettingSuccessCallbackResult>((resolve,reject)=>platform.getPrivacySetting({success:resolve,fail:reject})).catch(()=>null);
  if(privacy?.needAuthorization){s.privacyRequired=true;s.privacyContractName=privacy.privacyContractName||'隐私保护指引';return false;}return true;
}
async function toggleRecording(){
  if(s.recording){active?.stop();return;}if(s.busy||!s.familyId)return;if(!(await ensureSpeechPrivacy()))return;
  const owner=storageScope(),family=s.familyId,token=epoch;
  try{
    active=await startSpeechRecording();if(!still(owner,family,token)){active.stop();active=null;return;}s.recording=true;
    const recorded=await active.result;active=null;s.recording=false;if(!still(owner,family,token)||!recorded.chunks.length)return;
    let transcript='';await busyWork(async current=>{for(const chunk of recorded.chunks){const result=await speechApi.transcribe(current,chunk,recorded.format,'mixed');transcript+=result.text;}return transcript.trim();},text=>{if(text){s.chatText=[s.chatText,text].filter(Boolean).join(' ');setTimeout(()=>{void sendChat();},0);}else s.error='没有识别到内容，请再试一次。';});
  }catch(error){active=null;s.recording=false;if(still(owner,family,token))fail(error);}
}
function startConversation(){if(s.pending){s.error='上次请求结果尚未确认，请先查询原请求。';return;}s.messages=[];s.autoListen=true;showScreen('conversation');void sendChat(s.practiceSeed?`Let's practice this selected text: ${s.practiceSeed}`:'Please start with a friendly, simple English question for this topic.');}
async function sendChat(override?:string){
  const text=(override||s.chatText).trim();if(!text||s.pending||s.busy)return;
  const transcript=s.messages.map(item=>`${item.role==='user'?'Learner':'Mia'}: ${item.english}`).join('\n');
  const pending=setPending('chat',`${transcript}${transcript?'\n':''}Learner: ${text}`,s.direction);if(!pending)return;
  if(!override)s.messages.push({role:'user',english:text,chinese:''});await runPending();
}
async function requestHelp(kind:'slow'|'explain'){
  if(s.recording){s.error='请先结束本轮录音';return;}
  if(s.busy){s.autoListen=false;speechGeneration++;stopSpeechPlayback();}
  if(kind==='slow'){s.slowNext=true;s.chatText='Could you repeat that more slowly, please?';}
  else s.chatText='What does your last sentence mean in Chinese?';
  while(s.busy)await new Promise(resolve=>setTimeout(resolve,20));
  await sendChat();
}
async function abandonPending(){const result=await uni.showModal({title:'放弃查询原请求？',content:'原请求如果已被云端接收，完成后仍可能保存到家庭学习记录。',confirmText:'放弃查询'});if(!result.confirm)return;s.pending=null;platform.removeStorageSync(pendingKey(storageScope(),s.familyId));s.error='';}
function pauseConversation(){s.autoListen=false;speechGeneration++;if(s.recording){epoch++;active?.stop();active=null;s.recording=false;return;}stopSpeechPlayback();}
function resumeConversation(){s.autoListen=true;void toggleRecording();}
async function interruptAssistant(){s.autoListen=true;speechGeneration++;stopSpeechPlayback();while(s.busy)await new Promise(resolve=>setTimeout(resolve,20));if(s.autoListen&&!s.recording)await toggleRecording();}
function agreePrivacy(){s.privacyRequired=false;void toggleRecording();}
function declinePrivacy(){s.privacyRequired=false;}
async function endConversation(){s.autoListen=false;speechGeneration++;active?.stop();active=null;s.recording=false;stopSpeechPlayback();const transcript=s.messages.map(item=>`${item.role==='user'?'我':'Mia'}：${item.english}`).join('\n');if(!transcript){showScreen('home');return;}const pending=setPending('feedback',transcript,s.direction);if(pending)await runPending();}
function beginConversation(seed=''){showScreen('conversationSetup');s.scenario='日常聊天';s.level='初级';s.practiceSeed=seed;}
function openSection(screen:'home'|'words'|'history'){
  if(s.screen==='conversation'&&(s.recording||s.autoListen||s.busy)){
    epoch++;speechGeneration++;s.autoListen=false;stopSpeechPlayback();active?.stop();active=null;s.recording=false;s.busy=false;
  }
  showScreen(screen);
}
function back(){
  if(s.privacyRequired){s.privacyRequired=false;return;}
  if(s.recording||s.busy){if(s.screen==='conversation'&&s.autoListen)pauseConversation();return;}
  if(s.cropOpen){s.cropOpen=false;s.cropGesture=null;return;}
  if(s.screen==='conversation'&&s.autoListen){pauseConversation();return;}
  if(s.screen==='home'){if(getCurrentPages().length>1)uni.navigateBack();else uni.reLaunch({url:APP_ROUTES.home});return;}
  s.screen=screenHistory.pop()||'home';s.error='';stopSpeechPlayback();
}
onShow(()=>{disposed=false;void refresh();});
onHide(()=>{epoch++;translationSyncs={};speechGeneration++;stopSpeechPlayback();if(active){active.stop();active=null;}s.recording=false;s.autoListen=false;s.busy=false;s.syncingHistory=false;s.syncHistoryError='';s.syncHistoryCursor='';s.syncingWords=false;s.syncWordsError='';s.syncWordsCursor='';});
onUnload(()=>{disposed=true;epoch++;stopSpeechPlayback();active?.stop();active=null;unsubscribe();reset();});
onBackPress(()=>{if(s.screen!=='home'||s.busy||s.recording||s.privacyRequired||s.cropOpen){back();return true;}return false;});
</script>

<template>
  <view v-if="true" class="en-page" :style="topInsetStyle">
    <view class="en-bar"><button class="en-back" @tap="back"><image src="/static/icons/english/back.svg" mode="aspectFit"/></button><text class="en-bar-title">{{s.screen==='home'?'英语学习':s.screen==='input'?'输入翻译':s.screen==='photo'?'拍照翻译':s.screen==='result'?'翻译结果':s.screen==='words'?'家庭单词本':s.screen==='history'||s.screen==='historyEdit'?'学习记录':s.screen==='conversation'||s.screen==='conversationSetup'?'实时英语对话':s.screen==='feedback'?'练习反馈':'编辑词条'}}</text><view class="en-bar-spacer"/></view>
    <scroll-view class="en-scroll" scroll-y>
      <view class="en-content">
        <view v-if="s.loading" class="en-muted">正在打开英语学习…</view>
        <view v-if="s.error" class="en-error">{{s.error}} <button v-if="s.pending" class="en-link" :disabled="s.busy" @tap="runPending(true)">查询原请求</button><button v-if="s.pending&&(s.pending.action!=='photo'||s.pending.base64)" class="en-link" :disabled="s.busy" @tap="runPending(false)">用原内容重试</button><button v-if="s.pending" class="en-link" :disabled="s.busy" @tap="abandonPending">放弃查询</button><button v-if="!s.familyId" class="en-link" @tap="refresh">重新加载</button></view>
        <template v-if="s.familyId">
          <template v-if="s.screen==='home'">
            <view v-if="s.pending" class="en-error">上次操作结果待确认。<button class="en-link" :disabled="s.busy" @tap="runPending(true)">查询原请求</button><button v-if="s.pending.action!=='photo'||s.pending.base64" class="en-link" :disabled="s.busy" @tap="runPending(false)">用原内容重试</button><button class="en-link" :disabled="s.busy" @tap="abandonPending">放弃查询</button></view>
            <text class="en-title">把英语，带进生活。</text><text class="en-muted en-lead">看懂身边的文字，也自在开口。</text>
            <view class="en-hero"><view class="en-caption"><image class="en-icon-small" src="/static/icons/english/mic.svg" mode="aspectFit"/>和 Mia 练英语</view><text class="en-hero-quote">Tell me about your day.</text><text class="en-muted">从今天的小事开始，慢慢聊起来。</text><button class="en-primary" @tap="beginConversation()">开始实时对话</button></view>
            <view class="en-grid"><button class="en-card en-tile" @tap="choosePhoto"><image class="en-icon" src="/static/icons/english/camera.svg" mode="aspectFit"/><text class="en-card-title">拍照翻译</text><text class="en-muted">菜单、包装、课文</text></button><button class="en-card en-tile" @tap="openInput"><image class="en-icon" src="/static/icons/english/edit.svg" mode="aspectFit"/><text class="en-card-title">输入翻译</text><text class="en-muted">输入或粘贴文字</text></button></view>
            <view class="en-row"><text class="en-section">最近学习</text><button class="en-link" @tap="showScreen('history')">全部记录 ›</button></view>
            <button v-if="s.history.length" class="en-card en-history-card" @tap="editHistory(s.history[0])"><text class="en-card-title">{{s.history[0].sourceText}}</text><text class="en-muted">{{directionLabel(s.history[0].direction)}} · 家庭共享</text></button><view v-else class="en-card en-empty">还没有翻译记录。</view><text v-if="s.syncingHistory" class="en-muted">正在同步其余学习记录…</text><view v-else-if="s.syncHistoryError" class="en-error">{{s.syncHistoryError}} <button class="en-link" @tap="retryTranslationSync('history')">重试同步</button></view>
            <button class="en-secondary" @tap="showScreen('words')"><image class="en-icon-small" src="/static/icons/english/star.svg" mode="aspectFit"/>打开家庭单词本（{{s.words.length}}）</button>
          </template>
          <template v-else-if="s.screen==='input'">
            <text class="en-title en-small-title">不必拍照，输入或粘贴就能翻译。</text>
            <view class="en-segment"><button :class="['en-segment-item',{active:s.direction==='en-zh'}]" @tap="rememberDirection('en-zh')">英语 → 中文</button><button :class="['en-segment-item',{active:s.direction==='zh-en'}]" @tap="rememberDirection('zh-en')">中文 → 英语</button></view>
            <view class="en-card en-editor"><textarea v-model="s.inputText" class="en-textarea" maxlength="3000" :placeholder="s.direction==='en-zh'?'请输入或粘贴英文':'请输入或粘贴中文'" auto-height/><text class="en-muted">{{s.inputText.length}} / 3000</text><button class="en-link" @tap="s.inputText=''">清空</button></view>
            <button class="en-primary" :disabled="s.busy" @tap="translateText">{{s.busy?'正在翻译…':'开始翻译'}}</button><button class="en-secondary" @tap="showScreen('home')">返回英语学习</button>
          </template>
          <template v-else-if="s.screen==='photo'">
            <text class="en-title en-small-title">拍下文字，看看它在说什么。</text><view class="en-segment"><button :class="['en-segment-item',{active:s.direction==='en-zh'}]" @tap="rememberDirection('en-zh')">英语 → 中文</button><button :class="['en-segment-item',{active:s.direction==='zh-en'}]" @tap="rememberDirection('zh-en')">中文 → 英语</button></view>
            <image v-if="s.photoPath" class="en-photo" :src="s.photoPath" mode="aspectFit"/><view class="en-actions"><button class="en-pill" :disabled="s.busy" @tap="openCrop">裁剪区域</button><button class="en-pill" :disabled="s.busy" @tap="rotatePhoto">旋转 90°</button><button class="en-pill" :disabled="s.busy" @tap="choosePhoto">重新拍摄 / 选择照片</button></view><text class="en-muted en-note">确认后只提交当前选定区域，图片不会加入家庭记录。</text><button class="en-primary" :disabled="s.busy" @tap="translatePhoto">{{s.busy?'正在处理…':'识别并翻译'}}</button>
          </template>
          <template v-else-if="s.screen==='result'">
            <view class="en-segment en-result-segment"><button class="en-segment-item active">{{directionLabel(s.resultDirection)}}</button><button class="en-segment-item" @tap="swapResult">切换方向</button></view>
            <view v-if="s.resultSource==='photo'&&s.photoPath" class="en-card en-photo-row"><image :src="s.photoPath" mode="aspectFill"/><view><text class="en-caption">原图文字</text><button class="en-link" @tap="correctSource">修改识别原文</button></view></view>
            <view class="en-card en-result-card"><text class="en-caption">原文</text><text class="en-result-source">{{s.sourceText}}</text><button class="en-link" @tap="copy(s.sourceText)">复制原文</button></view>
            <view class="en-card en-result-card"><text class="en-caption">译文</text><text class="en-result-target">{{s.targetText}}</text><view class="en-actions"><button class="en-pill" @tap="copy(s.targetText)">复制译文</button><button class="en-pill" @tap="speakEnglish(englishResult)"><image class="en-icon-small" src="/static/icons/english/speaker.svg" mode="aspectFit"/>播放英文</button><button class="en-pill" @tap="submitWord"><image class="en-icon-small" src="/static/icons/english/star.svg" mode="aspectFit"/>加入单词本</button></view>
              <view class="en-word-chips"><template v-for="(token,index) in englishTokens" :key="index"><text v-if="/^\s+$/.test(token)" class="en-token-space">{{token}}</text><button v-else-if="/[A-Za-z]/.test(token)" class="en-token" @tap="lookupWord(token)">{{token}}</button><text v-else class="en-token-punctuation">{{token}}</text></template></view><view class="en-lookup-row"><input v-model="s.lookupTerm" maxlength="120" placeholder="也可以输入短语查义"/><button class="en-link" :disabled="s.busy" @tap="lookupWord(s.lookupTerm)">查词</button></view>
              <view v-if="englishSentences.length" class="en-sentence-list"><view v-for="(sentence,index) in englishSentences" :key="index" class="en-sentence-row"><text>{{sentence}}</text><button class="en-link" @tap="explainSentence(sentence)">讲解这句</button></view></view>
              <view v-if="s.study" class="en-study-panel"><view class="en-study-head"><view><text class="en-ai-label">AI语境释义</text><text class="en-study-word">{{s.study.word}}</text><text class="en-muted">{{s.study.partOfSpeech}} {{s.study.pronunciation}}</text></view><button class="en-pill" @tap="speakEnglish(s.study.word)">🔊 发音</button></view><text class="en-word-meaning">{{s.study.meaning}}</text><text class="en-word-sentence">{{s.study.example}}</text><text class="en-muted">{{s.study.exampleMeaning}}</text><button class="en-link" @tap="addStudyWord">加入家庭单词本</button></view>
              <view v-if="s.explanation" class="en-study-panel"><text class="en-ai-label">AI句子讲解</text><text class="en-study-word">{{s.explanation.sentence}}</text><text class="en-word-meaning">{{s.explanation.meaning}}</text><text class="en-muted">{{s.explanation.structure}}</text><view v-for="phrase in s.explanation.keyPhrases" :key="phrase.phrase" class="en-phrase-row"><text>{{phrase.phrase}}</text><text class="en-muted">{{phrase.meaning}}</text></view></view>
            </view>
            <text class="en-muted">{{s.resultId?'已保存到家庭学习记录':'正在保存记录…'}} · {{directionLabel(s.resultDirection)}}</text><button v-if="!s.resultId" class="en-link" :disabled="s.busy" @tap="saveCurrentResult">重试保存记录</button><button class="en-primary" @tap="beginConversation(s.resultDirection==='en-zh'?s.sourceText:s.targetText)">把这段文字带入口语练习</button><button class="en-secondary" @tap="showScreen('home')">完成</button>
          </template>
          <template v-else-if="s.screen==='words'">
            <text class="en-title">家庭单词本</text><text class="en-muted">全家共享查看和维护。</text><text v-if="s.syncingWords" class="en-muted">正在同步其余家庭单词…</text><view v-else-if="s.syncWordsError" class="en-error">{{s.syncWordsError}} <button class="en-link" @tap="retryTranslationSync('word')">重试同步</button></view><input v-model="s.search" class="en-search" placeholder="搜索单词、释义或例句"/>
            <view v-for="item in filteredWords" :key="item.id" class="en-card en-word-card"><view class="en-word-head"><text class="en-word">{{item.word}}</text><button class="en-link" @tap="speakEnglish(item.word||'')"><image class="en-icon-small" src="/static/icons/english/speaker.svg" mode="aspectFit"/></button></view><text class="en-word-meaning">{{item.meaning}}</text><text class="en-word-sentence">{{item.sentence}}</text><text class="en-muted en-note">{{accountLabel(item.createdBy)}}添加 · 来源原句：{{item.sourceText}}</text><view class="en-actions"><button class="en-pill" @tap="editWord(item)">编辑</button><button class="en-pill" @tap="deleteWord(item)">删除</button><button class="en-pill" @tap="beginConversation(item.word||'')">用它练习</button></view></view>
            <view v-if="!filteredWords.length" class="en-card en-empty">还没有保存词条。翻译后可以加入单词本。</view>
          </template>
          <template v-else-if="s.screen==='history'">
            <text class="en-title">学习记录</text><text v-if="s.syncingHistory" class="en-muted">正在同步其余学习记录…</text><view v-else-if="s.syncHistoryError" class="en-error">{{s.syncHistoryError}} <button class="en-link" @tap="retryTranslationSync('history')">重试同步</button></view><view class="en-segment"><button :class="['en-segment-item',{active:!s.directionFilter}]" @tap="s.directionFilter=''">全部</button><button :class="['en-segment-item',{active:s.directionFilter==='en-zh'}]" @tap="s.directionFilter='en-zh'">英译中</button><button :class="['en-segment-item',{active:s.directionFilter==='zh-en'}]" @tap="s.directionFilter='zh-en'">中译英</button></view>
            <view v-for="item in filteredHistory" :key="item.id" class="en-card en-history-item"><text class="en-caption">{{item.source==='photo'?'拍照翻译':'输入翻译'}} · {{directionLabel(item.direction)}} · {{accountLabel(item.createdBy)}}创建</text><text class="en-card-title">{{item.sourceText}}</text><text class="en-muted">{{item.targetText}}</text><view class="en-actions"><button class="en-pill" @tap="editHistory(item)">查看 / 修改</button><button class="en-pill" @tap="deleteHistory(item)">删除</button></view></view>
            <view v-if="!filteredHistory.length" class="en-card en-empty">暂无记录。</view><button class="en-secondary" @tap="showScreen('words')">打开家庭单词本</button>
          </template>
          <template v-else-if="s.screen==='wordEdit'">
            <text class="en-title">{{s.editingWord?'编辑家庭词条':'保存到家庭单词本'}}</text><view class="en-card en-editor"><text class="en-label">单词 / 短语</text><input v-model="s.wordForm.word" maxlength="120" placeholder="例如 reservation"/><text class="en-label">语境释义</text><textarea v-model="s.wordForm.meaning" maxlength="1200" auto-height placeholder="例如：预订；预约"/><text class="en-label">例句</text><textarea v-model="s.wordForm.sentence" maxlength="3000" auto-height placeholder="填写原句或示例句"/><text class="en-label">来源原句</text><textarea v-model="s.wordForm.sourceText" maxlength="3000" auto-height/></view><button class="en-primary" :disabled="s.busy" @tap="saveWord">保存</button><button class="en-secondary" @tap="showScreen(s.editingWord?'words':'result',true)">取消</button>
          </template>
          <template v-else-if="s.screen==='historyEdit'">
            <text class="en-title">翻译记录</text><view class="en-card en-editor"><text class="en-caption">{{s.editingHistory?directionLabel(s.editingHistory.direction):''}} · 家庭成员可见</text><textarea v-model="s.historyForm.sourceText" class="en-textarea" maxlength="12000" auto-height placeholder="原文"/><textarea v-model="s.historyForm.targetText" class="en-textarea" maxlength="24000" auto-height placeholder="译文"/></view><button class="en-primary" :disabled="s.busy" @tap="saveHistory">保存修改</button><button class="en-secondary" @tap="showScreen('history',true)">返回记录</button>
          </template>
          <template v-else-if="s.screen==='conversationSetup'">
            <text class="en-title">选一个话题，开始开口。</text><view class="en-card"><text class="en-label">练习场景</text><view class="en-actions"><button v-for="item in ['日常聊天','餐厅点餐','旅行问路','自我介绍','购物']" :key="item" :class="['en-pill',{selected:s.scenario===item}]" @tap="s.scenario=item">{{item}}</button></view><text class="en-label">英语难度</text><view class="en-actions"><button v-for="item in ['初级','中级','进阶']" :key="item" :class="['en-pill',{selected:s.level===item}]" @tap="s.level=item as '初级'|'中级'|'进阶'">{{item}}</button></view></view><button class="en-primary" @tap="startConversation">开始对话</button><text class="en-muted en-note">语音按轮次录制并转写；切到后台或暂停时会停止收音。</text>
          </template>
          <template v-else-if="s.screen==='conversation'">
            <view class="en-call-state"><text class="en-call-dot"></text><text>{{s.recording?'正在听你说…':s.busy?'Mia 正在准备回应…':s.autoListen?'已连接 · '+s.scenario:'已暂停 · '+s.scenario}}</text></view>
            <view v-for="(item,index) in s.messages" :key="index" :class="['en-bubble',{mine:item.role==='user'}]"><text class="en-caption">{{item.role==='user'?'我':item.role==='assistant'?'Mia · AI 英语陪练':'表达提示'}}</text><text class="en-bubble-en">{{item.english}}</text><text v-if="item.chinese" class="en-muted">{{item.chinese}}</text></view>
            <view class="en-card en-chat-input"><textarea v-model="s.chatText" maxlength="1000" auto-height placeholder="输入英文，或点麦克风说一句"/><view class="en-actions"><button class="en-pill" @tap="requestHelp('slow')">慢一点</button><button class="en-pill" @tap="requestHelp('explain')">请用中文解释</button></view></view>
            <view class="en-actions"><button v-if="s.recording" class="en-secondary en-action-button" @tap="toggleRecording">结束本轮</button><button v-else class="en-secondary en-action-button" @tap="s.busy?interruptAssistant():s.autoListen?pauseConversation():resumeConversation()">{{s.busy?'打断并开始说话':s.autoListen?'暂停收音':'继续收音'}}</button><button class="en-primary en-action-button" :disabled="s.busy||s.recording" @tap="sendChat()">发送</button></view><text class="en-muted en-note">每轮最长60秒，识别后由 Mia 接话，再自动继续收音。切到后台会暂停。</text><button class="en-end" :disabled="s.busy||s.recording" @tap="endConversation">结束并查看反馈</button>
          </template>
          <template v-else-if="s.screen==='feedback'"><text class="en-title">这次练得不错。</text><view class="en-card en-result-card"><text class="en-caption">练习反馈</text><text class="en-result-target">{{s.feedback}}</text></view><button class="en-primary" @tap="beginConversation()">再练一次</button><button class="en-secondary" @tap="showScreen('home')">回到英语学习</button></template>
        </template>
      </view>
    </scroll-view>
    <canvas canvas-id="english-crop-canvas" :width="s.cropCanvasWidth" :height="s.cropCanvasHeight" :style="{width:`${s.cropCanvasWidth}px`,height:`${s.cropCanvasHeight}px`}" class="en-hidden-canvas"/>
    <view v-if="s.cropOpen" class="en-crop-mask"><view class="en-crop-panel"><text class="en-card-title">调整识别区域</text><text class="en-muted">拖动四角框选需要翻译的文字。</text><view class="en-crop-stage" :style="{width:`${s.cropViewWidth}px`,height:`${s.cropViewHeight}px`}" @touchmove.prevent="cropTouchMove" @touchend="cropTouchEnd" @touchcancel="cropTouchEnd"><image :src="s.photoPath" mode="scaleToFill"/><view class="en-crop-selection" :style="cropRectStyle"><view class="en-crop-handle nw" @touchstart.stop.prevent="cropTouchStart('nw',$event)"/><view class="en-crop-handle ne" @touchstart.stop.prevent="cropTouchStart('ne',$event)"/><view class="en-crop-handle sw" @touchstart.stop.prevent="cropTouchStart('sw',$event)"/><view class="en-crop-handle se" @touchstart.stop.prevent="cropTouchStart('se',$event)"/></view></view><view class="en-actions"><button class="en-pill" @tap="s.cropOpen=false">取消</button><button class="en-primary en-crop-confirm" :disabled="s.busy" @tap="useCrop">使用此区域</button></view></view></view>
    <view v-if="s.familyId" class="en-bottom"><button :class="['en-bottom-item',{active:s.screen==='home'||s.screen==='input'||s.screen==='photo'||s.screen==='result'}]" @tap="openSection('home')"><image src="/static/icons/english/book.svg" mode="aspectFit"/><text>学习</text></button><button :class="['en-bottom-item',{active:s.screen==='words'||s.screen==='wordEdit'}]" @tap="openSection('words')"><image src="/static/icons/english/star.svg" mode="aspectFit"/><text>单词本</text></button><button :class="['en-bottom-item',{active:s.screen==='history'||s.screen==='historyEdit'}]" @tap="openSection('history')"><image src="/static/icons/english/history.svg" mode="aspectFit"/><text>记录</text></button></view>
    <view v-if="s.privacyRequired" class="en-privacy-mask"><view class="en-privacy-dialog"><text class="en-card-title">开始录音前，请阅读</text><text class="en-muted">仅在你主动开始英语对话时采集声音，用于本次语音识别；原始录音不会保存到家庭记录。</text><text class="en-link" @tap="platform.openPrivacyContract()">{{s.privacyContractName}}</text><button v-if="isWechat" class="en-primary" open-type="agreePrivacyAuthorization" @agreeprivacyauthorization="agreePrivacy">同意并开始录音</button><button v-else class="en-primary" @tap="agreePrivacy">同意并开始录音</button><button class="en-secondary" @tap="declinePrivacy">暂不使用</button></view></view>
  </view>
</template>

<style>
.en-page{height:100vh;display:flex;flex-direction:column;background:#f8f7f2;color:#283d31;box-sizing:border-box}.en-bar{height:92rpx;flex-shrink:0;display:flex;align-items:center;gap:20rpx;padding:0 34rpx;font-size:34rpx;font-weight:600}.en-back{padding:0;width:48rpx;background:transparent;display:flex;align-items:center;justify-content:center}.en-back image{width:40rpx;height:40rpx}.en-link{padding:8rpx 0;background:transparent;color:#456b53;font-size:24rpx}.en-bar .en-link{margin-left:auto}.en-scroll{flex:1;height:0}.en-content{padding:34rpx 40rpx 48rpx;display:flex;flex-direction:column;gap:22rpx}.en-title{font-size:48rpx;line-height:1.45;font-weight:700}.en-small-title{font-size:36rpx}.en-muted{font-size:25rpx;line-height:1.7;color:#7a8478}.en-lead{margin-top:-16rpx}.en-hero{padding:32rpx;background:#eaf0e6;border-radius:34rpx;display:flex;flex-direction:column;gap:22rpx}.en-caption{font-size:24rpx;color:#456b53}.en-hero .en-caption,.en-secondary,.en-pill{display:flex;align-items:center;gap:10rpx}.en-icon-small{width:30rpx;height:30rpx;vertical-align:middle}.en-hero-quote{font-size:42rpx;line-height:1.35;font-weight:700}.en-primary,.en-secondary{width:100%;min-height:88rpx;padding:18rpx 22rpx;border-radius:26rpx;font-size:29rpx;line-height:1.35;white-space:normal}.en-primary{background:#456b53;color:#fffefa}.en-secondary{background:#eaf0e6;color:#456b53;margin-top:10rpx}.en-grid{display:flex;gap:22rpx}.en-card{background:#fffefa;border:1rpx solid #e4e7dc;border-radius:30rpx;padding:30rpx}.en-tile{flex:1;min-height:200rpx;display:flex;align-items:flex-start;flex-direction:column;gap:12rpx;text-align:left}.en-icon{width:52rpx;height:52rpx;flex:none}.en-card-title{font-size:29rpx;font-weight:600;line-height:1.5;word-break:break-word}.en-row{display:flex;justify-content:space-between;align-items:center}.en-section{font-size:32rpx;font-weight:700}.en-history-card{width:100%;text-align:left;display:flex;flex-direction:column;gap:8rpx}.en-empty{text-align:center;color:#7a8478;font-size:26rpx}.en-error{padding:24rpx;background:#faeee8;border-radius:24rpx;color:#9b4d38;font-size:26rpx;line-height:1.7}.en-segment{display:flex;gap:16rpx}.en-segment-item{flex:1;min-height:66rpx;border-radius:22rpx;background:#fffefa;color:#456b53;font-size:24rpx}.en-segment-item.active{background:#456b53;color:#fffefa}.en-editor{display:flex;flex-direction:column;gap:20rpx}.en-textarea{width:100%;min-height:280rpx;font-size:29rpx;line-height:1.65}.en-editor input,.en-editor textarea{font-size:28rpx;line-height:1.6}.en-photo{height:600rpx;width:100%;border-radius:28rpx;background:#eeeee8}.en-note{font-size:22rpx}.en-result-segment .en-segment-item:first-child{flex:1.1}.en-result-card{display:flex;flex-direction:column;gap:18rpx}.en-result-source,.en-result-target{white-space:pre-wrap;word-break:break-word;font-size:30rpx;line-height:1.75}.en-result-target{color:#456b53}.en-actions{display:flex;flex-wrap:wrap;gap:12rpx}.en-pill{padding:12rpx 20rpx;border:1rpx solid #dbe5d7;border-radius:24rpx;background:#fffefa;color:#456b53;font-size:23rpx}.en-pill.selected{background:#eaf0e6;border-color:#456b53}.en-photo-row{display:flex;align-items:center;gap:18rpx}.en-photo-row image{width:100rpx;height:100rpx;border-radius:18rpx}.en-search{height:82rpx;padding:0 24rpx;background:#fffefa;border:1rpx solid #e4e7dc;border-radius:22rpx;font-size:26rpx}.en-word-card,.en-history-item{display:flex;flex-direction:column;gap:14rpx}.en-word-head{display:flex;align-items:center}.en-word{font-size:44rpx;font-weight:700}.en-word-head .en-link{margin-left:auto}.en-word-meaning{font-size:29rpx;color:#456b53}.en-word-sentence{font-size:26rpx;line-height:1.7}.en-label{font-size:25rpx;font-weight:600;color:#456b53}.en-bottom{height:112rpx;flex-shrink:0;display:flex;justify-content:space-around;background:#fffefa;border-top:1rpx solid #e4e7dc;padding-bottom:env(safe-area-inset-bottom)}.en-bottom-item{flex:1;background:transparent;color:#7a8478;font-size:32rpx;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6rpx}.en-bottom-item image{width:36rpx;height:36rpx;opacity:.6}.en-bottom-item text{font-size:22rpx}.en-bottom-item.active{color:#456b53;font-weight:600}.en-bottom-item.active image{opacity:1}.en-call-state{display:flex;align-items:center;gap:14rpx;padding:22rpx;background:#eaf0e6;border-radius:30rpx;color:#456b53;font-size:25rpx}.en-call-dot{width:16rpx;height:16rpx;background:#456b53;border-radius:50%}.en-bubble{align-self:flex-start;max-width:88%;padding:24rpx;background:#fffefa;border-radius:28rpx;display:flex;flex-direction:column;gap:10rpx}.en-bubble.mine{align-self:flex-end;background:#eaf0e6}.en-bubble-en{font-size:30rpx;line-height:1.6}.en-chat-input{display:flex;flex-direction:column;gap:16rpx}.en-chat-input textarea{min-height:100rpx;font-size:27rpx}.en-action-button{flex:1;width:auto;margin:0}.en-end{margin:12rpx auto 0;background:transparent;color:#9b4d38;font-size:24rpx}.en-end[disabled]{opacity:.5}.en-privacy-mask{position:fixed;inset:0;z-index:20;background:rgba(30,40,34,.46);display:flex;align-items:center;justify-content:center;padding:36rpx}.en-privacy-dialog{width:100%;padding:36rpx;background:#fffefa;border-radius:30rpx;display:flex;flex-direction:column;gap:22rpx}
.en-token{display:inline-flex;margin:4rpx 5rpx;padding:4rpx 9rpx;background:#f1f4ed;border-radius:12rpx;color:#456b53;font-size:26rpx;line-height:1.5}.en-token-space{white-space:pre}.en-token-punctuation{font-size:27rpx}.en-word-chips{line-height:2.2}.en-sentence-list{display:flex;flex-direction:column;gap:8rpx;margin-top:10rpx}.en-sentence-row{display:flex;align-items:center;justify-content:space-between;gap:12rpx;padding:10rpx 0;border-top:1rpx solid #e7e9e2}.en-sentence-row>text{flex:1;font-size:26rpx;line-height:1.6}.en-study-panel{display:flex;flex-direction:column;gap:12rpx;padding:22rpx;background:#f3f5ef;border-radius:22rpx}.en-study-head{display:flex;align-items:center;justify-content:space-between;gap:16rpx}.en-study-head>view{display:flex;flex-direction:column;gap:4rpx}.en-study-word{font-size:31rpx;font-weight:700;color:#283d31}.en-phrase-row{display:flex;justify-content:space-between;gap:18rpx;padding-top:10rpx;border-top:1rpx solid #e1e7db}.en-crop-mask{position:fixed;inset:0;z-index:30;background:rgba(25,34,29,.72);display:flex;align-items:center;justify-content:center;padding:24px}.en-crop-panel{max-width:100%;padding:20px;background:#fffefa;border-radius:18px;display:flex;flex-direction:column;gap:12px;align-items:flex-start}.en-crop-stage{position:relative;overflow:hidden;align-self:center;touch-action:none}.en-crop-stage>image{position:absolute;inset:0;width:100%;height:100%}.en-crop-selection{position:absolute;box-sizing:border-box;border:2px solid #fff;box-shadow:0 0 0 9999px rgba(20,28,23,.55)}.en-crop-handle{position:absolute;width:18px;height:18px;border:2px solid #456b53;border-radius:50%;background:#fffefa;box-sizing:border-box;touch-action:none}.en-crop-handle.nw{left:-9px;top:-9px}.en-crop-handle.ne{right:-9px;top:-9px}.en-crop-handle.sw{left:-9px;bottom:-9px}.en-crop-handle.se{right:-9px;bottom:-9px}.en-crop-confirm{width:auto;min-width:120px;min-height:42px;padding:8px 14px;font-size:14px}.en-hidden-canvas{position:fixed;left:-10000px;top:-10000px;opacity:0;pointer-events:none}
.en-lookup-row{display:flex;align-items:center;gap:16rpx;padding:8rpx 0}.en-lookup-row input{flex:1;min-width:0;height:70rpx;padding:0 18rpx;background:#f8f7f2;border-radius:18rpx;font-size:25rpx}.en-ai-label{font-size:21rpx;color:#798579}
</style>
<style>
.en-back{flex:none}
.en-bar-title{flex:1;min-width:0;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.en-bar-spacer{width:48rpx;flex:none}
</style>
