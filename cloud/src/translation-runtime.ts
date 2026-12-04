import cloud from 'wx-server-sdk';
import { createRepository } from './adapter';
import { createDeepSeekClient } from './deepseek';
import { BusinessError } from './service';
import type { Input } from './model';
import { createTranslationAi } from './translation-ai';
import { createTranslationService } from './translation-service';

cloud.init({ env: 'wardrobe-dev-cloude-d5bv128b6099' });
const repo = createRepository(), service = createTranslationService(repo);
const ai = createTranslationAi(repo, { provider: createDeepSeekClient({ apiKey: process.env.DEEPSEEK_API_KEY }), dailyLimit: Number(process.env.TRANSLATION_AI_DAILY_LIMIT || 100) });
export async function invokeTranslation(event: Input) {
  try {
    const context = cloud.getWXContext(), input = { ...(event || {}) }; delete input.userInfo; delete input.tcbContext;
    const identity = { openid: context.OPENID || '', appid: context.APPID || '', source: context.SOURCE || '' };
    const action = String(input.action);
    return { ok: true, data: await (action.startsWith('ai.') ? ai.handle(input, identity) : service.handle(input, identity)) };
  } catch (error) {
    if (error instanceof BusinessError) return { ok: false, error: { code: error.code, message: error.message } };
    console.error('TRANSLATION_DOMAIN_FAILED');
    return { ok: false, error: { code: 'INTERNAL_ERROR', message: '英语学习暂时不可用，请稍后重试' } };
  } finally {
    for (const key of ['WX_OPENID', 'WX_APPID', 'WX_UNIONID', 'OPENID', 'APPID', 'UNIONID', 'WX_CONTEXT_KEYS', 'TCB_SOURCE']) delete process.env[key];
  }
}
