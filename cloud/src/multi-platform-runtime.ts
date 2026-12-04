import cloud from 'wx-server-sdk';
import { createRepository, createStorage } from './adapter';
import { createAuthService } from './auth-service';
import { createGateway, configuredOrigins } from './gateway';
import { createService } from './service';
import { createAiService } from './ai-service';
import { createDeepSeekClient } from './deepseek';
import { createCiCutout } from './ci-cutout';
import { createCutoutService } from './cutout-service';
import { createPhotoCutoutService } from './photo-cutout-service';
import { Input } from './model';
import { checkAndroidUpdate } from './app-update';
import { createNotebookService } from './notebook-service';
import { readNotebookWechatConfig } from './notebook-reminders';
import { createGetuiClient, readGetuiConfig } from './getui';
import { createRecipeService } from './recipe-service';
import { createRecipeAi } from './recipe-ai';
import { createSpeechService } from './speech-service';
import { createSpeechAi } from './speech-ai';
import { createSpeechVoice } from './speech-voice';
import { createTencentVoice } from './speech-tencent';
import { createTranslationService } from './translation-service';
import { createTranslationAi } from './translation-ai';

cloud.init({ env: 'wardrobe-dev-cloude-d5bv128b6099' });
const repo = createRepository(), storage = createStorage(), business = createService(repo, storage);
const recipeProvider = createDeepSeekClient({ apiKey: process.env.DEEPSEEK_API_KEY });
const recipes = createRecipeService(repo, storage, { aiAvailable: recipeProvider.configured });
const recipeAi = createRecipeAi(repo, storage, { provider: recipeProvider, dailyLimit: Number(process.env.RECIPE_AI_DAILY_LIMIT || 30) });
const speech = createSpeechService(repo), speechAi = createSpeechAi(repo, { provider: recipeProvider });
const speechVoice = createSpeechVoice(repo, { provider: createTencentVoice({ credentials: () => ({ secretId: process.env.TENCENTCLOUD_SECRETID || '', secretKey: process.env.TENCENTCLOUD_SECRETKEY || '', token: process.env.TENCENTCLOUD_SESSIONTOKEN }) }) });
const translation = createTranslationService(repo);
const translationAi = createTranslationAi(repo, { provider: recipeProvider, dailyLimit: Number(process.env.TRANSLATION_AI_DAILY_LIMIT || 100) });
const ai = createAiService(repo, createDeepSeekClient({ apiKey: process.env.DEEPSEEK_API_KEY }), async fileID => {
  const result = await cloud.downloadFile({ fileID }); return result.fileContent;
});
const provider = createCiCutout({ bucket: 'family-wardrobe-cutout-1306311302', region: 'ap-shanghai', credentials: () => ({
  secretId: process.env.TENCENTCLOUD_SECRETID || '', secretKey: process.env.TENCENTCLOUD_SECRETKEY || '', token: process.env.TENCENTCLOUD_SESSIONTOKEN,
}) });
const cutout = createCutoutService(repo, provider, async fileId => {
  const urls = await storage.urls([fileId]); if (!urls[fileId]) throw new Error('IMAGE_UNAVAILABLE'); return urls[fileId];
}, { storage });
const photoCutout = createPhotoCutoutService(repo, provider);
const notebook = createNotebookService(repo, storage, {
  provider: createDeepSeekClient({ apiKey: process.env.DEEPSEEK_API_KEY }),
  dailyLimit: Number(process.env.NOTEBOOK_AI_DAILY_LIMIT || 30),
  wechatReminders: readNotebookWechatConfig(process.env),
  androidReminders: createGetuiClient(readGetuiConfig(process.env)),
});
const gateway = createGateway({
  updates: data => checkAndroidUpdate(data, process.env.ANDROID_UPDATE_RELEASE || ''),
  auth: createAuthService(repo), allowedOrigins: configuredOrigins(process.env.CLOUD_API_ALLOWED_ORIGINS || ''),
  clientIp: () => process.env.TCB_SOURCE_IP || '',
  wxIdentity: () => {
    const context = cloud.getWXContext();
    return { openid: context.OPENID || '', appid: context.APPID || '', source: context.SOURCE || '' };
  },
  dispatch: (group, input, identity) => {
    if (group === 'speech') return String(input.action).startsWith('voice.') ? speechVoice.handle(input,identity) : String(input.action).startsWith('ai.') ? speechAi.handle(input, identity) : speech.handle(input, identity);
    if (group === 'translation') return String(input.action).startsWith('ai.') ? translationAi.handle(input, identity) : translation.handle(input, identity);
    if (group === 'recipes') return String(input.action).startsWith('ai.') ? recipeAi.handle(input, identity) : recipes.handle(input, identity);
    if (group === 'notebook') return notebook.handle(input, identity);
    if (group === 'ai') return ai(input, identity);
    if (group === 'cutout') return (['getPhoto', 'processPhoto'].includes(String(input.action)) ? photoCutout : cutout)(input, identity);
    return business(group, input, identity);
  },
});
export async function invokeMultiPlatform(event: Input) {
  try { return await gateway(event); }
  finally {
    for (const key of ['WX_OPENID', 'WX_APPID', 'WX_UNIONID', 'OPENID', 'APPID', 'UNIONID', 'WX_CONTEXT_KEYS', 'TCB_SOURCE', 'TCB_SOURCE_IP']) delete process.env[key];
  }
}
