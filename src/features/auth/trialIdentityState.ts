/** A device-local continuation hint only, never an auth or entitlement grant.
 * No email, password, token or account data is stored here. */
const KEY='daftar-trial-upgrade-v1:'
export function hasPendingTrialUpgrade(userId:string):boolean{
 try{return localStorage.getItem(KEY+userId)==='pending'}catch{return false}
}
export function rememberTrialUpgrade(userId:string):void{
 localStorage.setItem(KEY+userId,'pending')
 if(!hasPendingTrialUpgrade(userId))throw new Error('تعذر حفظ نقطة متابعة الربط. لا تمسح بيانات الجهاز.')
}
export function finishTrialUpgrade(userId:string):void{
 try{localStorage.removeItem(KEY+userId)}catch{/* Non-authoritative UI hint only. */}
}
export function trialIdentityStep(user:{is_anonymous?:boolean;email?:string;email_confirmed_at?:string},pending:boolean):'email'|'password'|'none'{
 if(user.is_anonymous===true)return 'email'
 if(pending&&typeof user.email==='string'&&user.email.length>0&&Boolean(user.email_confirmed_at))return 'password'
 return 'none'
}
