import cloud from 'wx-server-sdk';
import { createRepository, createStorage } from './adapter';
import { createRecipeService } from './recipe-service';
import { createRecipeAi } from './recipe-ai';
import { createDeepSeekClient } from './deepseek';
import { BusinessError } from './service';
import type { Input } from './model';
cloud.init({env: 'wardrobe-dev-cloude-d5bv128b6099'});
const repo = createRepository(), storage = createStorage();
const provider = createDeepSeekClient({apiKey: process.env.DEEPSEEK_API_KEY});
const recipes = createRecipeService(repo, storage, {aiAvailable: provider.configured});
const ai = createRecipeAi(repo, storage, {provider, dailyLimit: Number(process.env.RECIPE_AI_DAILY_LIMIT || 30)});
export async function invokeRecipes(event: Input) {
  try {
    const context = cloud.getWXContext(), input = {...(event || {})}; delete input.userInfo; delete input.tcbContext;
    const identity = {openid: context.OPENID || '', appid: context.APPID || '', source: context.SOURCE || ''};
    return {ok: true, data: await (String(input.action).startsWith('ai.') ? ai.handle(input, identity) : recipes.handle(input, identity))};
  } catch (error) {
    if (error instanceof BusinessError) return {ok: false, error: {code: error.code, message: error.message}};
    console.error('RECIPE_DOMAIN_FAILED');
    return {ok: false, error: {code: 'INTERNAL_ERROR', message: '菜谱暂时不可用，请稍后重试'}};
  } finally {
    for (const key of ['WX_OPENID', 'WX_APPID', 'WX_UNIONID', 'OPENID', 'APPID', 'UNIONID', 'WX_CONTEXT_KEYS', 'TCB_SOURCE']) delete process.env[key];
  }
}
