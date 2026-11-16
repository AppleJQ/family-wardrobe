import { reactive,toRefs,ref } from 'vue';
import { onLoad,onShow,onHide,onUnload,onBackPress } from '@dcloudio/uni-app';
import { createPageInstance } from './page-state';
import { initFiles } from './files';
import { requireLogin,getSession } from '../services/session';
import {isWechat,setStorageOwner} from './runtime';
type Definition={data:Record<string,unknown>} & Record<string,any>;
export function usePage<D extends Definition>(factory:()=>D,route:string,options:{hydrateFiles?:boolean}={}){
  const definition=factory();const state=reactive(definition.data as D['data']);const instance=createPageInstance(definition,state as D['data']);
  const ownerId=getSession()?.userId||'';
  const currentAccount=()=>isWechat||(getSession()?.userId||'')===ownerId;
  const allowed=ref(false),initializing=ref(false),initializationError=ref('');
  let initialized=false;let initialShow=true;let cancelled=false;let initialQuery:Record<string,string|undefined>={};
  const handlers={...instance};
  for(const [key,value] of Object.entries(definition))if(typeof value==='function'){
    (handlers as Record<string,unknown>)[key]=(...args:unknown[])=>{
      if(!currentAccount()){cancelled=true;allowed.value=false;initializing.value=false;initializationError.value='';instance.onUnload?.();uni.reLaunch({url:'/pages/home/index'});return;}
      return (instance as Record<string,(...args:unknown[])=>unknown>)[key](...args);
    };
  }
  async function retryInitialization(){
    const returnTo=route+(initialQuery.section==='account'?'?section=account':'');
    if(cancelled||initializing.value||!currentAccount()||!requireLogin(returnTo))return;
    initializing.value=true;initializationError.value='';setStorageOwner(ownerId);
    try{
      if(options.hydrateFiles!==false)await initFiles();
      if(cancelled||!currentAccount())return;
      allowed.value=true;initialized=true;await instance.onLoad?.(initialQuery);
    }catch(error){
      if(!cancelled&&currentAccount()){
        initializationError.value=error instanceof Error?error.message:'无法读取本机草稿';
        uni.showToast({title:initializationError.value,icon:'none'});
      }
    }finally{initializing.value=false;}
  }
  onLoad(query=>{initialQuery=query||{};return retryInitialization();});
  onShow(()=>{if(initialShow){initialShow=false;return;}if(initialized&&requireLogin(route))void instance.onShow?.();});
  onHide(()=>instance.onHide?.());onUnload(()=>{cancelled=true;initializing.value=false;instance.onUnload?.();});
  onBackPress(event=>{if(event.from==='navigateBack')return false;if(state.saving||state.exporting||state.recognizingBatch||state.aiBusy){uni.showToast({title:'请等待当前操作完成',icon:'none'});return true;}return instance.handleBack?.()===true;});
  return {state,refs:toRefs(state as D['data']),handlers,allowed,initializing,initializationError,retryInitialization};
}
