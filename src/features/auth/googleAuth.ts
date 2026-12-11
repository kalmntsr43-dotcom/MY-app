/** Public Auth settings contain provider capability flags, not provider secrets. */
export function googleEnabled(settings:unknown):boolean{
 if(!settings||typeof settings!=='object')return false
 const external=(settings as {external?:unknown}).external
 return Boolean(external&&typeof external==='object'&&(external as {google?:unknown}).google===true)
}
export function checkedOAuthUrl(value:string,projectUrl:string):string{
 const candidate=new URL(value)
 const project=new URL(projectUrl)
 if(candidate.origin!==project.origin||candidate.pathname!==project.pathname.replace(/\/$/,'')+'/auth/v1/authorize'||candidate.searchParams.get('provider')!=='google'||candidate.username||candidate.password||candidate.hash)throw new Error('لم يتم تأكيد رابط الدخول الآمن عبر Google.')
 return candidate.href
}
export function oauthCallbackFailed(search:string,hash:string):boolean{
 return [new URLSearchParams(search),new URLSearchParams(hash.replace(/^#/,''))].some(p=>p.has('error')||p.has('error_code'))
}
