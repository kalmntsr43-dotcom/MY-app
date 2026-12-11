import {describe,it,expect} from 'vitest'
import {parsePlatformOverview} from './platformOverview'
const sample={as_of:'2026-12-11T00:00:00Z',stores:{total:2,new_30_days:1,onboarded:1,trial:1,subscription:1,expired:0,blocked:0,unknown:0},accounts:{total:3,new_30_days:1,trial:1,subscription:1,expired:1,blocked:0},codes:{issued:2,available:1,disabled:1,monthly_issued:1,annual_issued:1},redemptions:{total:2,monthly:1,annual:1,custom:0},activities:[{activity:'grocery',total:2}],database:{version:'17.12',size_bytes:1024,active_connections:1,transactions_rolled_back:0,deadlocks:0,cache_hit_percent:99.5}}
describe('platform aggregate contract',()=>{
 it('accepts reconciled metrics',()=>expect(parsePlatformOverview(sample).stores.total).toBe(2))
 it('rejects incomplete or inconsistent aggregates',()=>{expect(()=>parsePlatformOverview({...sample,stores:{...sample.stores,total:9}})).toThrow();expect(()=>parsePlatformOverview({...sample,activities:[]})).toThrow();expect(()=>parsePlatformOverview({...sample,codes:{...sample.codes,issued:-1}})).toThrow()})
})
