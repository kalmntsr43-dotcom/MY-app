// Hosted wrapper; actual request handler is also exercised in disposable CI.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0'
import { handleOfflineOwnerLease } from './handler.ts'
Deno.serve(req=>handleOfflineOwnerLease(req,name=>Deno.env.get(name),(url,key,auth)=>
  createClient(url,key,{global:{headers:{Authorization:auth}},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})))
