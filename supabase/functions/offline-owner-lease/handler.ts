// Stage 5 candidate. Do not deploy/enable until isolated acceptance and key provisioning.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0'
const MAX_MS=8*60*60*1000
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store','Content-Type':'application/json'}
const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers})
const b64=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
export async function handleOfflineOwnerLease(req:Request, getEnv:(name:string)=>string|undefined, makeClient:(url:string,key:string,auth:string)=>SupabaseClient):Promise<Response>{
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers})
  if(req.method!=='POST')return reply(405,{error:'method_not_allowed'})
  try{
    const auth=req.headers.get('Authorization')??''
    if(!/^Bearer [^\s]+$/.test(auth))return reply(401,{error:'authentication_required'})
    const url=getEnv('SUPABASE_URL')
    const publicKeys=JSON.parse(getEnv('SUPABASE_PUBLISHABLE_KEYS')??'{}')
    const anon=publicKeys.default??getEnv('SUPABASE_ANON_KEY')
    const privateJwk=getEnv('OFFLINE_LEASE_PRIVATE_JWK')
    const aud=getEnv('OFFLINE_LEASE_AUDIENCE')
    if(!url||!anon||!privateJwk||!aud||new URL(aud).origin!==aud)return reply(503,{error:'offline_lease_not_configured'})
    const client=makeClient(url,anon,auth)
    const {data:userData,error:userError}=await client.auth.getUser(auth.slice(7))
    if(userError||!userData.user)return reply(401,{error:'authentication_required'})
    const body=await req.json()
    if(!body||typeof body.deviceId!=='string'||!uuid.test(body.deviceId))return reply(400,{error:'invalid_device'})
    const {data:accessData,error:accessError}=await client.rpc('get_my_account_access')
    const access=Array.isArray(accessData)?accessData[0]:accessData
    if(accessError||!access||access.status!=='active'||access.is_allowed!==true)return reply(403,{error:'account_access_required'})
    const now=Date.now()
    const deadline=access.access_mode==='subscription'?Date.parse(access.subscription_until):
      access.access_mode==='trial'&&Number.isSafeInteger(access.trial_days)&&access.trial_days>=0&&access.trial_days<=365?Date.parse(access.trial_started_at)+access.trial_days*86400000:NaN
    if(!Number.isSafeInteger(deadline)||deadline<=now)return reply(403,{error:'account_access_required'})
    const {data:memberships,error:membershipError}=await client.from('store_memberships').select('store_id').eq('user_id',userData.user.id).eq('status','active').eq('role','owner').limit(101)
    if(membershipError||!memberships?.length||memberships.length>100)return reply(403,{error:'owner_membership_required'})
    const storeIds=[...new Set(memberships.map(row=>row.store_id))].sort()
    if(!storeIds.every(id=>typeof id==='string'&&uuid.test(id)))return reply(403,{error:'owner_membership_required'})
    const key=await crypto.subtle.importKey('jwk',JSON.parse(privateJwk),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
    const payload=b64(new TextEncoder().encode(JSON.stringify({v:1,aud,userId:userData.user.id,deviceId:body.deviceId,storeIds,issuedAt:now,expiresAt:Math.min(deadline,now+MAX_MS)})))
    const signature=b64(new Uint8Array(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,new TextEncoder().encode(payload))))
    return reply(200,{token:payload+'.'+signature})
  }catch{return reply(503,{error:'offline_lease_unavailable'})}
}
