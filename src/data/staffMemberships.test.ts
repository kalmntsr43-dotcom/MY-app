import { describe, expect, it } from 'vitest'
import { parseStaffMemberships } from './staffMemberships'

const owner = {id:'m-owner',store_id:'shop-a',user_id:'owner-a',role:'owner',status:'active'}
const staff = {id:'m-staff',store_id:'shop-a',user_id:'staff-a',role:'cashier',status:'invited'}
describe('owner-scoped staff membership response',()=>{
  it('parses only membership identity, role and state',()=>{
    expect(parseStaffMemberships([owner,{...staff,email:'not exposed'}],'shop-a','owner-a')).toEqual([
      {id:'m-owner',userId:'owner-a',role:'owner',status:'active'},
      {id:'m-staff',userId:'staff-a',role:'cashier',status:'invited'},
    ])
  })
  it('fails closed for missing owner, wrong tenant, duplicate user or invalid role',()=>{
    for(const rows of [[staff],[owner,{...staff,store_id:'shop-b'}],[owner,{...staff,user_id:'owner-a'}],[owner,{...staff,role:'admin'}],[owner,{...staff,status:'unknown'}],[{...owner,status:'suspended'}]]) {
      expect(()=>parseStaffMemberships(rows,'shop-a','owner-a')).toThrow()
    }
  })
})
