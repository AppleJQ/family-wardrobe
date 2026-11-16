import { Identity, ImageStorage, Input, Repository, Unit } from './model';
import { RecipeAssetRecord, RecipeImage } from './recipe-model';
import { recipeAuth } from './recipe-access';
import { recipeFail, recipeHash, recipeRequestId, recipeText } from './recipe-core';

export async function recipeAsset(unit: Unit, familyId: string, id: string): Promise<RecipeAssetRecord> {
  const row = await unit.get('recipe_assets', id);
  if (!row || row.familyId !== familyId || row.status !== 'active' || !row.fileId) return recipeFail('NOT_FOUND', '图片不存在或无权访问');
  return row;
}

export async function recipeSignImages(repo: Repository, storage: ImageStorage, userId: string, familyId: string, ids: string[], now: () => number = Date.now, identity?: Identity): Promise<RecipeImage[]> {
  await recipeAuth(repo, userId, familyId, now, identity);
  const rows = await Promise.all(ids.map(id => recipeAsset(repo, familyId, id)));
  const fileIds = [...new Set(rows.map(row => row.fileId))], urls: Record<string, string> = {};
  for (let start = 0; start < fileIds.length; start += 50) Object.assign(urls, await storage.urls(fileIds.slice(start, start + 50)));
  // Active asset handles are immutable through the recipes API. Rechecking each
  // handle in this transaction scales with every photo on the page and can exceed
  // the document-operation limit; only the membership/session fence needs commit
  // ordering after URL signing.
  await repo.transaction(unit => recipeAuth(unit, userId, familyId, now, identity));
  return rows.map(row => {
    const url = urls[row.fileId];
    if (!url || !/^https:\/\//.test(url)) return recipeFail('IMAGE_UNAVAILABLE', '图片暂时不可用，请稍后重试');
    return { id: row._id, url };
  });
}

export function createRecipeAssets(repo: Repository, storage: ImageStorage, now: () => number = Date.now) {
  async function upload(input: Input, userId: string, familyId: string, identity?: Identity): Promise<RecipeImage> {
    const requestId = recipeRequestId(input.requestId), base64 = recipeText(input.photoBase64, 700000), fingerprint = recipeHash(base64);
    const claimed = await repo.transaction(async unit => {
      await recipeAuth(unit, userId, familyId, now, identity);
      const id = recipeHash(`recipe/image/${familyId}/${userId}/${requestId}`).slice(0, 40), old = await unit.get('recipe_assets', id);
      if (old) {
        if (old.fingerprint !== fingerprint) return recipeFail('REQUEST_CONFLICT', '请求编号已用于其他图片');
        return { row: old, owner: false };
      }
      const row: RecipeAssetRecord = { _id: id, familyId, createdBy: userId, createdAt: now(), updatedAt: now(), status: 'uploading', fileId: '', cloudPath: `recipes/${familyId}/${id}.jpg`, fingerprint };
      await unit.put('recipe_assets', row); return { row, owner: true };
    });
    const row = claimed.row;
    const signed = async () => (await recipeSignImages(repo, storage, userId, familyId, [row._id], now, identity))[0];
    if (!claimed.owner) {
      if (row.status !== 'active') return recipeFail(row.status === 'uploading' ? 'UPLOAD_RUNNING' : 'UPLOAD_FAILED', '图片尚未可用，请检查原请求');
      return signed();
    }
    let fileId = '';
    try {
      fileId = await storage.upload(row.cloudPath, base64);
      await repo.transaction(async unit => {
        await recipeAuth(unit, userId, familyId, now, identity);
        const current = await unit.get('recipe_assets', row._id);
        if (!current || current.status !== 'uploading' || current.fingerprint !== fingerprint || current.cloudPath !== row.cloudPath) return recipeFail('UPLOAD_FAILED', '上传状态已变化');
        await unit.put('recipe_assets', { ...current, status: 'active', fileId, updatedAt: now() });
      });
    } catch (error) {
      if (fileId) {
        // A lost commit acknowledgement is not proof that activation failed.
        let persisted: RecipeAssetRecord | null;
        const published = (current: RecipeAssetRecord | null) => current?.status === 'active' && current.fileId === fileId && current.fingerprint === fingerprint && current.cloudPath === row.cloudPath;
        try { persisted = await repo.get('recipe_assets', row._id); }
        catch { return recipeFail('UPLOAD_UNKNOWN', '上传结果暂不确定，图片已保留，请重查原请求'); }
        if (published(persisted)) return signed();
        // A durable failed-state claim conflicts with a late activation commit.
        try {
          await repo.transaction(async unit => {
            const current = await unit.get('recipe_assets', row._id);
            if (current?.status === 'uploading' && current.fingerprint === fingerprint && current.cloudPath === row.cloudPath) await unit.put('recipe_assets', { ...current, status: 'failed', fileId, updatedAt: now() });
          });
          persisted = await repo.get('recipe_assets', row._id);
        } catch { return recipeFail('UPLOAD_UNKNOWN', '上传结果暂不确定，图片已保留，请重查原请求'); }
        if (published(persisted)) return signed();
        if (!persisted || persisted.status !== 'failed' || persisted.fileId !== fileId || persisted.fingerprint !== fingerprint || persisted.cloudPath !== row.cloudPath) return recipeFail('UPLOAD_UNKNOWN', '上传结果暂不确定，图片已保留，请重查原请求');
        try { await storage.remove(fileId); }
        catch { return recipeFail('CLEANUP_PENDING', '图片清理未完成，请稍后重试'); }
      } else {
        await repo.transaction(async unit => {
          const current = await unit.get('recipe_assets', row._id);
          if (current?.status === 'uploading' && current.fingerprint === fingerprint) await unit.put('recipe_assets', { ...current, status: 'failed', updatedAt: now() });
        });
      }
      throw error;
    }
    return signed();
  }
  return { upload, sign: (userId: string, familyId: string, ids: string[], identity?: Identity) => recipeSignImages(repo, storage, userId, familyId, ids, now, identity) };
}
