import type { Role, Store } from '../domain/types'

/**
 * Keep cloud-authorized stores and this user's unlinked local stores visible
 * as separate workspaces. A pending local store is never treated as a cloud
 * membership and is never linked by this selector.
 */
export function getAvailableWorkspaceStores(
  localStores: Store[],
  allowedStoreIds: Set<string>,
  currentUserId: string,
): Store[] {
  return localStores.filter((store) =>
    store.onboardingCompleted === true && (
      (allowedStoreIds.has(store.id) && !(store.syncStatus === 'pending_link' && !store.ownerUserId)) ||
      (store.syncStatus === 'pending_link' && store.ownerUserId === currentUserId)
    ),
  )
}

/** Cold offline start never grants a local role from an untrusted archive. */
export function getOfflineOwnerStores(localStores: Store[], permittedStoreIds: ReadonlySet<string>, userId: string, cursorStoreIds: ReadonlySet<string>): Store[] {
  return localStores.filter(store => store.onboardingCompleted === true && store.syncStatus === 'linked' &&
    store.ownerUserId === userId && store.role === 'owner' &&
    (!store.cacheAccess || (store.cacheAccess.userId === userId && store.cacheAccess.role === 'owner')) && permittedStoreIds.has(store.id) && cursorStoreIds.has(store.id))
}

/** Validate the membership response instead of trusting cached presentation roles. */
export function parseActiveWorkspaceRoles(rows: readonly { store_id: unknown; role: unknown }[]): Map<string, Role> {
  const roles = new Map<string, Role>()
  for (const row of rows) {
    if (typeof row.store_id !== 'string' || !row.store_id.trim() ||
        (row.role !== 'owner' && row.role !== 'manager' && row.role !== 'cashier') || roles.has(row.store_id)) {
      throw new Error('بيانات عضوية المحل من الخادم غير صالحة.')
    }
    roles.set(row.store_id, row.role)
  }
  return roles
}

/** Keep mismatched caches intact but inaccessible through workspace startup.
 * Legacy owner caches have an explicit owner identity; legacy staff caches do not
 * prove which actor populated them. Do not infer identity from role equality.
 */
export function assertWorkspaceCacheAccess(store: Store, roles: ReadonlyMap<string, Role>, userId: string): void {
  const role = roles.get(store.id)
  if (!role && store.syncStatus === 'pending_link' && store.ownerUserId === userId && store.role === 'owner' &&
      (!store.cacheAccess || (store.cacheAccess.userId === userId && store.cacheAccess.role === 'owner'))) return
  if (!role || store.role !== role ||
      (store.cacheAccess ? store.cacheAccess.userId !== userId || store.cacheAccess.role !== role
        : role !== 'owner' || store.ownerUserId !== userId)) {
    throw new Error('لا تتطابق هوية الحساب أو صلاحياته الحالية مع النسخة المحلية للمحل. أبقينا البيانات والعمليات المحفوظة دون حذف أو رفع؛ يلزم فتح نسخة منفصلة آمنة أو مراجعة النسخة الحالية.')
  }
}

/** A running workspace must not use a different actor or an outdated server role. */
export class WorkspaceAccessChangedError extends Error {
  constructor() {
    super('تعذر التحقق من الحساب أو تغيرت صلاحية المحل. أوقفنا العمل والمزامنة واحتفظنا بالعمليات المحلية. أعد تسجيل الدخول أو تحقق من الاتصال.')
    this.name = 'WorkspaceAccessChangedError'
  }
}
export type WorkspaceAccessCheck = () => Promise<void>

export function assertRunningWorkspaceAccess(
  store: Store, expectedUserId: string, sessionUserId: string | undefined,
  serverRole: unknown, accountAllowed: boolean,
): void {
  if (!expectedUserId || sessionUserId !== expectedUserId || !accountAllowed) throw new WorkspaceAccessChangedError()
  const scope = store.cacheAccess ?? { userId: store.ownerUserId, role: 'owner' }
  if (scope.userId !== expectedUserId || scope.role !== store.role) throw new WorkspaceAccessChangedError()
  // Before initial cloud creation only the original local owner may proceed.
  // The existing link RPC independently rejects any pre-existing association.
  if (store.syncStatus === 'pending_link' && store.role === 'owner' &&
      !store.syncBootstrap?.snapshotId && (serverRole === null || serverRole === 'owner')) return
  if (serverRole !== store.role) throw new WorkspaceAccessChangedError()
}

export type LocalActorScope = NonNullable<Store['cacheAccess']>
export function getLocalActorScope(store: Store): LocalActorScope | undefined {
  if (store.cacheAccess && store.cacheAccess.role === store.role && store.cacheAccess.userId) return store.cacheAccess
  if (!store.cacheAccess && store.role === 'owner' && store.ownerUserId) return {userId:store.ownerUserId,role:'owner'}
  return undefined
}
export class QueuedActorMismatchError extends WorkspaceAccessChangedError {
  constructor() {
    super()
    this.name='QueuedActorMismatchError'
    this.message='توجد عمليات محلية بهوية أو صلاحية مختلفة؛ أبقيناها دون إرسال. يلزم فتح النسخة الأصلية أو مراجعتها بأمان.'
  }
}
/** Never relabel a staff operation. Legacy unscoped events remain usable only
 * from an owner cache already verified by the workspace, to preserve the
 * pre-Stage-6 single-owner workflow. They are not proven per-event attribution. */
export function assertQueuedActor(event: {actorScope?:LocalActorScope}, expected:LocalActorScope):void {
  if (!expected.userId || (event.actorScope ?
    event.actorScope.userId!==expected.userId || event.actorScope.role!==expected.role
    : expected.role!=='owner')) throw new QueuedActorMismatchError()
}

/** A concurrent snapshot winner can be reused only if its atomic cursor and
 * persisted identity are complete. Never adopt a legacy or other-role cache. */
export function isCompletedWorkspaceCache(store: Store, cursor: {storeId:string;revision:number}, storeId:string,userId:string,role:Role):boolean {
  return store.id===storeId&&store.onboardingCompleted===true&&store.syncStatus==='linked'&&store.role===role&&store.cacheAccess?.userId===userId&&store.cacheAccess.role===role&&cursor.storeId===storeId&&Number.isSafeInteger(cursor.revision)&&cursor.revision>=0
}
