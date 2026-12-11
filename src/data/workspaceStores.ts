import type { Store } from '../domain/types'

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
    store.ownerUserId === userId && store.role === 'owner' && permittedStoreIds.has(store.id) && cursorStoreIds.has(store.id))
}
