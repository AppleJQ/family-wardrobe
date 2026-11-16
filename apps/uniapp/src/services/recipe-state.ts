import type { RecipeWrite, RecipeImage, ShoppingItem } from '../../../../cloud/src/recipe-model';
export const recipeCategories = ['荤菜', '素菜', '汤羹', '主食', '其他'] as const;
export interface RecipeEditor {
  id: string; version: number; requestId: string; name: string; category: RecipeWrite['category'];
  ingredientsText: string; seasoningsText: string; stepsText: string; images: RecipeImage[];
}
export function recipeRequestId() { return `rc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`; }
export function recipeClone<T>(value: T): T { return JSON.parse(JSON.stringify(value)); }
export function splitRecipeNames(text: string) { return [...new Set(text.split(/[、，,\n]/).map(s => s.trim()).filter(Boolean))]; }
export function toRecipeWrite(value: RecipeEditor): RecipeWrite {
  return { name: value.name.trim(), category: value.category, ingredients: splitRecipeNames(value.ingredientsText), seasonings: splitRecipeNames(value.seasoningsText), steps: value.stepsText.split('\n').map(s => s.trim()).filter(Boolean), imageIds: value.images.map(i => i.id) };
}
export function recipeEditor(value?: Partial<RecipeWrite> & { id?: string; version?: number; images?: RecipeImage[] }): RecipeEditor {
  return { id: value?.id || '', version: value?.version || 0, requestId: recipeRequestId(), name: value?.name || '', category: value?.category || '其他', ingredientsText: (value?.ingredients || []).join('、'), seasoningsText: (value?.seasonings || []).join('、'), stepsText: (value?.steps || []).join('\n'), images: recipeClone(value?.images || []) };
}
export function summarizeRecipes(rows: Array<Pick<RecipeWrite, 'name' | 'ingredients' | 'seasonings'>>): ShoppingItem[] {
  const result = new Map<string, ShoppingItem>();
  for (const row of rows) for (const [field, kind] of [['ingredients', 'ingredient'], ['seasonings', 'seasoning']] as const) {
    for (const raw of row[field]) {
      const name = raw.trim().replace(/\s+/g, ''), key = `${kind}/${name.normalize('NFKC').toLowerCase()}`; if (!name.normalize('NFKC').trim()) continue;
      const found = result.get(key);
      if (found) { if (!found.sources.includes(row.name)) found.sources.push(row.name); }
      else result.set(key, { id: recipeRequestId(), name, kind, sources: [row.name], done: false, completedBy: '', completedAt: null });
    }
  }
  return [...result.values()];
}
export function createRecipeScope(account: () => string) {
  let generation = 0;
  return { begin: () => ({ generation: ++generation, account: account() }), invalidate: () => { generation++; }, active: (token: { generation: number; account: string }) => token.generation === generation && token.account === account() };
}
export function recipeStorageKey(accountId: string, familyId: string) { return `family-recipes-v1/${accountId}/${familyId}`; }
