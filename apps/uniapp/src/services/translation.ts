import { call } from './cloud';
import type { TranslationDirection, TranslationEntry, TranslationSource, TranslationWordStudy, TranslationSentenceExplanation } from '../../../../cloud/src/translation-model';
export type { TranslationDirection, TranslationEntry, TranslationSource, TranslationWordStudy, TranslationSentenceExplanation } from '../../../../cloud/src/translation-model';

const scoped = <T>(familyId: string, action: string, data: Record<string, unknown> = {}) => call<T>('translation', action, { ...data, expectedFamilyId: familyId });
export interface TranslationTaskResult { requestId: string; status: 'running' | 'succeeded' | 'failed' | 'unknown'; sourceText: string; targetText: string; error: string; entry?: TranslationEntry; study?: TranslationWordStudy; explanation?: TranslationSentenceExplanation }
export const translationApi = {
  list: (familyId: string, cursor = '') => scoped<{ items: TranslationEntry[]; cursor: string }>(familyId, 'list', { cursor, limit: 100 }),
  get: (familyId: string, entryId: string) => scoped<TranslationEntry>(familyId, 'get', { entryId }),
  create: (familyId: string, entry: { source: TranslationSource; direction: TranslationDirection; sourceText: string; targetText: string }, requestId: string) => scoped<TranslationEntry>(familyId, 'create', { entry, requestId }),
  update: (familyId: string, entryId: string, version: number, patch: Partial<TranslationEntry>) => scoped<TranslationEntry>(familyId, 'update', { entryId, version, patch }),
  remove: (familyId: string, entryId: string, version: number) => scoped<TranslationEntry>(familyId, 'delete', { entryId, version }),
  words: (familyId: string, cursor = '') => scoped<{ items: TranslationEntry[]; cursor: string }>(familyId, 'word.list', { cursor, limit: 100 }),
  wordCreate: (familyId: string, entry: { word: string; meaning: string; sentence: string; sourceText: string; direction: TranslationDirection; translationId: string }, requestId: string) => scoped<TranslationEntry>(familyId, 'word.create', { entry, requestId }),
  wordUpdate: (familyId: string, entryId: string, version: number, patch: Partial<TranslationEntry>) => scoped<TranslationEntry>(familyId, 'word.update', { entryId, version, patch }),
  wordRemove: (familyId: string, entryId: string, version: number) => scoped<TranslationEntry>(familyId, 'word.delete', { entryId, version }),
  text: (familyId: string, direction: TranslationDirection, text: string, requestId: string) => scoped<TranslationTaskResult>(familyId, 'ai.text', { direction, text, requestId }),
  photo: (familyId: string, direction: TranslationDirection, base64: string, mimeType: string, requestId: string) => scoped<TranslationTaskResult>(familyId, 'ai.photo', { direction, base64, mimeType, requestId }),
  chat: (familyId: string, text: string, level: '初级'|'中级'|'进阶', scenario: string, requestId: string) => scoped<TranslationTaskResult>(familyId, 'ai.chat', { text, level, scenario, requestId }),
  feedback: (familyId: string, text: string, level: '初级'|'中级'|'进阶', scenario: string, requestId: string) => scoped<TranslationTaskResult>(familyId, 'ai.feedback', { text, level, scenario, requestId }),
  lookup: (familyId: string, direction: TranslationDirection, term: string, context: string, requestId: string) => scoped<TranslationTaskResult>(familyId, 'ai.lookup', { direction, term, context, requestId }),
  explain: (familyId: string, direction: TranslationDirection, sentence: string, requestId: string) => scoped<TranslationTaskResult>(familyId, 'ai.explain', { direction, sentence, requestId }),
  aiGet: (familyId: string, requestId: string) => scoped<TranslationTaskResult>(familyId, 'ai.get', { requestId }),
};
