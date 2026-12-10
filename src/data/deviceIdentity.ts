import Dexie, { type EntityTable } from 'dexie'

interface DeviceIdentityRecord {
  id: 'current'
  deviceId: string
  createdAt: string
  updatedAt: string
}

class DeviceIdentityDatabase extends Dexie {
  identities!: EntityTable<DeviceIdentityRecord, 'id'>

  constructor() {
    super('daftar-al-mahall-device-identity-v1')
    this.version(1).stores({
      identities: 'id',
    })
  }
}

const identityDatabase = new DeviceIdentityDatabase()

function createDeviceId(): string {
  if (!globalThis.crypto?.getRandomValues) {
    throw new Error('A secure random source is required to create a device identity')
  }
  if (typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID()

  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * Stable per-origin browser identity stored outside the business database.
 * A transaction serializes first-time creation across tabs.
 * Clearing all site data also removes this identity; it is not a hardware ID.
 */
export async function getStableDeviceId(): Promise<string> {
  return identityDatabase.transaction('rw', identityDatabase.identities, async () => {
    const current = await identityDatabase.identities.get('current')
    if (current && typeof current.deviceId === 'string' && current.deviceId.trim()) {
      return current.deviceId
    }

    const timestamp = new Date().toISOString()
    const deviceId = createDeviceId()
    await identityDatabase.identities.put({
      id: 'current',
      deviceId,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    return deviceId
  })
}
