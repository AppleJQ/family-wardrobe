import { createHash } from 'node:crypto';
import { Input, ListOptions } from './model';
import { RecipeCategory, RecipeWrite, ShoppingItem } from './recipe-model';
import { BusinessError } from './service';

export const recipeHash = (value: string): string => createHash('sha256').update(value).digest('hex');
export function recipeCanonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(recipeCanonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${recipeCanonical((value as Input)[key])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
export function recipeFail(code: string, message: string): never { throw new BusinessError(code, message); }
export function recipeText(value: unknown, max = 120, optional = false): string {
  if (optional && (value === undefined || value === '')) return '';
  if (typeof value !== 'string' || value.length > max || !optional && !value.trim()) return recipeFail('INVALID_INPUT', '请填写有效信息');
  return value.trim();
}
export function recipeObject(value: unknown): Input {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return recipeFail('INVALID_INPUT', '信息格式无效');
  return value as Input;
}
export function recipeStrings(value: unknown, max = 100, textMax = 200, unique = true): string[] {
  if (!Array.isArray(value) || value.length > max) return recipeFail('INVALID_INPUT', '项目数量无效');
  const result = value.map(item => recipeText(item, textMax));
  if (unique && new Set(result).size !== result.length) return recipeFail('INVALID_INPUT', '项目不能重复');
  return result;
}
export function recipeRequestId(value: unknown): string {
  const result = recipeText(value, 80);
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(result)) return recipeFail('INVALID_INPUT', '请求编号无效');
  return result;
}
export function recipeCheckVersion(row: { version: number }, version: unknown): void {
  if (!Number.isSafeInteger(version) || row.version !== version) recipeFail('CONFLICT', '内容已被家人修改，请刷新后重试');
}
export function recipeWrite(value: unknown, previous?: RecipeWrite): RecipeWrite {
  const input = recipeObject(value), fields = ['name', 'category', 'ingredients', 'seasonings', 'steps', 'imageIds'];
  if (!Object.keys(input).length || Object.keys(input).some(key => !fields.includes(key))) return recipeFail('INVALID_INPUT', '菜谱包含不支持的字段');
  const result: RecipeWrite = previous ? { name: previous.name, category: previous.category, ingredients: [...previous.ingredients], seasonings: [...previous.seasonings], steps: [...previous.steps], imageIds: [...previous.imageIds] } : { name: '', category: '其他', ingredients: [], seasonings: [], steps: [], imageIds: [] };
  if (input.name !== undefined) result.name = recipeText(input.name);
  if (!result.name) return recipeFail('INVALID_INPUT', '请填写菜名');
  if (input.category !== undefined) {
    if (typeof input.category !== 'string' || !['荤菜', '素菜', '汤羹', '主食', '其他'].includes(input.category)) return recipeFail('INVALID_INPUT', '菜谱分类无效');
    result.category = input.category as RecipeCategory;
  }
  for (const field of ['ingredients', 'seasonings', 'steps', 'imageIds'] as const) {
    if (input[field] !== undefined) result[field] = recipeStrings(input[field], field === 'imageIds' ? 9 : 100, field === 'steps' ? 3000 : 200, field === 'imageIds');
  }
  return result;
}

type PageKind = 'recipes' | 'shopping';
export function recipeCursor(value: unknown, familyId: string, kind: PageKind): ListOptions['before'] {
  if (value === undefined || value === '') return undefined;
  let row: { createdAt: number; id: string; familyId: string; kind: string };
  try {
    row = JSON.parse(Buffer.from(recipeText(value, 700), 'base64url').toString('utf8'));
    if (!Number.isSafeInteger(row.createdAt) || typeof row.id !== 'string' || !row.id || row.id.length > 120 || typeof row.familyId !== 'string' || !row.familyId || row.familyId.length > 120 || row.kind !== kind) throw Error();
  } catch { return recipeFail('INVALID_INPUT', '分页信息无效'); }
  if (row.familyId !== familyId) return recipeFail('NO_FAMILY', '分页所属家庭已变化，请重新进入');
  return { createdAt: row.createdAt, id: row.id };
}
export const recipeEncodeCursor = (row: { createdAt: number; _id: string; familyId: string }, kind: PageKind): string => Buffer.from(JSON.stringify({ createdAt: row.createdAt, id: row._id, familyId: row.familyId, kind })).toString('base64url');
export function recipePageLimit(value: unknown): number {
  if (value === undefined) return 50;
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > 100) return recipeFail('INVALID_INPUT', '每页最多100条');
  return Number(value);
}

/** A shopping list owns these snapshots; later recipe edits cannot rewrite them. */
export function recipeShoppingItems(value: unknown, listId: string, userId: string, now: number, previous: ShoppingItem[] = []): ShoppingItem[] {
  if (!Array.isArray(value) || value.length > 300) return recipeFail('INVALID_INPUT', '买菜清单最多300项');
  const result: ShoppingItem[] = [], names = new Map<string, ShoppingItem>(), ids = new Set<string>();
  for (const raw of value) {
    const input = recipeObject(raw), name = recipeText(input.name, 200);
    if (typeof input.kind !== 'string' || !['ingredient', 'seasoning', 'other'].includes(input.kind)) return recipeFail('INVALID_INPUT', '清单项目分类无效');
    const key = `${input.kind}/${name.normalize('NFKC').toLowerCase()}`;
    if (input.done !== undefined && typeof input.done !== 'boolean') return recipeFail('INVALID_INPUT', '完成状态无效');
    const sources = input.sources === undefined ? [] : recipeStrings(input.sources, 100, 120, false);
    const duplicate = names.get(key);
    if (duplicate) { duplicate.sources = [...new Set([...duplicate.sources, ...sources])]; continue; }
    const suppliedId = input.id === undefined ? '' : recipeText(input.id, 120);
    const old = previous.find(item => suppliedId ? item.id === suppliedId : `${item.kind}/${item.name.normalize('NFKC').toLowerCase()}` === key);
    const id = suppliedId || old?.id || recipeHash(`${listId}/item/${key}`).slice(0, 32);
    if (ids.has(id)) return recipeFail('INVALID_INPUT', '清单项目编号不能重复');
    ids.add(id);
    const done = input.done === undefined ? Boolean(old?.done) : input.done;
    const item: ShoppingItem = { id, name, kind: input.kind as ShoppingItem['kind'], sources: [...new Set(sources)], done,
      completedBy: done ? old?.done ? old.completedBy : userId : '', completedAt: done ? old?.done ? old.completedAt : now : null };
    names.set(key, item); result.push(item);
  }
  return result;
}
