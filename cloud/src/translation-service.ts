import { identityUserId } from './identity';
import { Identity, Input, Repository, Unit } from './model';
import { recipeAuth } from './recipe-access';
import { recipeCanonical, recipeCheckVersion, recipeFail, recipeHash, recipeObject, recipePageLimit, recipeRequestId, recipeText } from './recipe-core';
import { TranslationDirection, TranslationEntry, TranslationRecord, TranslationSource, TranslationWrite } from './translation-model';

function write(value: unknown, type: TranslationWrite['type'], previous?: TranslationWrite): TranslationWrite {
  const input = recipeObject(value);
  const fields = type === 'history' ? ['source', 'direction', 'sourceText', 'targetText'] : ['word', 'meaning', 'sentence', 'sourceText', 'direction', 'translationId'];
  if (!Object.keys(input).length || Object.keys(input).some(key => !fields.includes(key) && key !== 'type')) return recipeFail('INVALID_INPUT', '内容包含不支持的字段');
  if (input.type !== undefined && input.type !== type) return recipeFail('INVALID_INPUT', '内容类型无效');
  const current = previous?.type === type ? previous as unknown as Record<string, unknown> : {};
  const valueOf = (key: string, max: number, optional = false) => recipeText(input[key] === undefined ? current[key] : input[key], max, optional);
  const direction = input.direction === undefined ? current.direction ?? (type === 'word' ? 'en-zh' : undefined) : input.direction;
  if (direction !== 'en-zh' && direction !== 'zh-en') return recipeFail('INVALID_INPUT', '翻译方向无效');
  if (type === 'history') {
    const source = input.source === undefined ? current.source : input.source;
    if (source !== 'text' && source !== 'photo') return recipeFail('INVALID_INPUT', '翻译来源无效');
    const sourceText = valueOf('sourceText', 12000), targetText = valueOf('targetText', 24000);
    return { type, source: source as TranslationSource, direction: direction as TranslationDirection, sourceText, targetText };
  }
  const word = valueOf('word', 120), meaning = valueOf('meaning', 1200), sentence = valueOf('sentence', 3000, true);
  const sourceText = valueOf('sourceText', 12000, true), translationId = valueOf('translationId', 120, true);
  return { type, word, meaning, sentence, sourceText, direction: direction as TranslationDirection, translationId };
}
function view(row: TranslationRecord): TranslationEntry {
  const shared = { id: row._id, type: row.type, direction: row.direction, sourceText: row.sourceText, version: row.version,
    createdAt: row.createdAt, updatedAt: row.updatedAt, createdBy: row.createdBy, updatedBy: row.updatedBy };
  return row.type === 'history'
    ? { ...shared, source: row.source, targetText: row.targetText }
    : { ...shared, word: row.word, meaning: row.meaning, sentence: row.sentence, translationId: row.translationId };
}

export function createTranslationService(repo: Repository, options: { now?: () => number } = {}) {
  const now = options.now || Date.now;
  const auth = (unit: Unit, userId: string, familyId: string, identity: Identity) => recipeAuth(unit, userId, familyId, now, identity);
  async function load(unit: Unit, familyId: string, id: string, type?: TranslationWrite['type']): Promise<TranslationRecord> {
    const row = await unit.get('translation_entries', id);
    if (!row || row.familyId !== familyId || row.status !== 'active' || type && row.type !== type) return recipeFail('NOT_FOUND', '学习记录不存在或无权访问');
    return row;
  }
  async function handle(input: Input, identity: Identity): Promise<TranslationEntry | { items: TranslationEntry[]; cursor: string }> {
    const userId = identityUserId(identity);
    if (!userId) return recipeFail('UNAUTHENTICATED', '请重新登录');
    const action = recipeText(input.action, 40), familyId = recipeText(input.expectedFamilyId, 120);
    const wordAction = action.startsWith('word.'), type = wordAction ? 'word' : 'history';
    const allowed = wordAction ? ['word.list', 'word.get', 'word.create', 'word.update', 'word.delete'] : ['list', 'get', 'create', 'update', 'delete'];
    if (!allowed.includes(action)) return recipeFail('INVALID_ACTION', '暂不支持此操作');
    await auth(repo, userId, familyId, identity);
    if (action.endsWith('.list') || action === 'list') {
      const limit = recipePageLimit(input.limit ?? 100);
      let before: { createdAt: number; id: string } | undefined;
      if (input.cursor) {
        try {
          const parsed = JSON.parse(Buffer.from(recipeText(input.cursor, 700), 'base64url').toString('utf8')) as { familyId: string; type: string; createdAt: number; id: string };
          if (parsed.familyId !== familyId || parsed.type !== type || !Number.isSafeInteger(parsed.createdAt) || typeof parsed.id !== 'string' || !parsed.id || parsed.id.length > 120) throw new Error();
          before = { createdAt: parsed.createdAt, id: parsed.id };
        } catch { return recipeFail('INVALID_INPUT', '分页信息无效，请刷新'); }
      }
      const rows = await repo.list('translation_entries', { familyId, type, status: 'active' }, { limit, before });
      // Reads revalidate current access without writing the shared auth records.
      // History and word-book pages load concurrently for the same account.
      await auth(repo, userId, familyId, identity);
      const last = rows[rows.length - 1];
      const cursor = rows.length === limit ? Buffer.from(JSON.stringify({ familyId, type, createdAt: last.createdAt, id: last._id })).toString('base64url') : '';
      return { items: rows.map(view), cursor };
    }
    if (action.endsWith('.get') || action === 'get') {
      const row = await load(repo, familyId, recipeText(input.entryId), type);
      await auth(repo, userId, familyId, identity);
      return view(row);
    }
    if (action.endsWith('.create') || action === 'create') {
      const requestId = recipeRequestId(input.requestId), value = write(input.entry, type);
      const fingerprint = recipeHash(recipeCanonical(value)), id = recipeHash(`translation/${type}/${familyId}/${userId}/${requestId}`).slice(0, 40);
      const row = await repo.transaction(async unit => {
        await auth(unit, userId, familyId, identity);
        const old = await unit.get('translation_entries', id);
        if (old) {
          if (old.fingerprint !== fingerprint) return recipeFail('REQUEST_CONFLICT', '请求编号已用于其他内容');
          if (old.status !== 'active') return recipeFail('NOT_FOUND', '学习记录已删除');
          return old;
        }
        const timestamp = now();
        const created: TranslationRecord = { ...value, _id: id, familyId, status: 'active', fingerprint, version: 1, createdAt: timestamp, updatedAt: timestamp, createdBy: userId, updatedBy: userId };
        await unit.put('translation_entries', created); return created;
      });
      await repo.transaction(unit => auth(unit, userId, familyId, identity));
      return view(row);
    }
    const id = recipeText(input.entryId);
    const row = await repo.transaction(async unit => {
      await auth(unit, userId, familyId, identity);
      const old = await load(unit, familyId, id, type); recipeCheckVersion(old, input.version);
      const value = action.endsWith('.update') || action === 'update' ? write(input.patch, type, old) : old;
      const updated: TranslationRecord = { ...old, ...value, status: action.endsWith('.delete') || action === 'delete' ? 'deleted' : 'active', version: old.version + 1, updatedAt: now(), updatedBy: userId };
      await unit.put('translation_entries', updated); return updated;
    });
    await repo.transaction(unit => auth(unit, userId, familyId, identity));
    return view(row);
  }
  return { handle };
}
