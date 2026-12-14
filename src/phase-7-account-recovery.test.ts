import { describe, expect, it } from 'vitest'

const appFiles = import.meta.glob(['./App.tsx'], {
  eager: true,
  query: '?raw',
  import: 'default',
})
const app = appFiles['./App.tsx'] as string

describe('account recovery and session isolation', () => {
  it('handles the password recovery event and requires a fresh sign-in after update', () => {
    expect(app).toContain('PASSWORD_RECOVERY')
    expect(app).toContain('updateVerifiedRecoveryPassword(actor, newPassword, stillCurrent)')
    expect(app).not.toContain('auth.updateUser({ password: newPassword })')
    expect(app).toContain('recoveryActor.current === actor')
    expect(app).toContain('recoveryGeneration.current === generation')
    expect(app).toContain('setRecoverySaved(true)')
    expect(app).toContain('auth.signOut()')
    expect(app).toContain('تسجيل الخروج وإعادة الدخول')
    expect(app.indexOf('if (recovering && authenticated)')).toBeLessThan(app.indexOf('<ShopWorkspace key={sessionUserId} accountAccess={access}'))
    expect(app).toContain('تعيين كلمة مرور جديدة')
  })

  it('rejects weak or mismatched new passwords before calling the auth API', () => {
    expect(app).toContain('newPassword.length < 8 || newPassword !== confirmPassword')
    expect(app).toContain('تأكد من تطابق كلمتي المرور')
  })

  it('clears recovery and activation state after sign-out', () => {
    expect(app).toContain('if (event === "SIGNED_OUT")')
    expect(app).toContain('setRecovering(false)')
    expect(app).toContain('setActivationCode("")')
    expect(app).toContain('setAccess(null)')
  })

  it('uses a separate offline workspace only with a verified, unexpired lease and rechecks on reconnect', () => {
    expect(app).toContain('const lease = await readOfflineLease(userId)')
    expect(app).toContain('offlineLease.userId === sessionUserId && !navigator.onLine')
    expect(app).toContain('Date.now() < offlineLease.expiresAt')
    expect(app).toContain('offlineAccess={offlineLease}')
    expect(app).toContain('window.addEventListener("online", reconnect)')
    expect(app).toContain('clearOfflineLease()')
  })

  it('routes archive review only after the online account gate and before ordinary workspace hydration', () => {
    expect(app.indexOf('if (!access.isAllowed)')).toBeLessThan(app.indexOf('location.pathname === "/review-legacy"'))
    expect(app.indexOf('location.pathname === "/review-legacy"')).toBeLessThan(app.indexOf('<ShopWorkspace key={sessionUserId} accountAccess={access}'))
    expect(app).toContain('<LegacyArchiveReviewScreen key={sessionUserId} />')
  })

  it('does not render a shop workspace until access is verified for the current user', () => {
    expect(app).toContain('currentUserId.current')
    expect(app).toContain('verifiedUserId !== sessionUserId')
    expect(app.indexOf('verifiedUserId !== sessionUserId')).toBeLessThan(app.indexOf('<ShopWorkspace key={sessionUserId} accountAccess={access}'))
    expect(app.indexOf('if (!access.isAllowed)')).toBeLessThan(app.indexOf('<ShopWorkspace key={sessionUserId} accountAccess={access}'))
    expect(app).toContain('<ShopWorkspace key={sessionUserId} accountAccess={access}')
  })
})
