import { getSupabaseClient } from '../supabaseClient'
import { getStableDeviceId } from './deviceIdentity'
import { verifyOfflineLease, type OfflineLease } from './offlineLease'
const STORAGE_KEY='daftar-offline-owner-lease-v1'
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
export function clearOfflineLease():void { try{localStorage.removeItem(STORAGE_KEY)}catch{/* storage unavailable */} }
export async function readOfflineLease(userId:string):Promise<OfflineLease|null>{
  const config=configuration()
  if(!config||navigator.onLine)return null
  try {
    const saved=JSON.parse(localStorage.getItem(STORAGE_KEY)??'null') as {token:unknown;lastSeenAt:number}|null
    const now=Date.now()
    if(!saved||!Number.isSafeInteger(saved.lastSeenAt)||saved.lastSeenAt>now){clearOfflineLease();return null}
    const lease=await verifyOfflineLease(saved.token,config.key,{aud:config.aud,userId,deviceId:await getStableDeviceId(),now})
    localStorage.setItem(STORAGE_KEY,JSON.stringify({...saved,lastSeenAt:now}))
    return lease
  }catch{clearOfflineLease();return null}
}
export async function issueOfflineLease(userId:string,stillCurrent:()=>boolean):Promise<void>{
  const config=configuration()
  if(!config||!navigator.onLine||!stillCurrent())return
  try {
    const deviceId=await getStableDeviceId()
    const {data,error}=await getSupabaseClient().functions.invoke('offline-owner-lease',{body:{deviceId}})
    if(!stillCurrent())return
    if(error||!data){clearOfflineLease();return}
    const now=Date.now()
    await verifyOfflineLease(data.token,config.key,{aud:config.aud,userId,deviceId,now})
    if(stillCurrent())localStorage.setItem(STORAGE_KEY,JSON.stringify({token:data.token,lastSeenAt:now}))
  }catch{/* optional capability; online access still requires the original server gate */}
}
