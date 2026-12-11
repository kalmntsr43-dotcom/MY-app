import {describe,it,expect} from 'vitest'
import {assertRecoveryOwnerScope} from './deviceRecoveryPolicy'
import type {SameDeviceRecoveryBackup} from './sameDeviceRecoveryBackup'
const archive=(stores:unknown[]):SameDeviceRecoveryBackup=>({app:'daftar-al-mahall',mode:'same_device_recovery',formatVersion:1,manifestVersion:1,deviceId:'test-device',exportedAt:'2026-12-11T00:00:00Z',checksum:'test-checksum',tables:{stores}})
const linked={id:'s1',ownerUserId:'u1',syncStatus:'linked'}
const pending={id:'s2',ownerUserId:'u1',syncStatus:'pending_link'}
describe('owner authorization for same device recovery',()=>{
 it('allows linked owned store plus the same user pending local store',()=>{expect(()=>assertRecoveryOwnerScope(archive([linked,pending]),'u1',new Set(['s1']))).not.toThrow()})
 it('rejects missing cloud membership even for an apparent local owner',()=>{expect(()=>assertRecoveryOwnerScope(archive([linked]),'u1',new Set())).toThrow()})
 it('rejects another account, ownerless or unidentified legacy data without claiming it',()=>{
  for(const store of [{...pending,ownerUserId:'u2'},{...pending,ownerUserId:undefined},{...pending,syncStatus:undefined}])
    expect(()=>assertRecoveryOwnerScope(archive([linked,store]),'u1',new Set(['s1']))).toThrow()
 })
})
