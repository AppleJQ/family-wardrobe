import { identityUserId } from './identity';
import { Identity, Input, Repository, Unit } from './model';
import { recipeAuth } from './recipe-access';
import { recipeCanonical, recipeCheckVersion, recipeFail, recipeHash, recipeObject, recipePageLimit, recipeRequestId, recipeText } from './recipe-core';
import { SpeechEntry, SpeechKind, SpeechRecord, SpeechWrite } from './speech-model';

function write(value: unknown, previous?: SpeechWrite): SpeechWrite {
  const input = recipeObject(value);
  if (!Object.keys(input).length || Object.keys(input).some(key => !['kind', 'title', 'body', 'favorite'].includes(key))) return recipeFail('INVALID_INPUT', '记录包含不支持的字段');
  const kind = input.kind ?? previous?.kind;
  if (kind !== 'script' && kind !== 'practice' || previous && kind !== previous.kind) return recipeFail('INVALID_INPUT', '练习类型无效');
  const title = input.title === undefined ? previous?.title : recipeText(input.title, 120);
  const body = input.body === undefined ? previous?.body : recipeText(input.body, 24000, true);
  const favorite = input.favorite === undefined ? previous?.favorite ?? false : input.favorite;
  if (!title || body === undefined || typeof favorite !== 'boolean') return recipeFail('INVALID_INPUT', '请填写有效的练习内容');
  return { kind: kind as SpeechKind, title, body, favorite };
}
function view(row: SpeechRecord): SpeechEntry {
  return { id: row._id, kind: row.kind, title: row.title, body: row.body, favorite: row.favorite, version: row.version, createdAt: row.createdAt, updatedAt: row.updatedAt, createdBy: row.createdBy, updatedBy: row.updatedBy };
}
export function createSpeechService(repo: Repository, options: { now?: () => number } = {}) {
  const now = options.now || Date.now;
  const auth = (unit: Unit, userId: string, familyId: string, identity: Identity) => recipeAuth(unit, userId, familyId, now, identity);
  async function load(unit: Unit, familyId: string, id: string): Promise<SpeechRecord> {
    const row = await unit.get('speech_entries', id);
    if (!row || row.familyId !== familyId || row.status !== 'active') return recipeFail('NOT_FOUND', '练习记录不存在或无权访问');
    return row;
  }
  async function handle(input: Input, identity: Identity): Promise<SpeechEntry | { items: SpeechEntry[]; cursor: string }> {
    const userId = identityUserId(identity);
    if (!userId) return recipeFail('UNAUTHENTICATED', '请重新登录');
    const action = recipeText(input.action, 40), familyId = recipeText(input.expectedFamilyId, 120);
    if (!['list', 'get', 'create', 'update', 'delete'].includes(action)) return recipeFail('INVALID_ACTION', '暂不支持此操作');
    await auth(repo, userId, familyId, identity);
    if (action === 'list') {
      const limit = recipePageLimit(input.limit);
      let before: { createdAt: number; id: string } | undefined;
      if (input.cursor !== undefined && input.cursor !== '') {
        try {
          const decoded = JSON.parse(Buffer.from(recipeText(input.cursor, 700), 'base64url').toString('utf8')) as { familyId: string; createdAt: number; id: string };
          if (decoded.familyId !== familyId || !Number.isSafeInteger(decoded.createdAt) || typeof decoded.id !== 'string' || !decoded.id || decoded.id.length > 120) throw new Error();
          before = { createdAt: decoded.createdAt, id: decoded.id };
        } catch { return recipeFail('INVALID_INPUT', '分页信息无效，请刷新'); }
      }
      const rows = await repo.list('speech_entries', { familyId, status: 'active' }, { limit, before });
      await repo.transaction(unit => auth(unit, userId, familyId, identity));
      const last = rows[rows.length - 1];
      const cursor = rows.length === limit ? Buffer.from(JSON.stringify({ familyId, createdAt: last.createdAt, id: last._id })).toString('base64url') : '';
      return { items: rows.map(view), cursor };
    }
    if (action === 'get') {
      const row = await load(repo, familyId, recipeText(input.entryId));
      await repo.transaction(unit => auth(unit, userId, familyId, identity));
      return view(row);
    }
    if (action === 'create') {
      const requestId = recipeRequestId(input.requestId), value = write(input.entry);
      const fingerprint = recipeHash(recipeCanonical(value)), id = recipeHash(`speech/entry/${familyId}/${userId}/${requestId}`).slice(0, 40);
      const row = await repo.transaction(async unit => {
        await auth(unit, userId, familyId, identity);
        const old = await unit.get('speech_entries', id);
        if (old) {
          if (old.fingerprint !== fingerprint) return recipeFail('REQUEST_CONFLICT', '请求编号已用于其他练习');
          if (old.status !== 'active') return recipeFail('NOT_FOUND', '练习记录已删除');
          return old;
        }
        const created: SpeechRecord = { ...value, _id: id, familyId, status: 'active', fingerprint, version: 1, createdAt: now(), updatedAt: now(), createdBy: userId, updatedBy: userId };
        await unit.put('speech_entries', created); return created;
      });
      await repo.transaction(unit => auth(unit, userId, familyId, identity));
      return view(row);
    }
    const id = recipeText(input.entryId);
    const row = await repo.transaction(async unit => {
      await auth(unit, userId, familyId, identity);
      const old = await load(unit, familyId, id); recipeCheckVersion(old, input.version);
      const value = action === 'update' ? write(input.patch, old) : old;
      const updated: SpeechRecord = { ...old, ...value, status: action === 'delete' ? 'deleted' : 'active', version: old.version + 1, updatedAt: now(), updatedBy: userId };
      await unit.put('speech_entries', updated); return updated;
    });
    await repo.transaction(unit => auth(unit, userId, familyId, identity));
    return view(row);
  }
  return { handle };
}
