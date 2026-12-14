import { getActorBoundSupabaseClient } from '../supabaseClient'
import { getStableDeviceId } from './deviceIdentity'
import { verifyOfflineLease, type OfflineLease } from './offlineLease'
const STORAGE_KEY='daftar-offline-owner-lease-v1'
let generation=0
function configuration(): {key:JsonWebKey;aud:string}|null {
  try {
    const raw=import.meta.env.VITE_OFFLINE_LEASE_PUBLIC_JWK
    const url=import.meta.env.VITE_SUPABASE_URL
    if(!raw||!url) return null
    const key=JSON.parse(raw) as JsonWebKey
    if(key.kty!=='EC'||key.crv!=='P-256'||'d' in key) return null
    return {key,aud:new URL(url).origin}
  }catch{return null}
}
export function clearOfflineLease():void {
  generation+=1
  try{localStorage.removeItem(STORAGE_KEY)}catch{/* storage unavailable */}
}
export async function readOfflineLease(userId:string):Promise<OfflineLease|null>{
  const config=configuration()
  if(!config||navigator.onLine)return null
  const epoch=generation
  let raw:string|null
  try{raw=localStorage.getItem(STORAGE_KEY)}catch{return null}
  // A delayed signature verification must not resurrect an invalidated lease
  // or remove a different lease installed while this read was pending.
  const current=()=>epoch===generation&&!navigator.onLine&&localStorage.getItem(STORAGE_KEY)===raw
  try {
    const saved=JSON.parse(raw??'null') as {token:unknown;lastSeenAt:number}|null
    const now=Date.now()
    if(!saved||!Number.isSafeInteger(saved.lastSeenAt)||saved.lastSeenAt>now){
      if(current())clearOfflineLease()
      return null
    }
    const lease=await verifyOfflineLease(saved.token,config.key,{aud:config.aud,userId,deviceId:await getStableDeviceId(),now})
    const finishedAt=Date.now()
    if(!current())return null
    if(finishedAt<now||finishedAt>=lease.expiresAt){clearOfflineLease();return null}
    localStorage.setItem(STORAGE_KEY,JSON.stringify({...saved,lastSeenAt:finishedAt}))
    return lease
  }catch{
    try{if(current())clearOfflineLease()}catch{/* storage unavailable */}
    return null
  }
}
export async function issueOfflineLease(userId:string,stillCurrent:()=>boolean):Promise<void>{
  const config=configuration()
  if(!config||!navigator.onLine||!stillCurrent())return
  const epoch=++generation
  const current=()=>epoch===generation&&navigator.onLine&&stillCurrent()
  try {
    const deviceId=await getStableDeviceId()
    if(!current())return
    const client=await getActorBoundSupabaseClient(userId)
    if(!current())return
    const {data,error}=await client.functions.invoke('offline-owner-lease',{body:{deviceId}})
    if(!current())return
    if(error||!data){clearOfflineLease();return}
    const now=Date.now()
    const lease=await verifyOfflineLease(data.token,config.key,{aud:config.aud,userId,deviceId,now})
    const finishedAt=Date.now()
    if(current()&&finishedAt>=now&&finishedAt<lease.expiresAt)localStorage.setItem(STORAGE_KEY,JSON.stringify({token:data.token,lastSeenAt:finishedAt}))
  }catch{/* optional capability; online access still requires the original server gate */}
}
