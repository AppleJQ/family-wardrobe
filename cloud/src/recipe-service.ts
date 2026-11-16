import { identityUserId } from './identity';
import { Identity, ImageStorage, Input, Repository, Unit } from './model';
import { Recipe, RecipeHome, RecipePreference, RecipePreferenceRecord, RecipeRecord, RecipeShoppingRecord, ShoppingList } from './recipe-model';
import { recipeAll, recipeAuth } from './recipe-access';
import { createRecipeAssets, recipeAsset } from './recipe-assets';
import { recipeCanonical, recipeCheckVersion, recipeCursor, recipeEncodeCursor, recipeFail, recipeHash, recipeObject, recipePageLimit, recipeRequestId, recipeShoppingItems, recipeStrings, recipeText, recipeWrite } from './recipe-core';

export interface RecipeServiceOptions { now?: () => number; aiAvailable?: boolean }

export function createRecipeService(repo: Repository, storage: ImageStorage, options: RecipeServiceOptions = {}) {
  const now = options.now || Date.now, assets = createRecipeAssets(repo, storage, now);
  const auth = (unit: Unit, userId: string, familyId: string, identity: Identity) => recipeAuth(unit, userId, familyId, now, identity);
  const finalAuth = (userId: string, familyId: string, identity: Identity) => repo.transaction(unit => auth(unit, userId, familyId, identity));
  async function load(unit: Unit, familyId: string, id: string): Promise<RecipeRecord> {
    const row = await unit.get('recipes', id);
    if (!row || row.familyId !== familyId || row.status !== 'active') return recipeFail('NOT_FOUND', '菜谱不存在或无权访问');
    return row;
  }
  async function loadShopping(unit: Unit, familyId: string, id: string): Promise<RecipeShoppingRecord> {
    const row = await unit.get('recipe_shopping_lists', id);
    if (!row || row.familyId !== familyId || row.status !== 'active') return recipeFail('NOT_FOUND', '买菜清单不存在或无权访问');
    return row;
  }
  async function views(rows: RecipeRecord[], userId: string, familyId: string, identity: Identity): Promise<Recipe[]> {
    const images = await assets.sign(userId, familyId, [...new Set(rows.flatMap(row => row.imageIds))], identity);
    return rows.map(row => ({ id: row._id, name: row.name, category: row.category, ingredients: row.ingredients, seasonings: row.seasonings, steps: row.steps,
      imageIds: row.imageIds, images: row.imageIds.map(id => images.find(image => image.id === id)!), version: row.version,
      createdAt: row.createdAt, updatedAt: row.updatedAt, createdBy: row.createdBy, updatedBy: row.updatedBy }));
  }
  function shoppingView(row: RecipeShoppingRecord): ShoppingList {
    return { id: row._id, name: row.name, dishes: row.dishes, items: row.items, version: row.version, createdAt: row.createdAt, updatedAt: row.updatedAt, createdBy: row.createdBy, updatedBy: row.updatedBy };
  }
  async function recipePage(input: Input, userId: string, familyId: string, identity: Identity) {
    const limit = recipePageLimit(input.limit), rows = await repo.list('recipes', { familyId, status: 'active' }, { before: recipeCursor(input.cursor, familyId, 'recipes'), limit });
    return { items: await views(rows, userId, familyId, identity), cursor: rows.length === limit ? recipeEncodeCursor(rows[rows.length - 1], 'recipes') : '' };
  }
  async function shoppingPage(input: Input, userId: string, familyId: string, identity: Identity) {
    const limit = recipePageLimit(input.limit), rows = await repo.list('recipe_shopping_lists', { familyId, status: 'active' }, { before: recipeCursor(input.shoppingCursor ?? input.cursor, familyId, 'shopping'), limit });
    await finalAuth(userId, familyId, identity);
    return { items: rows.map(shoppingView), cursor: rows.length === limit ? recipeEncodeCursor(rows[rows.length - 1], 'shopping') : '' };
  }
  async function home(input: Input, userId: string, familyId: string, identity: Identity): Promise<RecipeHome> {
    const [scope, members, memberships, preferences] = await Promise.all([
      auth(repo, userId, familyId, identity), recipeAll(repo, 'family_members', { familyId, status: 'active' }),
      recipeAll(repo, 'family_memberships', { familyId, status: 'active' }), recipeAll(repo, 'recipe_preferences', { familyId }),
    ]);
    // Home owns one final authorization fence after all parallel repository reads
    // and image signing. Concurrent read transactions would write the same
    // membership fence and conflict under CloudBase snapshot isolation.
    const limit = recipePageLimit(input.limit);
    const recipeRows = await repo.list('recipes', { familyId, status: 'active' }, { before: recipeCursor(input.cursor, familyId, 'recipes'), limit });
    const recipeItems = await views(recipeRows, userId, familyId, identity);
    const shoppingRows = await repo.list('recipe_shopping_lists', { familyId, status: 'active' }, { limit });
    const users = await Promise.all(memberships.map(membership => repo.get('users', membership.userId)));
    const accounts = memberships.filter(membership => users.some(user => user?._id === membership.userId && user.status === 'active' && user.activeFamilyId === familyId)).map(membership => {
      const member = members.find(row => row.linkedUserId === membership.userId), user = users.find(row => row?._id === membership.userId);
      return { userId: membership.userId, name: member?.name || user?.username || `家人 ${membership.userId.slice(-4)}`, isSelf: membership.userId === userId };
    });
    await finalAuth(userId, familyId, identity);
    const recipes = { items: recipeItems, cursor: recipeRows.length === limit ? recipeEncodeCursor(recipeRows[recipeRows.length - 1], 'recipes') : '' };
    const shopping = { items: shoppingRows.map(shoppingView), cursor: shoppingRows.length === limit ? recipeEncodeCursor(shoppingRows[shoppingRows.length - 1], 'shopping') : '' };
    return { userId, familyId, familyName: scope.family.name,
      members: members.sort((a, b) => a.sortOrder - b.sortOrder || a._id.localeCompare(b._id)).map(member => ({ id: member._id, name: member.name, linkedUserId: member.linkedUserId, version: member.version })), accounts,
      preferences: preferences.filter(preference => members.some(member => member._id === preference.memberId)).map(preferenceView),
      recipes: recipes.items, cursor: recipes.cursor, shoppingLists: shopping.items, shoppingCursor: shopping.cursor, capabilities: { ai: Boolean(options.aiAvailable) } };
  }
  function preferenceView(row: RecipePreferenceRecord): RecipePreference {
    return { memberId: row.memberId, taste: row.taste, avoid: row.avoid, strict: row.strict, version: row.version };
  }
  async function savePreference(input: Input, userId: string, familyId: string, identity: Identity) {
    const memberId = recipeText(input.memberId), taste = recipeText(input.taste, 500, true), avoid = recipeStrings(input.avoid ?? [], 100), strict = recipeStrings(input.strict ?? [], 100);
    const row = await repo.transaction(async unit => {
      await auth(unit, userId, familyId, identity);
      const member = await unit.get('family_members', memberId);
      if (!member || member.familyId !== familyId || member.status !== 'active') return recipeFail('NOT_FOUND', '家庭成员不存在');
      const id = recipeHash(`recipe/preference/${familyId}/${memberId}`).slice(0, 40), old = await unit.get('recipe_preferences', id);
      recipeCheckVersion(old || { version: 0 }, input.version);
      const changed: RecipePreferenceRecord = { _id: id, familyId, memberId, taste, avoid, strict, version: (old?.version || 0) + 1, createdAt: old?.createdAt ?? now(), updatedAt: now() };
      // Member deletion cannot race a preference write from an older snapshot.
      await unit.put('family_members', { ...member, updatedAt: now() });
      await unit.put('recipe_preferences', changed); return changed;
    });
    await finalAuth(userId, familyId, identity); return preferenceView(row);
  }
  async function create(input: Input, userId: string, familyId: string, identity: Identity) {
    const requestId = recipeRequestId(input.requestId), value = recipeWrite(input.recipe), fingerprint = recipeHash(recipeCanonical(value));
    const row = await repo.transaction(async unit => {
      await auth(unit, userId, familyId, identity);
      const id = recipeHash(`recipe/entry/${familyId}/${userId}/${requestId}`).slice(0, 40), old = await unit.get('recipes', id);
      if (old) {
        if (old.fingerprint !== fingerprint) return recipeFail('REQUEST_CONFLICT', '请求编号已用于其他菜谱');
        if (old.status !== 'active') return recipeFail('NOT_FOUND', '菜谱已删除');
        return old;
      }
      for (const id of value.imageIds) await recipeAsset(unit, familyId, id);
      const changed: RecipeRecord = { ...value, _id: id, familyId, status: 'active', version: 1, createdAt: now(), updatedAt: now(), createdBy: userId, updatedBy: userId, fingerprint };
      await unit.put('recipes', changed); return changed;
    });
    return (await views([row], userId, familyId, identity))[0];
  }
  async function changeRecipe(input: Input, userId: string, familyId: string, identity: Identity, deleting: boolean) {
    const id = recipeText(input.recipeId), patch = deleting ? null : recipeObject(input.patch);
    const row = await repo.transaction(async unit => {
      await auth(unit, userId, familyId, identity);
      const before = await load(unit, familyId, id); recipeCheckVersion(before, input.version);
      const value = patch ? recipeWrite(patch, before) : before;
      for (const imageId of value.imageIds) await recipeAsset(unit, familyId, imageId);
      const changed: RecipeRecord = { ...before, ...value, status: deleting ? 'deleted' : 'active', version: before.version + 1, updatedAt: now(), updatedBy: userId };
      await unit.put('recipes', changed); return changed;
    });
    return (await views([row], userId, familyId, identity))[0];
  }
  async function createShopping(input: Input, userId: string, familyId: string, identity: Identity) {
    const requestId = recipeRequestId(input.requestId), name = recipeText(input.name), dishes = recipeStrings(input.dishes ?? [], 100, 120, false);
    const id = recipeHash(`recipe/shopping/${familyId}/${userId}/${requestId}`).slice(0, 40), items = recipeShoppingItems(input.items ?? [], id, userId, now());
    // Completion metadata is server-owned and is not part of client request identity.
    const fingerprint = recipeHash(recipeCanonical({ name, dishes, items: items.map(({ completedBy: _by, completedAt: _at, ...item }) => item) }));
    const row = await repo.transaction(async unit => {
      await auth(unit, userId, familyId, identity);
      const old = await unit.get('recipe_shopping_lists', id);
      if (old) {
        if (old.fingerprint !== fingerprint) return recipeFail('REQUEST_CONFLICT', '请求编号已用于其他买菜清单');
        if (old.status !== 'active') return recipeFail('NOT_FOUND', '买菜清单已删除');
        return old;
      }
      const changed: RecipeShoppingRecord = { _id: id, familyId, status: 'active', fingerprint, name, dishes: [...new Set(dishes)], items, version: 1, createdAt: now(), updatedAt: now(), createdBy: userId, updatedBy: userId };
      await unit.put('recipe_shopping_lists', changed); return changed;
    });
    await finalAuth(userId, familyId, identity); return shoppingView(row);
  }
  async function changeShopping(input: Input, userId: string, familyId: string, identity: Identity, action: string) {
    const id = recipeText(input.listId);
    const row = await repo.transaction(async unit => {
      await auth(unit, userId, familyId, identity);
      const before = await loadShopping(unit, familyId, id); recipeCheckVersion(before, input.version);
      const changed = { ...before, version: before.version + 1, updatedAt: now(), updatedBy: userId };
      if (action === 'shopping.delete') changed.status = 'deleted';
      if (action === 'shopping.update') {
        if (input.name === undefined && input.dishes === undefined && input.items === undefined) return recipeFail('INVALID_INPUT', '请提供要修改的清单内容');
        if (input.name !== undefined) changed.name = recipeText(input.name);
        if (input.dishes !== undefined) changed.dishes = recipeStrings(input.dishes, 100, 120);
        if (input.items !== undefined) changed.items = recipeShoppingItems(input.items, id, userId, now(), before.items);
      }
      if (action === 'shopping.toggle') {
        const itemId = recipeText(input.itemId);
        if (typeof input.done !== 'boolean') return recipeFail('INVALID_INPUT', '完成状态无效');
        if (!before.items.some(item => item.id === itemId)) return recipeFail('NOT_FOUND', '清单项目不存在');
        changed.items = before.items.map(item => item.id === itemId ? { ...item, done: input.done as boolean, completedBy: input.done ? item.done ? item.completedBy : userId : '', completedAt: input.done ? item.done ? item.completedAt : now() : null } : item);
      }
      await unit.put('recipe_shopping_lists', changed); return changed;
    });
    await finalAuth(userId, familyId, identity); return shoppingView(row);
  }
  async function handle(input: Input, identity: Identity): Promise<unknown> {
    const userId = identityUserId(identity);
    if (!userId) return recipeFail('UNAUTHENTICATED', '请重新登录');
    const action = recipeText(input.action, 40), expectedFamilyId = recipeText(input.expectedFamilyId, 120, true), suppliedFamilyId = recipeText(input.familyId, 120, true);
    if (expectedFamilyId && suppliedFamilyId && expectedFamilyId !== suppliedFamilyId) return recipeFail('NO_FAMILY', '家庭信息不一致，请刷新');
    const mutations = ['create', 'update', 'delete', 'images.upload', 'preferences.save', 'shopping.create', 'shopping.update', 'shopping.delete', 'shopping.toggle'];
    if (mutations.includes(action) && !expectedFamilyId) return recipeFail('NO_FAMILY', '请刷新家庭信息后重试');
    const { familyId } = await auth(repo, userId, expectedFamilyId || suppliedFamilyId, identity);
    if (action === 'home') return home(input, userId, familyId, identity);
    if (action === 'list') return recipePage(input, userId, familyId, identity);
    if (action === 'get') return (await views([await load(repo, familyId, recipeText(input.recipeId))], userId, familyId, identity))[0];
    if (action === 'images.upload') return assets.upload(input, userId, familyId, identity);
    if (action === 'images.get') return assets.sign(userId, familyId, recipeStrings(input.imageIds, 100), identity);
    if (action === 'preferences.save') return savePreference(input, userId, familyId, identity);
    if (action === 'create') return create(input, userId, familyId, identity);
    if (action === 'update' || action === 'delete') return changeRecipe(input, userId, familyId, identity, action === 'delete');
    if (action === 'shopping.list') return shoppingPage(input, userId, familyId, identity);
    if (action === 'shopping.get') {
      const row = await loadShopping(repo, familyId, recipeText(input.listId)); await finalAuth(userId, familyId, identity); return shoppingView(row);
    }
    if (action === 'shopping.create') return createShopping(input, userId, familyId, identity);
    if (['shopping.update', 'shopping.delete', 'shopping.toggle'].includes(action)) return changeShopping(input, userId, familyId, identity, action);
    return recipeFail('INVALID_ACTION', '暂不支持此操作');
  }
  return { handle };
}
