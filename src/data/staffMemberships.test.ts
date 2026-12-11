import { describe, expect, it } from 'vitest'
import { isEditableStaffMembership, parseStaffInvitations, parseStaffMemberships, parseStaffAuditEntries } from './staffMemberships'

const stamp = '2026-12-01T00:00:00Z'
const owner = {id:'m-owner',store_id:'shop-a',user_id:'owner-a',role:'owner',status:'active',updated_at:stamp}
const staff = {id:'m-staff',store_id:'shop-a',user_id:'staff-a',role:'cashier',status:'invited',updated_at:stamp}
describe('owner-scoped staff membership response',()=>{
  it('parses only membership identity, role and state',()=>{
    expect(parseStaffMemberships([owner,{...staff,email:'not exposed'}],'shop-a','owner-a')).toEqual([
      {id:'m-owner',userId:'owner-a',role:'owner',status:'active',updatedAt:stamp},
      {id:'m-staff',userId:'staff-a',role:'cashier',status:'invited',updatedAt:stamp},
    ])
  })
  it('fails closed for missing owner, wrong tenant, duplicate user or invalid role',()=>{
    for(const rows of [[staff],[owner,{...staff,store_id:'shop-b'}],[owner,{...staff,user_id:'owner-a'}],[owner,{...staff,role:'admin'}],[owner,{...staff,status:'unknown'}],[{...owner,status:'suspended'}]]) {
      expect(()=>parseStaffMemberships(rows,'shop-a','owner-a')).toThrow()
    }
  })
})

it('does not offer edits for owner or unaccepted invitations',()=>{
  const [o,s] = parseStaffMemberships([owner,staff],'shop-a','owner-a')
  expect(isEditableStaffMembership(o)).toBe(false)
  expect(isEditableStaffMembership(s)).toBe(false)
  expect(isEditableStaffMembership({...s,status:'active'})).toBe(true)
  expect(isEditableStaffMembership({...s,status:'suspended'})).toBe(true)
})
it('preserves the exact optimistic version and rejects invalid versions',()=>{
  const version = '2026-12-01T00:00:00.123456+00:00'
  expect(parseStaffMemberships([owner,{...staff,updated_at:version}],'shop-a','owner-a')[1].updatedAt).toBe(version)
  expect(()=>parseStaffMemberships([owner,{...staff,updated_at:'bad'}],'shop-a','owner-a')).toThrow()
})

it('parses invitation identity, role and exact expiration, rejects duplicate or invalid roles',()=>{
  const row={id:'60000000-0000-4000-8000-000000000973',store_id:'10000000-0000-4000-8000-000000000971',store_name:'محل',role:'cashier',updated_at:'2026-12-01T00:00:00.123456Z',expires_at:'2026-12-08T00:00:00.123456Z'}
  expect(parseStaffInvitations([row])).toEqual([{id:row.id,storeId:row.store_id,storeName:row.store_name,role:row.role,updatedAt:row.updated_at,expiresAt:row.expires_at}])
  for(const rows of [[row,row],[{...row,role:'owner'}],[{...row,expires_at:row.updated_at}],[{...row,id:'unknown'}]]) expect(()=>parseStaffInvitations(rows)).toThrow()
})

it('parses owner audit entries without exposing stored session identifiers or unknown details',()=>{
  const row={id:'70000000-0000-4000-8000-000000000971',store_id:'shop-a',actor_user_id:'00000000-0000-4000-8000-000000000971',entity_id:'60000000-0000-4000-8000-000000000973',entity_type:'store_membership',action:'staff_membership_updated',created_at:'2026-12-01T00:00:00Z',details:{user_id:'00000000-0000-4000-8000-000000000973',role:'cashier',previous_role:'manager',status:'suspended',session_id:'internal'}}
  const [entry]=parseStaffAuditEntries([row],'shop-a')
  expect(entry).toMatchObject({role:'cashier',previousRole:'manager',status:'suspended'})
  expect(JSON.stringify(entry)).not.toContain('internal')
  expect(()=>parseStaffAuditEntries([row],'shop-b')).toThrow()
})
