import cloud from 'wx-server-sdk';
import { createRepository } from './adapter';
import { createDeepSeekClient } from './deepseek';
import { createSpeechService } from './speech-service';
import { createSpeechAi } from './speech-ai';
import { createSpeechVoice } from './speech-voice';
import { createTencentVoice } from './speech-tencent';
import { BusinessError } from './service';
import { Input } from './model';

cloud.init({ env: 'wardrobe-dev-cloude-d5bv128b6099' });
const repo = createRepository();
const service = createSpeechService(repo);
const ai = createSpeechAi(repo, { provider: createDeepSeekClient({ apiKey: process.env.DEEPSEEK_API_KEY }) });
const voice = createSpeechVoice(repo, { provider: createTencentVoice({ credentials: () => ({ secretId: process.env.TENCENTCLOUD_SECRETID || '', secretKey: process.env.TENCENTCLOUD_SECRETKEY || '', token: process.env.TENCENTCLOUD_SESSIONTOKEN }) }) });
export async function invokeSpeech(event: Input) {
  try {
    const context = cloud.getWXContext(), input = { ...(event || {}) }; delete input.userInfo; delete input.tcbContext;
    const identity = { openid: context.OPENID || '', appid: context.APPID || '', source: context.SOURCE || '' };
    const action=String(input.action);
    return { ok: true, data: await (action.startsWith('voice.') ? voice.handle(input,identity) : action.startsWith('ai.') ? ai.handle(input, identity) : service.handle(input, identity)) };
  } catch (error) {
    if (error instanceof BusinessError) return { ok: false, error: { code: error.code, message: error.message } };
    console.error('SPEECH_DOMAIN_FAILED');
    return { ok: false, error: { code: 'INTERNAL_ERROR', message: '口才练习暂时不可用，请稍后重试' } };
  } finally {
    for (const key of ['WX_OPENID', 'WX_APPID', 'WX_UNIONID', 'OPENID', 'APPID', 'UNIONID', 'WX_CONTEXT_KEYS', 'TCB_SOURCE']) delete process.env[key];
  }
}
