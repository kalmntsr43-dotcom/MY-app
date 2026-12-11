#!/usr/bin/env node
// Generate an offline-owner signing pair without printing or committing the
// private key. This script NEVER deploys or changes an external project.
import { generateKeyPairSync, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { mkdirSync, writeFileSync, realpathSync, statSync } from 'node:fs'
import { resolve, relative, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import assert from 'node:assert/strict'
const project='yazhaltlreodwbyeclus'
const aud='https://'+project+'.supabase.co'
const repo=realpathSync(fileURLToPath(new URL('../',import.meta.url)))
function pair(){
 const keys=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
 const privateJwk=keys.privateKey.export({format:'jwk'}), publicJwk=keys.publicKey.export({format:'jwk'})
 assert.equal(privateJwk.kty,'EC');assert.equal(publicJwk.crv,'P-256');assert.ok(!('d' in publicJwk))
 const bytes=Buffer.from('offline-owner-lease-key-check')
 const signature=sign('sha256',bytes,{key:createPrivateKey({key:privateJwk,format:'jwk'}),dsaEncoding:'ieee-p1363'})
 assert.equal(signature.length,64)
 assert.ok(verify('sha256',bytes,{key:createPublicKey({key:publicJwk,format:'jwk'}),dsaEncoding:'ieee-p1363'},signature))
 return {privateJwk,publicJwk}
}
if(process.argv[2]==='--self-test'){
 pair()
 console.log('Offline key generation self-test passed; no files or external writes.')
 process.exit(0)
}
if(process.argv.length!==3)throw new Error('Usage: node scripts/prepare-offline-owner-lease.mjs /absolute/private/new-directory')
const input=process.argv[2]
if(!isAbsolute(input))throw new Error('Use an absolute path outside the repository.')
const requested=resolve(input)
const parent=realpathSync(resolve(requested,'..'))
const dir=join(parent,requested.split(/[\\/]/).pop())
const fromRepo=relative(repo,dir)
if(!fromRepo||(!fromRepo.startsWith('..'+(process.platform==='win32'?'\\':'/'))&&fromRepo!=='..'&&!isAbsolute(fromRepo)))throw new Error('Do not generate keys in the repository.')
if(dir===homedir())throw new Error('Use a new private subdirectory.')
mkdirSync(dir,{mode:0o700}) // fails if existing, never silently rotate keys
const {privateJwk,publicJwk}=pair()
const privateFile=join(dir,'supabase-offline-lease.env')
const publicFile=join(dir,'frontend-offline-lease.env')
writeFileSync(privateFile,'OFFLINE_LEASE_PRIVATE_JWK='+JSON.stringify(privateJwk)+'\nOFFLINE_LEASE_AUDIENCE='+aud+'\n',{mode:0o600,flag:'wx'})
writeFileSync(publicFile,'VITE_OFFLINE_LEASE_PUBLIC_JWK='+JSON.stringify(publicJwk)+'\n',{mode:0o600,flag:'wx'})
if(process.platform!=='win32')assert.equal(statSync(privateFile).mode&0o077,0)
console.log('Key pair prepared in the requested private directory. No deployment performed.')
console.log('Private file is for Supabase secret manager only; never share or commit it.')
console.log('Public file is for the approved frontend build environment.')
