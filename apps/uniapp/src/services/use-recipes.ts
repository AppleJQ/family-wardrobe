import { computed, onUnmounted, reactive, watch } from 'vue';
import { onHide, onShow } from '@dcloudio/uni-app';
import { recipesApi as api, type Recipe, type RecipeHome, type RecipeCandidate, type RecipeAiResult, type ShoppingItem, type ShoppingList, type RecipeWrite } from './recipes';
import { createRecipeScope, recipeClone, recipeEditor, recipeRequestId, recipeStorageKey, splitRecipeNames, summarizeRecipes, toRecipeWrite, type RecipeEditor } from './recipe-state';
import { prepareProcessingImage } from './cloud';
import { storageScope, onSessionChanged, requireLogin } from './session';
type View = 'library' | 'detail' | 'editor' | 'ai' | 'selection' | 'prepare' | 'shopping' | 'prefs';
interface SelectedDish { key: string; recipeId: string; recipe: RecipeWrite; images: Recipe['images'] }
const confirm = async (content: string) => Boolean((await uni.showModal({ title: '请确认', content, confirmText: '确认', cancelText: '取消' })).confirm);
export function useRecipes() {
  const s = reactive({ home: null as RecipeHome | null, recipes: [] as Recipe[], lists: [] as ShoppingList[], view: 'library' as View, tab: 'library' as 'library' | 'ai' | 'shopping', query: '', category: '全部', loading: false, busy: false, syncing: false, syncError: '', error: '',
    selected: [] as SelectedDish[], detail: null as SelectedDish | null, returnView: 'library' as View, editor: null as RecipeEditor | null, entry: 'manual' as 'manual' | 'generate' | 'import', importText: '', generateText: '',
    aiText: '', aiMode: 'meal' as 'single' | 'meal', memberIds: [] as string[], aiResult: null as RecipeAiResult | null, aiRequestId: '', aiAction: '', aiInput: null as Record<string, unknown> | null,
    listId: '', summary: [] as ShoppingItem[], excluded: [] as string[], listName: '这次买菜', extraName: '', editItemId: '', editItemName: '', prefMemberId: '', prefTaste: '', prefAvoid: '', prefStrict: '', prefVersion: 0, privacyRequired: false, privacyName: '隐私保护指引',
  });
  const scope = createRecipeScope(storageScope); let disposed = false, timer: ReturnType<typeof setInterval> | undefined, restored = '', owner = storageScope();
  let syncEpoch = 0, syncSessionOpen = false, syncAccount = '', syncFamily = '', failedRecipeCursor = '', failedShoppingCursor = '';
  const touchedRecipes = new Map<string, Recipe | null>(), touchedLists = new Map<string, ShoppingList | null>();
  let pendingSave: { value: RecipeWrite; requestId: string } | null = null;
  let pendingList: { name: string; dishes: string[]; items: ShoppingItem[]; requestId: string } | null = null;
  let pendingUpload: { base64: string; requestId: string } | null = null;
  const filtered = computed(() => s.recipes.filter(r => (s.category === '全部' || r.category === s.category) && (!s.query.trim() || [r.name, ...r.ingredients, ...r.seasonings].join(' ').toLowerCase().includes(s.query.trim().toLowerCase()))));
  const currentList = computed(() => s.lists.find(l => l.id === s.listId) || s.lists[0] || null);
  const currentRecipe = computed(() => s.detail?.recipeId ? s.recipes.find(r => r.id === s.detail!.recipeId) || null : null);
  function key() { return s.home ? recipeStorageKey(storageScope(), s.home.familyId) : ''; }
  function persist() { const k = key(); if (!k || disposed || storageScope() !== owner) return; try { uni.setStorageSync(k, recipeClone({ selected: s.selected, editor: s.editor, entry: s.entry, aiText: s.aiText, aiMode: s.aiMode, memberIds: s.memberIds, importText: s.importText, generateText: s.generateText, aiRequestId: s.aiRequestId, aiAction: s.aiAction, aiInput: s.aiInput, summary: s.summary, excluded: s.excluded, listName: s.listName, extraName: s.extraName, prefMemberId: s.prefMemberId, prefTaste: s.prefTaste, prefAvoid: s.prefAvoid, prefStrict: s.prefStrict, prefVersion: s.prefVersion, pendingSave, pendingList, pendingUpload })); } catch { s.error = '本机草稿未能保存，请先保存菜谱后离开'; } }
  function invalidateSync() { syncEpoch++; syncSessionOpen = false; syncAccount = syncFamily = failedRecipeCursor = failedShoppingCursor = ''; touchedRecipes.clear(); touchedLists.clear(); s.syncing = false; s.syncError = ''; }
  function clear() { scope.invalidate(); invalidateSync(); s.loading = s.busy = false; s.home = null; s.recipes = []; s.lists = []; s.selected = []; s.editor = null; s.detail = null; s.aiResult = null; s.aiRequestId = ''; s.aiAction = ''; s.aiInput = null; s.memberIds = []; s.summary = []; s.excluded = []; s.view = s.tab = 'library'; s.prefMemberId = ''; s.prefTaste = s.prefAvoid = s.prefStrict = ''; s.prefVersion = 0; s.aiText = s.importText = s.generateText = ''; s.extraName = s.editItemName = s.editItemId = s.query = s.listId = ''; s.category = '全部'; s.listName = '这次买菜'; restored = ''; pendingSave = pendingList = pendingUpload = null; }
  function report(error: unknown) { const code = (error as { code?: string })?.code; if (['UNAUTHENTICATED', 'FORBIDDEN', 'NO_FAMILY'].includes(code || '')) clear(); s.error = error instanceof Error ? error.message : '操作未完成，请稍后重试'; if (code === 'CONFLICT') s.error += '。你的草稿已保留，刷新后重新打开最新内容再修改。'; }
  function valid(token: ReturnType<typeof scope.begin>, family?: string) { return !disposed && scope.active(token) && (!family || s.home?.familyId === family); }
  function ownerGuard() { const account = storageScope(), family = s.home?.familyId; return () => !disposed && account === storageScope() && family === s.home?.familyId; }
  function syncValid(epoch: number, account: string, family: string) { return !disposed && epoch === syncEpoch && account === storageScope() && s.home?.familyId === family; }
  function mergeById<T extends {id: string}>(current: T[], incoming: T[], touched: Map<string, T | null>): T[] {
    const rows = new Map(current.map(row => [row.id, row]));
    for (const row of incoming) {
      if (touched.has(row.id)) { const local = touched.get(row.id); if (local) rows.set(row.id, local); else rows.delete(row.id); }
      else if (!rows.has(row.id)) rows.set(row.id, row);
    }
    for (const [id, local] of touched) { if (local) rows.set(id, local); else rows.delete(id); }
    return [...rows.values()];
  }
  function reconcileSelection() {
    s.selected = s.selected.filter(d => !d.recipeId || s.recipes.some(r => r.id === d.recipeId)).map(d => { const row = s.recipes.find(r => r.id === d.recipeId); return row ? dish(row) : d; });
  }
  async function loadRecipePages(cursor: string, epoch: number, account: string, family: string, failures: string[]) {
    while (cursor && syncValid(epoch, account, family)) {
      try {
        const page = await api.page(family, cursor); if (!syncValid(epoch, account, family)) return;
        s.recipes = mergeById(s.recipes, page.items, touchedRecipes); cursor = page.cursor; failedRecipeCursor = '';
      } catch (error) {
        if (!syncValid(epoch, account, family)) return;
        const code = (error as {code?: string})?.code;
        if (['UNAUTHENTICATED', 'FORBIDDEN', 'NO_FAMILY'].includes(code || '')) { report(error); return; }
        failedRecipeCursor = cursor; failures.push(`菜谱：${error instanceof Error ? error.message : '同步失败'}`); return;
      }
    }
  }
  async function loadShoppingPages(cursor: string, epoch: number, account: string, family: string, failures: string[]) {
    while (cursor && syncValid(epoch, account, family)) {
      try {
        const page = await api.shoppingPage(family, cursor); if (!syncValid(epoch, account, family)) return;
        s.lists = mergeById(s.lists, page.items, touchedLists); cursor = page.cursor; failedShoppingCursor = '';
      } catch (error) {
        if (!syncValid(epoch, account, family)) return;
        const code = (error as {code?: string})?.code;
        if (['UNAUTHENTICATED', 'FORBIDDEN', 'NO_FAMILY'].includes(code || '')) { report(error); return; }
        failedShoppingCursor = cursor; failures.push(`买菜清单：${error instanceof Error ? error.message : '同步失败'}`); return;
      }
    }
  }
  async function runBackfill(epoch: number, account: string, family: string, recipeCursor: string, shoppingCursor: string) {
    if (!syncValid(epoch, account, family)) return;
    s.syncing = true; s.syncError = '';
    const failures: string[] = [];
    await Promise.all([
      loadRecipePages(recipeCursor, epoch, account, family, failures),
      loadShoppingPages(shoppingCursor, epoch, account, family, failures),
    ]);
    if (!syncValid(epoch, account, family)) return;
    s.syncing = false; s.syncError = failures.join('；');
    if (!failedRecipeCursor && !failedShoppingCursor) {
      syncSessionOpen = false; touchedRecipes.clear(); touchedLists.clear(); reconcileSelection();
      if (!s.lists.some(l => l.id === s.listId)) s.listId = s.lists[0]?.id || '';
      persist();
    }
  }
  function retrySync() {
    if (s.loading || s.busy || s.syncing || !syncSessionOpen || !s.home || !syncValid(syncEpoch, syncAccount, syncFamily)) return;
    if (!failedRecipeCursor && !failedShoppingCursor) return;
    void runBackfill(syncEpoch, syncAccount, syncFamily, failedRecipeCursor, failedShoppingCursor);
  }
  async function refresh() {
    if (s.loading || s.busy || s.syncing || !requireLogin('/pages/recipes/index')) return;
    if (owner !== storageScope()) { clear(); owner = storageScope(); }
    if (syncSessionOpen && (failedRecipeCursor || failedShoppingCursor)) { retrySync(); return; }
    const epoch = ++syncEpoch; syncSessionOpen = false; failedRecipeCursor = failedShoppingCursor = ''; touchedRecipes.clear(); touchedLists.clear(); s.syncing = false; s.syncError = '';
    const token = scope.begin(); s.loading = true; s.error = '';
    try {
      const home = await api.home(); if (!valid(token)) return;
      // WeChat bootstrap may establish its stable account key after initial render.
      owner = storageScope();
      if (s.home && s.home.familyId !== home.familyId) { clear(); s.loading = false; return void refresh(); }
      syncAccount = owner; syncFamily = home.familyId; syncSessionOpen = Boolean(home.cursor || home.shoppingCursor);
      s.home = home; s.recipes = mergeById([], home.recipes, touchedRecipes); s.lists = mergeById([], home.shoppingLists, touchedLists);
      const k = key(); if (restored !== k) {
        const draft = uni.getStorageSync(k); if (draft && typeof draft === 'object') {
          s.selected = Array.isArray(draft.selected) ? draft.selected : []; s.editor = draft.editor || null;
          s.entry = ['manual', 'generate', 'import'].includes(draft.entry) ? draft.entry : 'manual';
          s.aiText = String(draft.aiText || ''); s.aiMode = draft.aiMode === 'single' ? 'single' : 'meal'; s.memberIds = (draft.memberIds || []).filter((id: string) => home.members.some(m => m.id === id));
          s.importText = String(draft.importText || ''); s.generateText = String(draft.generateText || ''); s.aiRequestId = String(draft.aiRequestId || ''); s.aiAction = String(draft.aiAction || ''); s.aiInput = draft.aiInput || null;
          s.summary = Array.isArray(draft.summary) ? draft.summary : []; s.excluded = Array.isArray(draft.excluded) ? draft.excluded : []; s.listName = String(draft.listName || '这次买菜'); s.extraName = String(draft.extraName || '');
          s.prefMemberId = String(draft.prefMemberId || ''); s.prefTaste = String(draft.prefTaste || ''); s.prefAvoid = String(draft.prefAvoid || ''); s.prefStrict = String(draft.prefStrict || ''); s.prefVersion = Number(draft.prefVersion || 0);
          pendingSave = draft.pendingSave || null; pendingList = draft.pendingList || null; pendingUpload = draft.pendingUpload || null;
        } restored = k;
      }
      s.memberIds = s.memberIds.filter(id => home.members.some(m => m.id === id)); if (!s.memberIds.length) { const self = home.members.find(m => m.linkedUserId === home.userId); if (self) s.memberIds = [self.id]; }
      s.selected = s.selected.map(d => { const row = s.recipes.find(r => r.id === d.recipeId); return row ? dish(row) : d; });
      const imageIds = [...new Set([...(s.editor?.images || []).map(i => i.id), ...s.selected.filter(d => !d.recipeId).flatMap(d => d.images.map(i => i.id))])];
      if (imageIds.length) {
        void api.images(home.familyId, imageIds).then(signed => {
          if (!syncValid(epoch, owner, home.familyId)) return;
          const renew = (images: Recipe['images']) => images.map(i => { const fresh = signed.find(row => row.id === i.id); return fresh ? {...i, url: fresh.url} : i; });
          if (s.editor) s.editor.images = renew(s.editor.images); s.selected = s.selected.map(d => ({...d, images: renew(d.images)}));
          if (s.detail) s.detail.images = renew(s.detail.images); persist();
        }).catch(() => {});
      }
      if (!s.lists.some(l => l.id === s.listId)) s.listId = s.lists[0]?.id || '';
      persist(); s.loading = false;
      if (home.cursor || home.shoppingCursor) void runBackfill(epoch, owner, home.familyId, home.cursor, home.shoppingCursor);
      else { syncSessionOpen = false; reconcileSelection(); }
    } catch (e) { if (valid(token)) report(e); }
    finally { if (valid(token)) s.loading = false; }
  }
  async function work<T>(operation: (family: string) => Promise<T>, apply?: (value: T) => void) {
    if (s.busy || !s.home || s.loading) return;
    const family = s.home.familyId, token = scope.begin(); s.busy = true; s.error = '';
    try { const value = await operation(family); if (valid(token, family)) { apply?.(value); persist(); } }
    catch (e) { if (valid(token, family)) report(e); }
    finally { if (valid(token, family)) s.busy = false; }
  }
  function dish(r: Recipe): SelectedDish { return { key: r.id, recipeId: r.id, recipe: { name: r.name, category: r.category, ingredients: [...r.ingredients], seasonings: [...r.seasonings], steps: [...r.steps], imageIds: [...r.imageIds] }, images: recipeClone(r.images) }; }
  function candidateDish(c: RecipeCandidate): SelectedDish { const own = s.recipes.find(r => r.id === c.recipeId); return {key: c.source === 'own' ? c.recipeId : `new/${c.recipe.name}`, recipeId: c.source === 'own' ? c.recipeId : '', recipe: recipeClone(c.recipe), images: recipeClone(own?.images.filter(i => c.recipe.imageIds.includes(i.id)) || [])}; }
  function select(d: SelectedDish) { if (s.busy) return; s.selected = s.selected.some(r => r.key === d.key) ? s.selected.filter(r => r.key !== d.key) : [...s.selected, recipeClone(d)]; persist(); }
  function selectRecipe(r: Recipe) { select(dish(r)); }
  function selectedRecipe(id: string) { return s.selected.some(d => d.key === id); }
  function open(r: Recipe | RecipeCandidate) { s.returnView = s.view; s.detail = 'source' in r ? candidateDish(r) : dish(r); s.view = 'detail'; s.error = ''; }
  async function startEditor(r?: Recipe) {
    if (s.busy) return;
    const active = ownerGuard();
    if (s.editor && (!r || r.id !== s.editor.id) && !await confirm('有未保存的菜谱草稿，要改为编辑这道菜吗？')) { if (active()) s.view = 'editor'; return; }
    if (!active()) return;
    s.editor = recipeEditor(r); s.entry = 'manual'; pendingSave = pendingUpload = null; s.view = 'editor'; s.error = ''; persist();
  }
  function resumeEditor() { if (s.editor) s.view = 'editor'; }
  async function saveEditor() {
    const editor = s.editor; if (!editor || !editor.name.trim()) { s.error = '先给这道菜起个名字'; return; }
    const value = toRecipeWrite(editor), signature = JSON.stringify(value);
    if (pendingSave && JSON.stringify(pendingSave.value) !== signature) { s.error = '上次保存结果尚未确认，请先重试原内容或刷新查看，避免重复创建'; return; }
    if (!editor.id && !pendingSave) pendingSave = { value, requestId: editor.requestId }; persist();
    await work(async family => {
      try { return editor.id ? await api.update(family, editor.id, editor.version, value) : await api.create(family, pendingSave!.value, pendingSave!.requestId); }
      catch (error) {
        if (['INVALID_INPUT', 'PAYLOAD_TOO_LARGE'].includes((error as {code?: string}).code || '')) pendingSave = null;
        // A successful update can lose its response. Confirm the intended durable value before offering another edit.
        if (editor.id && ['NETWORK', 'CONFLICT'].includes((error as {code?: string}).code || '')) {
          const current = await api.get(family, editor.id);
          const actual = toRecipeWrite(recipeEditor(current)); if (JSON.stringify(actual) === signature && current.version > editor.version) return current;
        }
        throw error;
      }
    }, row => { upsertRecipe(row); s.editor = null; pendingSave = null; s.detail = dish(row); s.returnView = 'library'; s.view = 'detail'; uni.showToast({title: '已保存', icon: 'success'}); });
  }
  async function discardEditor() { const active = ownerGuard(); if (!s.editor || !await confirm('放弃这份未保存的菜谱草稿？') || !active()) return; s.editor = null; pendingSave = pendingUpload = null; s.view = 'library'; persist(); }
  function upsertRecipe(r: Recipe) { if (syncSessionOpen) touchedRecipes.set(r.id, r); s.recipes = [r, ...s.recipes.filter(v => v.id !== r.id)]; s.selected = s.selected.map(d => d.recipeId === r.id ? dish(r) : d); }
  async function removeRecipe() { const r = currentRecipe.value, active = ownerGuard(); if (!r || !await confirm(`删除“${r.name}”？已生成的买菜清单会保留。`) || !active()) return; await work(f => api.remove(f, r.id, r.version), () => { if (syncSessionOpen) touchedRecipes.set(r.id, null); s.recipes = s.recipes.filter(v => v.id !== r.id); s.selected = s.selected.filter(d => d.recipeId !== r.id); s.detail = null; s.view = 'library'; }); }
  async function choosePhoto() {
    if (!s.editor || s.busy || !s.home) return;
    if (s.editor.images.length >= 9) { s.error = '每道菜最多9张图片'; return; }
    const editor = s.editor, active = ownerGuard();
    // WeChat photo access requires the platform privacy agreement before the picker opens.
    // The consent callback is handled by the same page, so a declined request leaves the draft untouched.
    // #ifdef MP-WEIXIN
    const privacy = await new Promise<WechatMiniprogram.GetPrivacySettingSuccessCallbackResult>((resolve, reject) => wx.getPrivacySetting({success: resolve, fail: reject})).catch(() => null);
    if (!active()) return;
    if (privacy?.needAuthorization) { s.privacyRequired = true; s.privacyName = privacy.privacyContractName || '隐私保护指引'; return; }
    // #endif
    if (!pendingUpload) {
      try { const result = await uni.chooseImage({count: 1, sizeType: ['compressed'], sourceType: ['album', 'camera']}); const image = await prepareProcessingImage(result.tempFilePaths[0]); if (s.editor !== editor || !active()) return; pendingUpload = {base64: image.base64, requestId: recipeRequestId()}; persist(); }
      catch (e) { if (!String((e as {errMsg?: string})?.errMsg || '').includes('cancel')) report(e); return; }
    }
    const upload = pendingUpload;
    await work(async f => {
      try { return await api.upload(f, upload!.base64, upload!.requestId); }
      catch (error) { if (active() && pendingUpload === upload && ['INVALID_IMAGE', 'INVALID_INPUT', 'UPLOAD_FAILED', 'IMAGE_TOO_LARGE', 'PAYLOAD_TOO_LARGE'].includes((error as {code?: string}).code || '')) { pendingUpload = null; persist(); } throw error; }
    }, image => { if (s.editor === editor) editor.images.push(image); pendingUpload = null; });
  }
  function removePhoto(id: string) { if (!s.busy && s.editor) { s.editor.images = s.editor.images.filter(i => i.id !== id); persist(); } }
  function previewPhoto(url: string, urls: string[]) { if (url) uni.previewImage({current: url, urls}); }
  function switchTab(tab: 'library' | 'ai' | 'shopping') { if (s.busy) return; s.tab = tab; s.view = tab; s.error = ''; }
  function back() { if (s.busy) return; persist(); s.error = ''; if (s.view === 'detail') s.view = s.returnView; else if (s.view === 'prepare') s.view = 'selection'; else if (s.view === 'prefs') s.view = 'ai'; else if (s.view !== s.tab) s.view = s.tab; else if (getCurrentPages().length > 1) uni.navigateBack(); else uni.reLaunch({url: '/pages/home/index'}); }
  async function prepare() {
    if (!s.selected.length || s.busy) return;
    if (pendingList) { s.view = 'prepare'; return; }
    const active = ownerGuard();
    const missing = s.selected.filter(d => !d.recipe.ingredients.length || !d.recipe.seasonings.length);
    if (missing.length && !await confirm(`${missing.map(d => d.recipe.name).join('、')}的食材或调料未填全。本次只汇总已有内容，继续吗？`)) return;
    if (!active()) return;
    s.summary = summarizeRecipes(s.selected.map(d => d.recipe)); s.excluded = []; s.listName = '这次买菜'; s.view = 'prepare'; pendingList = null;
  }
  function exclude(id: string) { s.excluded = s.excluded.includes(id) ? s.excluded.filter(v => v !== id) : [...s.excluded, id]; }
  function newSummaryItem() { const name = s.extraName.trim(); if (!name) return; if (s.summary.some(i => i.name === name)) { s.error = '这项已经在清单里'; return; } s.summary.push({id: recipeRequestId(), name, kind: 'other', sources: [], done: false, completedBy: '', completedAt: null}); s.extraName = ''; }
  async function generateList() {
    const items = s.summary.filter(i => !s.excluded.includes(i.id)); if (!items.length) { s.error = '还没有需要购买的东西'; return; }
    const data = {name: s.listName.trim() || '这次买菜', dishes: s.selected.map(d => d.recipe.name), items: recipeClone(items)};
    if (pendingList && JSON.stringify({...pendingList, requestId: undefined}) !== JSON.stringify(data)) { s.error = '上次生成结果尚未确认，请先刷新查看或重试原清单'; return; }
    if (!pendingList) pendingList = {...data, requestId: recipeRequestId()}; persist();
    const pending = pendingList, active = ownerGuard();
    await work(async f => {
      try { return await api.shoppingCreate(f, pending!.name, pending!.dishes, pending!.items, pending!.requestId); }
      catch (error) { if (active() && pendingList === pending && ['INVALID_INPUT', 'PAYLOAD_TOO_LARGE'].includes((error as {code?: string}).code || '')) { pendingList = null; persist(); } throw error; }
    }, row => { upsertList(row); pendingList = null; s.listId = row.id; s.tab = 'shopping'; s.view = 'shopping'; });
  }
  function upsertList(row: ShoppingList) { if (syncSessionOpen) touchedLists.set(row.id, row); s.lists = [row, ...s.lists.filter(l => l.id !== row.id)]; }
  async function changeList(patch: {name?: string; items?: ShoppingItem[]}) { const row = currentList.value; if (!row) return; await work(f => api.shoppingUpdate(f, row, patch), upsertList); }
  async function toggle(item: ShoppingItem) { const row = currentList.value; if (!row) return; await work(f => api.toggle(f, row, item.id, !item.done), upsertList); }
  async function addItem() { const row = currentList.value, name = s.extraName.trim(); if (!row || !name) return; await changeList({items: [...row.items, {id: recipeRequestId(), name, kind: 'other', sources: [], done: false, completedBy: '', completedAt: null}]}); if (!s.error) s.extraName = ''; }
  async function deleteItem(id: string) { const row = currentList.value; if (row) await changeList({items: row.items.filter(i => i.id !== id)}); }
  function editItem(item: ShoppingItem) { s.editItemId = item.id; s.editItemName = item.name; }
  async function saveItem() { const name = s.editItemName.trim(), row = currentList.value; if (!row || !name) return; await changeList({items: row.items.map(i => i.id === s.editItemId ? {...i, name} : i)}); if (!s.error) s.editItemId = ''; }
  async function renameList() { const row = currentList.value, active = ownerGuard(); if (!row) return; const result = await uni.showModal({title: '修改清单名称', editable: true, placeholderText: row.name}); if (active() && currentList.value?.id === row.id && result.confirm && result.content?.trim()) await changeList({name: result.content.trim()}); }
  async function deleteList() { const row = currentList.value, active = ownerGuard(); if (!row || !await confirm(`删除“${row.name}”？菜谱仍会保留。`) || !active()) return; await work(f => api.shoppingRemove(f, row), () => { if (syncSessionOpen) touchedLists.set(row.id, null); s.lists = s.lists.filter(l => l.id !== row.id); s.listId = s.lists[0]?.id || ''; }); }
  function openPreference(memberId?: string) { if (!s.home || s.busy) return; s.prefMemberId = memberId || s.prefMemberId || s.home.members[0]?.id || ''; const p = s.home.preferences.find(p => p.memberId === s.prefMemberId); s.prefTaste = p?.taste || ''; s.prefAvoid = (p?.avoid || []).join('、'); s.prefStrict = (p?.strict || []).join('、'); s.prefVersion = p?.version || 0; s.view = 'prefs'; }
  async function savePreference() { const value = {memberId: s.prefMemberId, taste: s.prefTaste, avoid: splitRecipeNames(s.prefAvoid), strict: splitRecipeNames(s.prefStrict), version: s.prefVersion}; await work(f => api.preference(f, value), p => { if (s.home) s.home.preferences = [p, ...s.home.preferences.filter(v => v.memberId !== p.memberId)]; s.prefVersion = p.version; s.view = 'ai'; }); }
  function toggleMember(id: string) { if (!s.busy) s.memberIds = s.memberIds.includes(id) ? s.memberIds.filter(v => v !== id) : [...s.memberIds, id]; }
  async function runAi(action: 'ai.generate' | 'ai.import' | 'ai.recommend', replaceId = '') {
    if (!s.home || s.busy) return;
    if (s.aiRequestId && (!s.aiResult || ['running', 'unknown'].includes(s.aiResult.status))) { s.error = '上次智能请求结果尚未确定，请先查看原结果'; return; }
    const text = action === 'ai.generate' ? s.generateText : action === 'ai.import' ? s.importText : s.aiText;
    const imageIds = action === 'ai.import' ? (s.editor?.images || []).slice(0, 3).map(i => i.id) : [];
    if (!text.trim() && !imageIds.length) { s.error = action === 'ai.import' ? '先选择截图或粘贴文字' : '先写下你的要求'; return; }
    if (action === 'ai.recommend' && !s.memberIds.length) { s.error = '先选择谁一起吃'; return; }
    const data = {text, memberIds: action === 'ai.recommend' ? [...s.memberIds] : [], imageIds, mode: replaceId ? 'single' : s.aiMode, excludedRecipeIds: replaceId && !replaceId.startsWith('new/') ? [replaceId] : []};
    const editor = s.editor, old = replaceId ? recipeClone(s.aiResult?.candidates || []) : [], active = ownerGuard();
    s.aiRequestId = recipeRequestId(); s.aiAction = action; s.aiInput = {...data, requestId: s.aiRequestId, replaceId, replaceCandidates: old, editorRequestId: editor?.requestId || '', editorSnapshot: editor ? JSON.stringify(toRecipeWrite(editor)) : ''}; s.aiResult = {requestId: s.aiRequestId, status: 'running', draft: null, candidates: [], warnings: [], error: ''}; persist();
    const dispatchedId = s.aiRequestId;
    await work(async f => {
      try { return await api.ai(f, action, {...data, requestId: s.aiRequestId}); }
      catch (error) { if (active() && s.aiRequestId === dispatchedId && !['NETWORK', 'READ_TIMEOUT', 'AI_SUBMISSION_UNKNOWN'].includes((error as {code?: string}).code || '')) s.aiResult = {requestId: dispatchedId, status: 'failed', draft: null, candidates: [], warnings: [], error: error instanceof Error ? error.message : '智能请求未完成'}; throw error; }
    }, result => applyAi(result, editor, replaceId, old));
  }
  function applyAi(result: RecipeAiResult, editor: RecipeEditor | null, replaceId = '', old: RecipeCandidate[] = []) {
    s.aiResult = result;
    if (result.status !== 'succeeded') { s.error = result.error || (result.status === 'running' ? '正在整理，请稍后查看原结果' : '结果暂未确定，请查看原结果'); return; }
    if (result.draft && s.editor === editor && editor && editor.requestId === s.aiInput?.editorRequestId && !s.aiInput?.applied) {
      if (JSON.stringify(toRecipeWrite(editor)) === s.aiInput?.editorSnapshot) applyDraft();
      else s.error = '生成的草稿已准备好。当前编辑内容已变化，可点击应用草稿后再确认。';
    }
    if (replaceId && result.candidates.length) s.aiResult = {...result, candidates: old.map(c => (c.recipeId || `new/${c.recipe.name}`) === replaceId ? result.candidates[0] : c)};
    if (result.warnings.length) s.error = result.warnings.join('；');
  }
  function applyDraft() { const draft = s.aiResult?.draft, editor = s.editor; if (!draft || !editor || editor.requestId !== s.aiInput?.editorRequestId || s.busy && s.aiResult?.status !== 'succeeded') return; const generated = recipeEditor({...draft, images: editor.images}); s.editor = {...generated, id: editor.id, version: editor.version, requestId: editor.requestId}; if (s.aiInput) s.aiInput.applied = true; persist(); }
  async function recheckAi() { if (!s.aiRequestId) return; const editor = s.editor; await work(f => api.ai(f, 'ai.get', {requestId: s.aiRequestId}), result => applyAi(result, editor, String(s.aiInput?.replaceId || ''), (s.aiInput?.replaceCandidates || []) as RecipeCandidate[])); }
  async function resetAi() { const active = ownerGuard(); if (s.aiRequestId && (!s.aiResult || ['running', 'unknown'].includes(s.aiResult.status)) && !await confirm('原请求可能仍在处理。重新发起可能产生另一次智能请求，确认开始新的请求吗？')) return; if (!active()) return; s.aiResult = null; s.aiRequestId = ''; s.aiInput = null; persist(); }
  async function saveSuggested() { const detail = s.detail, active = ownerGuard(); if (!detail) return; if (s.editor && !await confirm('有未保存的菜谱草稿，要改为编辑这道新菜吗？')) return; if (!active() || s.detail !== detail) return; s.editor = recipeEditor({...detail.recipe, images: detail.images}); pendingSave = null; s.entry = 'manual'; s.view = 'editor'; persist(); }
  const unsubscribe = onSessionChanged(() => { if (owner !== storageScope()) { clear(); owner = storageScope(); s.error = '账号已变化，请重新打开菜谱'; } });
  watch(() => [s.editor, s.selected, s.aiText, s.aiMode, s.memberIds, s.importText, s.generateText], persist, {deep: true});
  onShow(() => { void refresh(); timer = setInterval(() => { if (s.view === 'shopping' && !s.editItemId && !s.busy && !s.loading) void refresh(); }, 15000); });
  onHide(() => { persist(); scope.invalidate(); invalidateSync(); if (timer) clearInterval(timer); timer = undefined; s.loading = s.busy = false; });
  onUnmounted(() => { persist(); disposed = true; scope.invalidate(); invalidateSync(); unsubscribe(); if (timer) clearInterval(timer); });
  function accountName(id: string) { return s.home?.accounts.find(a => a.userId === id)?.name || '家人'; }
  return {s, filtered, currentList, currentRecipe, refresh, retrySync, dish, candidateDish, select, selectRecipe, selectedRecipe, open, startEditor, resumeEditor, saveEditor, discardEditor, removeRecipe, choosePhoto, removePhoto, previewPhoto, switchTab, back, prepare, exclude, newSummaryItem, generateList, toggle, addItem, deleteItem, editItem, saveItem, renameList, deleteList, openPreference, savePreference, toggleMember, runAi, recheckAi, resetAi, applyDraft, saveSuggested, accountName, persist};
}
