// A signed, short-lived permission to open previously downloaded owner stores.
// This is not a cloud access token and must never be used to authorize an RPC.
export const OFFLINE_LEASE_MAX_MS = 8 * 60 * 60 * 1000
export interface OfflineLease {
  v: 1
  aud: string
  userId: string
  deviceId: string
  storeIds: string[]
  issuedAt: number
  expiresAt: number
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const fail = () => new Error('تصريح العمل دون اتصال غير صالح؛ اتصل بالإنترنت للتحقق مجدداً.')
function decode(part: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) throw fail()
  const bytes = atob(part.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(bytes, value => value.charCodeAt(0))
}
export async function verifyOfflineLease(
  token: unknown, key: JsonWebKey,
  expected: { aud: string; userId: string; deviceId: string; now: number },
): Promise<OfflineLease> {
  if (typeof token !== 'string' || token.length > 16384 || !key ||
      key.kty !== 'EC' || key.crv !== 'P-256' || 'd' in key ||
      !Number.isSafeInteger(expected.now)) throw fail()
  const parts = token.split('.')
  if (parts.length !== 2) throw fail()
  const [payload, signature] = parts
  const sig = decode(signature)
  if (sig.length !== 64) throw fail()
  const publicKey = await crypto.subtle.importKey('jwk', key, {name:'ECDSA',namedCurve:'P-256'}, false, ['verify'])
  if (!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},publicKey,sig,new TextEncoder().encode(payload))) throw fail()
  const raw: unknown = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decode(payload)))
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw fail()
  const v = raw as Partial<OfflineLease>
  if (v.v !== 1 || v.aud !== expected.aud || v.userId !== expected.userId || v.deviceId !== expected.deviceId ||
      !uuid.test(v.userId ?? '') || !uuid.test(v.deviceId ?? '') ||
      !Array.isArray(v.storeIds) || v.storeIds.length === 0 || v.storeIds.length > 100 ||
      !v.storeIds.every(id => typeof id === 'string' && uuid.test(id)) ||
      new Set(v.storeIds).size !== v.storeIds.length ||
      !Number.isSafeInteger(v.issuedAt) || !Number.isSafeInteger(v.expiresAt) ||
      v.issuedAt! > expected.now || v.expiresAt! <= expected.now ||
      v.expiresAt! <= v.issuedAt! || v.expiresAt! - v.issuedAt! > OFFLINE_LEASE_MAX_MS) throw fail()
  return v as OfflineLease
}
