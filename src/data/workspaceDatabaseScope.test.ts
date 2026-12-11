import {describe,it,expect,vi} from 'vitest'
import {deriveWorkspaceDatabaseName,ensureWorkspaceDatabaseName,readBootWorkspaceDatabaseName} from './workspaceDatabaseScope'
const alice='00000000-0000-4000-8000-000000000101'
const bob='00000000-0000-4000-8000-000000000102'
const store='10000000-0000-4000-8000-000000000101'
const staff={store_id:store,role:'cashier',status:'active'}
describe('account and membership scoped database',()=>{
  it('preserves existing owner database and separates every staff actor and role',async()=>{
    expect(await deriveWorkspaceDatabaseName(alice,[])).toBe('daftar-al-mahall-v2')
    expect(await deriveWorkspaceDatabaseName(alice,[{...staff,role:'owner'}])).toBe('daftar-al-mahall-v2')
    const original=await deriveWorkspaceDatabaseName(alice,[staff])
    expect(original).not.toBe(await deriveWorkspaceDatabaseName(bob,[staff]))
    expect(original).not.toBe(await deriveWorkspaceDatabaseName(alice,[{...staff,role:'manager'}]))
    expect(original).not.toBe(await deriveWorkspaceDatabaseName(alice,[{...staff,status:'suspended'}]))
    expect(original).not.toBe(await deriveWorkspaceDatabaseName(alice,[{...staff,status:'invited'}]))
  })
  it('is stable for reordered rows and refuses malformed memberships',async()=>{
    const other={...staff,store_id:'10000000-0000-4000-8000-000000000102',role:'owner'}
    expect(await deriveWorkspaceDatabaseName(alice,[staff,other])).toBe(await deriveWorkspaceDatabaseName(alice,[other,staff]))
    await expect(deriveWorkspaceDatabaseName(alice,[staff,staff])).rejects.toThrow()
    await expect(deriveWorkspaceDatabaseName(alice,[{...staff,role:'admin'}])).rejects.toThrow()
  })
  it('requests reload rather than changing a running Dexie singleton',async()=>{
    const expected=await deriveWorkspaceDatabaseName(alice,[staff])
    let value:string|null=null
    const storage={getItem:()=>value,setItem:(_key:string,next:string)=>{value=next}}
    const reload=vi.fn()
    expect(ensureWorkspaceDatabaseName(expected,storage,reload)).toBe(false)
    expect(readBootWorkspaceDatabaseName(storage)).toBe(expected)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(readBootWorkspaceDatabaseName({getItem:()=>'/invalid'})).toBe('daftar-al-mahall-v2')
  })
})
