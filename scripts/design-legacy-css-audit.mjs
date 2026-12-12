// Compare actual production CSS in two builds of a disposable tracked-source copy.
// The checked-out repository, original source files and database are never changed.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, relative } from 'node:path'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'

const root=process.cwd()
const temp=mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(),'design-legacy-audit-'))
const source=join(temp,'source')
const archive=join(temp,'preserved-legacy')
const legacy=['src/DaftarAlMahallMobile.tsx','src/App.css']
const hash=data=>createHash('sha256').update(data).digest('hex')
const originalHashes=legacy.map(path=>hash(readFileSync(join(root,path))))
const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
function cssAssets(dir) {
  return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
    const path=join(dir,entry.name)
    return entry.isDirectory()?cssAssets(path):entry.name.endsWith('.css')?[path]:[]
  })
}
function build(label) {
  const out=join(temp,label)
  // Resolve the CLI from the original installed dependencies, but build the copy.
  execFileSync(process.execPath,[join(root,'node_modules/vite/bin/vite.js'),'build','--outDir',out,'--emptyOutDir'],{
    cwd:source,stdio:['ignore','pipe','pipe'],timeout:180000,maxBuffer:16*1024*1024,
    env:{...process.env,DESIGN_DISCOVERY_BUILD:'0'},
  })
  const assets=cssAssets(out).map(path=>{
    const bytes=readFileSync(path)
    return {path:relative(out,path),bytes:bytes.length,gzip:gzipSync(bytes).length,sha256:hash(bytes)}
  }).sort((a,b)=>a.sha256.localeCompare(b.sha256))
  assert.ok(assets.length>0,'Audit must inspect actual emitted CSS')
  return {assets,bytes:assets.reduce((sum,item)=>sum+item.bytes,0),gzip:assets.reduce((sum,item)=>sum+item.gzip,0)}
}
try {
  mkdirSync(source);mkdirSync(archive)
  const tar=execFileSync('git',['archive','--format=tar',head],{cwd:root,maxBuffer:128*1024*1024})
  execFileSync('tar',['-xf','-','-C',source],{input:tar})
  symlinkSync(resolve(root,'node_modules'),join(source,'node_modules'),'dir')
  const baseline=build('baseline')
  // Move ONLY the files in the disposable copy, outside Tailwind's source root.
  // The original tracked files are kept intact throughout.
  for (const path of legacy) renameSync(join(source,path),join(archive,path.split('/').at(-1)))
  const comparison=build('comparison')
  const identical=JSON.stringify(baseline.assets.map(x=>x.sha256))===JSON.stringify(comparison.assets.map(x=>x.sha256))
  assert.deepEqual(legacy.map(path=>hash(readFileSync(join(root,path)))),originalHashes)
  console.log('DESIGN_LEGACY_CSS '+JSON.stringify({head,legacy,baseline,comparison,identical,deltaBytes:baseline.bytes-comparison.bytes,deltaGzip:baseline.gzip-comparison.gzip,decision:'Retain all original tracked files; difference is evidence, not approval to remove source or styles.'}))
} catch(error) {
  // No raw build stdout or environment values in this diagnostic.
  console.error('Legacy CSS comparison failed: '+(error?.code??error?.status??error?.name??'unknown'))
  process.exitCode=1
} finally {
  rmSync(temp,{recursive:true,force:true})
}
