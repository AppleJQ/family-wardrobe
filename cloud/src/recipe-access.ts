import { identitySession, identityUserId } from './identity';
import { Collection, Entities, Identity, ListOptions, Repository, Unit } from './model';
import { recipeFail, recipeHash } from './recipe-core';

/** Revalidate at every asynchronous boundary; transaction writes fence revocation. */
export async function recipeAuth(unit: Unit, userId: string, expectedFamilyId = '', now: () => number = Date.now, identity?: Identity) {
  if (identity && identityUserId(identity) !== userId) return recipeFail('UNAUTHENTICATED', '请重新登录');
  const user = await unit.get('users', userId);
  if (!user || user.status !== 'active') return recipeFail('UNAUTHENTICATED', '请重新登录');
  const transactional = typeof (unit as Partial<Repository>).list !== 'function';
  const trustedSession = identity && identitySession(identity);
  if (trustedSession) {
    const session = await unit.get('auth_sessions', trustedSession.id);
    if (!session || session.userId !== userId || session.tokenHash !== trustedSession.id || session.revokedAt !== null || session.expiresAt <= now() || session.expiresAt !== trustedSession.expiresAt) return recipeFail('UNAUTHENTICATED', '登录已过期，请重新登录');
    const account = await unit.get('auth_accounts', session.accountId);
    if (!account || account.status !== 'active' || account.userId !== userId || account.username !== user.username) return recipeFail('UNAUTHENTICATED', '请重新登录');
    if (transactional) {
      await unit.put('auth_sessions', { ...session, updatedAt: now() });
      await unit.put('auth_accounts', { ...account, updatedAt: now() });
    }
  }
  if (!user.activeFamilyId || expectedFamilyId && user.activeFamilyId !== expectedFamilyId) return recipeFail('NO_FAMILY', '家庭权限已变化，请刷新');
  const family = await unit.get('families', user.activeFamilyId);
  const membership = await unit.get('family_memberships', recipeHash(`${user.activeFamilyId}/${userId}`));
  if (!family || family._id !== user.activeFamilyId || family.status !== 'active' || !membership || membership.familyId !== family._id || membership.userId !== userId || membership.status !== 'active') return recipeFail('NO_FAMILY', '家庭权限已变化，请刷新');
  if (transactional) {
    await unit.put('users', { ...user, updatedAt: now() });
    await unit.put('family_memberships', { ...membership, version: membership.version + 1, updatedAt: now() });
  }
  return { user, family, familyId: family._id, membership };
}

export async function recipeAll<K extends Collection>(repo: Repository, collection: K, filter: Partial<Entities[K]>): Promise<Entities[K][]> {
  const result: Entities[K][] = []; let before: ListOptions['before'];
  for (;;) {
    const rows = await repo.list(collection, filter, { before, limit: 100 }); result.push(...rows);
    if (rows.length < 100) return result;
    const last = rows[rows.length - 1]; before = { createdAt: last.createdAt, id: last._id };
  }
}
