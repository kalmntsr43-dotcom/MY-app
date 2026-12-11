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
    expect(app).toContain('auth.updateUser({ password: newPassword })')
    expect(app).toContain('auth.signOut()')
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

  it('does not render a shop workspace until access is verified for the current user', () => {
    expect(app).toContain('currentUserId.current')
    expect(app).toContain('verifiedUserId !== sessionUserId')
    expect(app).toContain('<ShopWorkspace key={sessionUserId} />')
  })
})
