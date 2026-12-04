export type SpeechKind = 'script' | 'practice';
export interface SpeechWrite { kind: SpeechKind; title: string; body: string; favorite: boolean }
export interface SpeechEntry extends SpeechWrite { id: string; version: number; createdAt: number; updatedAt: number; createdBy: string; updatedBy: string }
export interface SpeechRecord extends SpeechWrite { _id: string; familyId: string; status: 'active' | 'deleted'; fingerprint: string; version: number; createdAt: number; updatedAt: number; createdBy: string; updatedBy: string }
export interface SpeechAiResult { requestId: string; status: 'running' | 'succeeded' | 'failed' | 'unknown'; title: string; content: string; error: string }
export interface SpeechAiRecord { _id: string; familyId: string; createdBy: string; createdAt: number; updatedAt: number; requestId: string; fingerprint: string; status: SpeechAiResult['status']; result: SpeechAiResult | null }
