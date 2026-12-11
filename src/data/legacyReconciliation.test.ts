import {describe,it,expect} from 'vitest'
import {buildLegacyComparison} from './legacyReconciliation'
import {BACKUP_TABLE_MANIFEST} from './backupManifest'
import type {PortableOfflineBackup} from './portableOfflineBackup'
import type {StoreSnapshot} from './storeSnapshot'
const id='store-1'
const archive:PortableOfflineBackup={app:'daftar-al-mahall',mode:'portable_offline_transfer',formatVersion:1,manifestVersion:1,exportedAt:'2026-12-01T00:00:00Z',checksum:'checksum',tables:Object.fromEntries(BACKUP_TABLE_MANIFEST.filter(t=>t.portable==='include').map(t=>[t.name,[]]))}
archive.tables.stores=[{id,storeId:id}]
archive.tables.products=[{id:'local-p',storeId:id,stockValue:100},{id:'local-only',storeId:id,stockValue:200}]
const snapshot:StoreSnapshot={snapshotId:'snapshot',storeId:id,totalRows:4,baseRevision:7,createdAt:'2026-12-11T00:00:00Z',expiresAt:'2026-12-12T00:00:00Z',rows:[
 {ordinal:1,entity_type:'store',entity_id:id,row_data:{id}},
 {ordinal:2,entity_type:'product',entity_id:'remote-p',row_data:{id:'remote-p',store_id:id,stock_value:120}},
 {ordinal:3,entity_type:'product',entity_id:'remote-only',row_data:{id:'remote-only',store_id:id,stock_value:300}},
 {ordinal:4,entity_type:'syncEntityMapping',entity_id:'map',row_data:{id:'map',store_id:id,entity_type:'product',local_entity_id:'local-p',remote_entity_id:'remote-p'}},
]}
describe('read-only legacy reconciliation diagnostic',()=>{
 it('reports mapped identities, missing rows and differing carrying values without authorizing import',()=>{
  const before=JSON.stringify([archive,snapshot]);const report=buildLegacyComparison(archive,snapshot)
  expect(report.disposition).toBe('hold')
  expect(report.families[0]).toMatchObject({local:2,cloud:2,matched:1,localOnly:1,cloudOnly:1,ambiguous:0})
  expect(report.totals.find(r=>r.label==='قيمة المخزون الدفترية')).toMatchObject({local:'300',cloud:'420'})
  expect(report.findings).toContainEqual({family:'المنتجات',localId:'local-p',cloudId:'remote-p',kind:'different_fields',fields:['stockValue']})
  expect(report.findings).toContainEqual({family:'المنتجات',localId:'local-only',kind:'local_only'})
  expect(report.findings).toContainEqual({family:'المنتجات',cloudId:'remote-only',kind:'cloud_only'})
  expect(report.findings.some(f=>f.kind==='unverified_fields'&&f.localId==='local-p')).toBe(true)
  expect(JSON.stringify([archive,snapshot])).toBe(before)
 })
 it('detects per-record differences even when both aggregate balances agree',()=>{
  const copy={...archive,tables:{...archive.tables,products:[{id:'local-p',storeId:id,stockValue:100},{id:'remote-only',storeId:id,stockValue:320}]}}
  const report=buildLegacyComparison(copy,snapshot)
  expect(report.totals.find(r=>r.label==='قيمة المخزون الدفترية')).toMatchObject({local:'420',cloud:'420'})
  expect(report.findings.filter(f=>f.kind==='different_fields')).toHaveLength(2)
  expect(report.disposition).toBe('hold')
 })
 it('rejects another store or foreign row',()=>{
  expect(()=>buildLegacyComparison(archive,{...snapshot,storeId:'other'})).toThrow()
  expect(()=>buildLegacyComparison(archive,{...snapshot,rows:snapshot.rows.map(r=>r.entity_id==='remote-p'?{...r,row_data:{...r.row_data,store_id:'other'}}:r)})).toThrow()
 })
 it('holds ambiguous aliases instead of treating them as matches',()=>{
  const duplicate={...archive,tables:{...archive.tables,products:[...archive.tables.products,{id:'remote-p',storeId:id,stockValue:120}]}}
  expect(buildLegacyComparison(duplicate,snapshot).families[0]).toMatchObject({matched:0,ambiguous:2})
 })
})
