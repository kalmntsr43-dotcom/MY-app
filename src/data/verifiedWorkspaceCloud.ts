import {db} from './db'
import {getActorBoundSupabaseClient,getSupabaseClient} from '../supabaseClient'
import {assertRunningWorkspaceAccess,getLocalActorScope,WorkspaceAccessChangedError} from './workspaceStores'
import type {Role} from '../domain/types'

/** Direct online business calls must use the same scoped actor as the local
 * workspace, not whichever Supabase session happens to be current after an await. */
export async function openVerifiedWorkspaceCloud(storeId:string,allowedRoles:readonly Role[]){
  const store=await db.stores.get(storeId)
  const scope=store&&getLocalActorScope(store)
  if(!navigator.onLine||!store||store.syncStatus!=='linked'||!scope||!allowedRoles.includes(scope.role))throw new WorkspaceAccessChangedError()
  const live=getSupabaseClient()
  const client=await getActorBoundSupabaseClient(scope.userId)
  async function verify(){
    const {data:session,error}=await live.auth.getSession()
    if(error||!navigator.onLine||session.session?.user.id!==scope!.userId)throw new WorkspaceAccessChangedError()
    const {data:role,error:roleError}=await client.rpc('current_store_role',{p_store_id:storeId})
    const {data:after,error:afterError}=await live.auth.getSession()
    if(roleError||afterError)throw new WorkspaceAccessChangedError()
    assertRunningWorkspaceAccess(store!,scope!.userId,after.session?.user.id,role,role!==null)
  }
  await verify()
  return {client,verify}
}
