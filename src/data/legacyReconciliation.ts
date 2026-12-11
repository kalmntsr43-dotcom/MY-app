import type { PortableOfflineBackup } from './portableOfflineBackup'
import type { StoreSnapshot } from './storeSnapshot'
type Row=Record<string,unknown>
const families=[
 ['products','product','المنتجات'],['productVariants','productVariant','خيارات المنتجات'],
 ['customers','customer','العملاء'],['suppliers','supplier','الموردون'],
 ['sales','sale','فواتير البيع'],['purchases','purchase','فواتير الشراء'],
 ['debts','debt','الديون'],['payments','payment','التسديدات'],['paymentAllocations','paymentAllocation','توزيعات التسديد'],
 ['cashAccounts','cashAccount','الصندوق'],['cashMovements','cashMovement','حركات الصندوق'],['expenses','expense','المصروفات'],
 ['saleReturns','saleReturn','مرتجعات البيع'],['purchaseReturns','purchaseReturn','مرتجعات الشراء'],
 ['damages','damage','التلف'],['suspendedCarts','suspendedCart','السلال المعلقة'],['stockMovements','stockMovement','حركات المخزون'],
 ['stockCounts','stockCount','الجرد'],['dayCloses','dayClose','إقفالات اليوم'],['employees','employee','الموظفون'],
 ['employeePayTerms','employeePayTerm','اتفاقات الأجر'],['employeeWorkEntries','employeeWorkEntry','سجلات العمل'],
 ['employeeLedgerEntries','employeeLedgerEntry','دفتر الموظفين'],
] as const
// Only comparable scalar fields are inspected here. Matching these fields
// is never proof that invoice lines, references, or the full ledger agree.
const comparableFields:Record<string,readonly string[]>={
 product:['name','quantity','unit','unitsPerCarton','stockValue','lastKnownCost','retailPrice','wholesalePrice','archived'],
 productVariant:['quantity','stockValue','unitCost','retailPrice','wholesalePrice','archived'],
 customer:['name','balance','creditLimit'],supplier:['name','balance'],
 sale:['dateKey','subtotal','discount','total','cashPaid','creditPaid','status'],
 purchase:['dateKey','total','cashPaid','creditPaid','status'],
 debt:['partyType','originalAmount','remainingAmount','dateKey','settled'],
 payment:['dateKey','partyType','amount'],
 cashAccount:['balance','openingBalance','openedDateKey'],
 cashMovement:['dateKey','amount','direction'],expense:['dateKey','amount','category'],
 stockMovement:['dateKey','quantityChange','costImpact','carryingValueImpact'],
 employeeLedgerEntry:['amountYer','payableDelta','advanceBalanceDelta','dateKey','movementType'],
 employeeWorkEntry:['workDate','quantity','status'],
}
export interface LegacyRecordFinding {
 family:string
 localId?:string
 cloudId?:string
 kind:'local_only'|'cloud_only'|'ambiguous'|'different_fields'|'unverified_fields'
 fields?:string[]
}
const FINDING_LIMIT=1000
export interface LegacyComparisonReport {
 storeId:string
 checksum:string
 archiveExportedAt:string
 cloudRevision:number
 cloudCreatedAt:string
 disposition:'hold'
 families:Array<{label:string;local:number;cloud:number;matched:number;localOnly:number;cloudOnly:number;ambiguous:number}>
 totals:Array<{label:string;local:string|null;cloud:string|null}>
 excluded:Array<{label:string;local:number;cloud:number|null}>
 findings:LegacyRecordFinding[]
 totalFindings:number
}
const row=(raw:unknown):Row=>{if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('سجل غير صالح للمقارنة');return raw as Row}
function field(r:Row,camel:string,snake:string=camel):unknown{return r[camel]??r[snake]}
function string(raw:unknown):string{if(typeof raw!=='string'||!raw.trim())throw new Error('معرّف غير صالح للمقارنة');return raw}
function sum(rows:Row[],camel:string,snake:string=camel):string|null{
 let total=0n
 for(const r of rows){const raw=field(r,camel,snake);if(typeof raw==='number'&&Number.isSafeInteger(raw))total+=BigInt(raw);else if(typeof raw==='string'&&/^-?\d+$/.test(raw)&&raw.length<=24)total+=BigInt(raw);else return null}
 return total.toString()
}
/** Non-authoritative diagnostic only. It never certifies equality or permits writes. */
export function buildLegacyComparison(archive:PortableOfflineBackup,snapshot:StoreSnapshot):LegacyComparisonReport{
 const storeId=string(snapshot.storeId)
 if(snapshot.rows.length!==snapshot.totalRows||!Number.isSafeInteger(snapshot.baseRevision)||snapshot.baseRevision<0)throw new Error('اللقطة السحابية غير مكتملة')
 const localStores=archive.tables.stores.map(row).filter(r=>r.id===storeId)
 if(localStores.length!==1)throw new Error('النسخة لا تحتوي على المحل السحابي المحدد نفسه؛ لا يمكن دمج محلين مختلفين')
 const cloud=new Map<string,Map<string,Row>>()
 const mappings=new Map<string,Set<string>>()
 for(const item of snapshot.rows){
  const r=row(item.row_data), type=string(item.entity_type), id=string(item.entity_id)
  if(r.id!==id||(type==='store'?id!==storeId:field(r,'storeId','store_id')!==storeId))throw new Error('اللقطة تحتوي على سجل لا يتبع المحل المحدد')
  const group=cloud.get(type)??new Map<string,Row>()
  if(group.has(id))throw new Error('معرّف سحابي مكرر في اللقطة')
  group.set(id,r);cloud.set(type,group)
  if(type==='syncEntityMapping'){
   const k=string(field(r,'entityType','entity_type'))+':'+string(field(r,'localEntityId','local_entity_id'))
   const values=mappings.get(k)??new Set<string>();values.add(string(field(r,'remoteEntityId','remote_entity_id')));mappings.set(k,values)
  }
 }
 if(cloud.get('store')?.size!==1)throw new Error('تعريف المحل السحابي مفقود')
 const locals=(table:string)=>archive.tables[table].map(row).filter(r=>r.storeId===storeId)
 const remote=(type:string)=>[...(cloud.get(type)?.values()??[])]
 const findings:LegacyRecordFinding[]=[]
 let totalFindings=0
 function note(finding:LegacyRecordFinding){
  totalFindings++
  if(findings.length<FINDING_LIMIT)findings.push(finding)
 }
 const summary=families.map(([table,type,label])=>{
  const a=locals(table),b=cloud.get(type)??new Map<string,Row>()
  const claimed=new Map<string,Row[]>();let localOnly=0,ambiguous=0
  for(const item of a){
   const id=string(item.id), candidates=new Set(mappings.get(type+':'+id)??[])
   if(b.has(id))candidates.add(id)
   if(candidates.size>1){ambiguous++;note({family:label,localId:id,kind:'ambiguous'});continue}
   const remoteId=[...candidates][0]
   if(!remoteId||!b.has(remoteId)){localOnly++;note({family:label,localId:id,kind:'local_only'});continue}
   const matches=claimed.get(remoteId)??[];matches.push(item);claimed.set(remoteId,matches)
  }
  let matched=0
  for(const [remoteId,items] of claimed){
   if(items.length!==1){
    ambiguous+=items.length
    for(const item of items)note({family:label,localId:string(item.id),cloudId:remoteId,kind:'ambiguous'})
    continue
   }
   matched++
   const item=items[0], server=b.get(remoteId)!
   const different:string[]=[],unverified:string[]=[]
   const fields=comparableFields[type]??[]
   for(const name of fields){
    const snake=name.replace(/[A-Z]/g,letter=>'_'+letter.toLowerCase())
    const local=field(item,name,snake), remoteValue=field(server,name,snake)
    if(local==null||remoteValue==null||
       !['string','number','boolean'].includes(typeof local)||
       !['string','number','boolean'].includes(typeof remoteValue)){
      unverified.push(name);continue
    }
    // Do not coerce unlike representations, e.g. zero and missing values.
    if(local!==remoteValue)different.push(name)
   }
   if(different.length)note({family:label,localId:string(item.id),cloudId:remoteId,kind:'different_fields',fields:different})
   if(unverified.length||!fields.length)note({family:label,localId:string(item.id),cloudId:remoteId,kind:'unverified_fields',fields:unverified})
  }
  for(const remoteId of b.keys())if(!claimed.has(remoteId))note({family:label,cloudId:remoteId,kind:'cloud_only'})
  return {label,local:a.length,cloud:b.size,matched,localOnly,cloudOnly:b.size-matched,ambiguous}
 })
 const sums=[['cashAccounts','cashAccount','balance','balance','رصيد الصندوق'],['customers','customer','balance','balance','أرصدة العملاء'],['suppliers','supplier','balance','balance','أرصدة الموردين'],['debts','debt','remainingAmount','remaining_amount','باقي الديون'],['sales','sale','total','total','إجمالي الفواتير المسجلة للبيع'],['purchases','purchase','total','total','إجمالي الفواتير المسجلة للشراء'],['products','product','stockValue','stock_value','قيمة المخزون الدفترية']] as const
 const totals=sums.map(([table,type,camel,snake,label])=>({label,local:sum(locals(table),camel),cloud:sum(remote(type),camel,snake)}))
 const excluded=[
 {label:'سجل العمليات المحلي',local:locals('operations').length,cloud:null},
 {label:'سجل التدقيق المحلي',local:locals('audits').length,cloud:null},
 ...([['sales','saleLine','بنود البيع'],['purchases','purchaseLine','بنود الشراء'],['saleReturns','saleReturnLine','بنود مرتجعات البيع'],['purchaseReturns','purchaseReturnLine','بنود مرتجعات الشراء']] as const).map(([table,type,label])=>({label,local:locals(table).reduce((n,r)=>n+(Array.isArray(r.lines)?r.lines.length:0),0),cloud:cloud.get(type)?.size??0})),
 ]
 return {storeId,checksum:archive.checksum,archiveExportedAt:archive.exportedAt,cloudRevision:snapshot.baseRevision,cloudCreatedAt:snapshot.createdAt,disposition:'hold',families:summary,totals,excluded,findings,totalFindings}
}
