import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('approved connected pulse identity', () => {
  it('retains the exact approved SVG paths and consistent icon source', () => {
    const svg = read('../../public/favicon.svg')
    expect(svg).toContain('viewBox="0 0 168 168"')
    expect(svg).toContain('M99 29A48 48 0 1 0 107 73')
    expect(svg).toContain('M18 69H38L52 48L66 79L86 49H108')
    expect(svg).toContain('M93 49L108 49V64')
    expect(svg).toContain('fill="#092D2B"')
    expect(svg).toContain('stroke="#64DCC1"')
    // The transparent header variant must contain the identical artwork, with only the background removed.
    expect(read('../../public/connected-pulse.svg')).toBe(svg.replace('  <rect width="168" height="168" fill="#092D2B"/>\n', ''))
    expect(read('./StoreMark.tsx')).toContain('src="/favicon.svg"')
    expect(read('../../index.html')).toContain('href="/favicon.svg"')
    expect(read('../../vite.config.ts')).toContain("src: '/favicon.svg'")
  })
  it('keeps all entry methods and recovery alongside the approved identity', () => {
    const auth = read('../features/auth/AuthScreen.tsx')
    expect(auth).toContain('نبض تجارتك، كل يوم')
    expect(auth).toContain('src="/connected-pulse.svg"')
    expect(auth).toContain('ثبّت حسابك بالبريد المؤكد قبل تسجيل الخروج')
    for (const entry of ['signInWithPassword','signUp','resetPasswordForEmail','startGoogleSignIn','signInAnonymously','/recover-device']) expect(auth).toContain(entry)
    expect(read('../App.tsx')).toContain('<StoreMark />')
  })
})
