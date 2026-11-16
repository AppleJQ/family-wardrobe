import { call } from './cloud';
import type { Recipe, RecipeWrite, RecipeHome, RecipePreference, ShoppingList, RecipeImage, RecipeAiResult, ShoppingItem } from '../../../../cloud/src/recipe-model';
export type { Recipe, RecipeWrite, RecipeHome, RecipePreference, ShoppingList, RecipeImage, RecipeAiResult, RecipeCandidate, ShoppingItem } from '../../../../cloud/src/recipe-model';
const scoped = <T>(familyId: string, action: string, data: Record<string, unknown> = {}) => call<T>('recipes', action, { ...data, expectedFamilyId: familyId });
export const recipesApi = {
  home: () => call<RecipeHome>('recipes', 'home'),
  page: (family: string, cursor: string) => scoped<{items: Recipe[]; cursor: string}>(family, 'list', {cursor, limit: 100}),
  shoppingPage: (family: string, cursor: string) => scoped<{items: ShoppingList[]; cursor: string}>(family, 'shopping.list', {cursor, limit: 100}),
  get: (family: string, recipeId: string) => scoped<Recipe>(family, 'get', {recipeId}),
  create: (family: string, recipe: RecipeWrite, requestId: string) => scoped<Recipe>(family, 'create', {recipe, requestId}),
  update: (family: string, recipeId: string, version: number, patch: RecipeWrite) => scoped<Recipe>(family, 'update', {recipeId, version, patch}),
  remove: (family: string, recipeId: string, version: number) => scoped<Recipe>(family, 'delete', {recipeId, version}),
  upload: (family: string, photoBase64: string, requestId: string) => scoped<RecipeImage>(family, 'images.upload', {photoBase64, requestId}),
  images: (family: string, imageIds: string[]) => scoped<RecipeImage[]>(family, 'images.get', {imageIds}),
  preference: (family: string, value: RecipePreference) => scoped<RecipePreference>(family, 'preferences.save', {...value}),
  shoppingGet: (family: string, listId: string) => scoped<ShoppingList>(family, 'shopping.get', {listId}),
  shoppingCreate: (family: string, name: string, dishes: string[], items: ShoppingItem[], requestId: string) => scoped<ShoppingList>(family, 'shopping.create', {name, dishes, items, requestId}),
  shoppingUpdate: (family: string, row: ShoppingList, patch: {name?: string; items?: ShoppingItem[]}) => scoped<ShoppingList>(family, 'shopping.update', {listId: row.id, version: row.version, ...patch}),
  shoppingRemove: (family: string, row: ShoppingList) => scoped<ShoppingList>(family, 'shopping.delete', {listId: row.id, version: row.version}),
  toggle: (family: string, row: ShoppingList, itemId: string, done: boolean) => scoped<ShoppingList>(family, 'shopping.toggle', {listId: row.id, version: row.version, itemId, done}),
  ai: (family: string, action: string, data: Record<string, unknown>) => scoped<RecipeAiResult>(family, action, data),
};
