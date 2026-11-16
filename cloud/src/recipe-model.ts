/** Family recipe wire types; independent of notebook records. */
export type RecipeCategory = '荤菜' | '素菜' | '汤羹' | '主食' | '其他';
export interface RecipeImage { id: string; url: string }
export interface RecipeWrite { name: string; category: RecipeCategory; ingredients: string[]; seasonings: string[]; steps: string[]; imageIds: string[] }
export interface Recipe extends RecipeWrite { id: string; version: number; createdAt: number; updatedAt: number; createdBy: string; updatedBy: string; images: RecipeImage[] }
export interface RecipeMember { id: string; name: string; linkedUserId: string | null; version: number }
export interface RecipeAccount { userId: string; name: string; isSelf: boolean }
export interface RecipePreference { memberId: string; taste: string; avoid: string[]; strict: string[]; version: number }
export interface ShoppingItem { id: string; name: string; kind: 'ingredient' | 'seasoning' | 'other'; sources: string[]; done: boolean; completedBy: string; completedAt: number | null }
export interface ShoppingList { id: string; name: string; dishes: string[]; items: ShoppingItem[]; version: number; createdAt: number; updatedAt: number; createdBy: string; updatedBy: string }
export interface RecipeHome { userId: string; familyId: string; familyName: string; members: RecipeMember[]; accounts: RecipeAccount[]; preferences: RecipePreference[]; recipes: Recipe[]; cursor: string; shoppingLists: ShoppingList[]; shoppingCursor: string; capabilities: { ai: boolean } }
export interface RecipeCandidate { source: 'own' | 'new'; recipeId: string; recipe: RecipeWrite; reason: string }
export interface RecipeAiResult { requestId: string; status: 'running' | 'succeeded' | 'failed' | 'unknown'; draft: RecipeWrite | null; candidates: RecipeCandidate[]; warnings: string[]; error: string }
export interface RecipeRecord extends RecipeWrite { _id: string; familyId: string; status: 'active' | 'deleted'; version: number; createdAt: number; updatedAt: number; createdBy: string; updatedBy: string; fingerprint: string }
export interface RecipePreferenceRecord extends RecipePreference { _id: string; familyId: string; createdAt: number; updatedAt: number }
export interface RecipeShoppingRecord extends Omit<ShoppingList, 'id'> { _id: string; familyId: string; status: 'active' | 'deleted'; fingerprint: string }
export interface RecipeAssetRecord { _id: string; familyId: string; createdBy: string; createdAt: number; updatedAt: number; status: 'uploading' | 'active' | 'failed'; fileId: string; cloudPath: string; fingerprint: string }
export interface RecipeAiRecord { _id: string; familyId: string; createdBy: string; createdAt: number; updatedAt: number; requestId: string; fingerprint: string; action: string; status: RecipeAiResult['status']; result: RecipeAiResult | null; providerRequestId: string; usage: { promptTokens: number; completionTokens: number; cachedTokens: number } | null; error: string; memberIds?: string[]; excludedRecipeIds?: string[] }
