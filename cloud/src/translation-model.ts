export type TranslationDirection = 'en-zh' | 'zh-en';
export type TranslationSource = 'text' | 'photo';
export interface TranslationHistoryWrite {
  type: 'history'; source: TranslationSource; direction: TranslationDirection; sourceText: string; targetText: string;
}
export interface TranslationWordWrite {
  type: 'word'; word: string; meaning: string; sentence: string; sourceText: string;
  direction: TranslationDirection; translationId: string;
}
export type TranslationWrite = TranslationHistoryWrite | TranslationWordWrite;
export interface TranslationEntry {
  id: string; type: TranslationWrite['type']; version: number; createdAt: number; updatedAt: number; createdBy: string; updatedBy: string;
  source?: TranslationSource; direction: TranslationDirection; sourceText: string; targetText?: string;
  word?: string; meaning?: string; sentence?: string; translationId?: string;
}
interface BaseTranslationRecord { _id: string; type: TranslationWrite['type']; version: number; createdAt: number; updatedAt: number }
export type TranslationRecord = TranslationWrite & BaseTranslationRecord & {
  familyId: string; status: 'active' | 'deleted'; fingerprint: string;
  createdBy: string; updatedBy: string;
};
export interface TranslationTaskResult {
  requestId: string; status: 'running' | 'succeeded' | 'failed' | 'unknown';
  sourceText: string; targetText: string; error: string;
  entry?: TranslationEntry;
  study?: TranslationWordStudy;
  explanation?: TranslationSentenceExplanation;
}
export interface TranslationWordStudy {
  word: string; partOfSpeech: string; pronunciation: string; meaning: string; example: string; exampleMeaning: string;
}
export interface TranslationSentenceExplanation {
  sentence: string; meaning: string; structure: string; keyPhrases: Array<{ phrase: string; meaning: string }>;
}
export interface TranslationAiRecord {
  _id: string; familyId: string; createdBy: string; createdAt: number; updatedAt: number;
  requestId: string; fingerprint: string; status: TranslationTaskResult['status']; result: TranslationTaskResult | null;
}
