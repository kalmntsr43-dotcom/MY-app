import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { checkedOAuthUrl, googleEnabled } from "./features/auth/googleAuth";

const REQUEST_TIMEOUT_MS = 15_000;
let supabaseClient: SupabaseClient | null = null;

const fetchWithTimeout: typeof fetch = async (input, init) => {
  const controller = new AbortController();
  const originalSignal = init?.signal;
  let timedOut = false;
  const abortFromRequest = () => controller.abort();

  if (originalSignal?.aborted) {
    controller.abort();
  } else {
    originalSignal?.addEventListener("abort", abortFromRequest, { once: true });
  }

  const timeoutId = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (error: unknown) {
    if (timedOut) {
      throw new Error(
        "انتهت مهلة الاتصال بـ Supabase. تحقق من الاتصال ثم أعد المحاولة."
      );
    }
    throw error;
  } finally {
    globalThis.clearTimeout(timeoutId);
    originalSignal?.removeEventListener("abort", abortFromRequest);
  }
};

function getSupabaseConfig() {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
  const supabaseKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? import.meta.env.VITE_SUPABASE_KEY)?.trim();

  if (!supabaseUrl) {
    throw new Error("إعداد VITE_SUPABASE_URL غير موجود.");
  }

  if (!supabaseKey) {
    throw new Error("إعداد VITE_SUPABASE_ANON_KEY غير موجود.");
  }

  try {
    const parsedUrl = new URL(supabaseUrl);
    const isLocalHttp =
      parsedUrl.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(parsedUrl.hostname);
    if (parsedUrl.protocol !== "https:" && !isLocalHttp) {
      throw new Error();
    }
  } catch {
    throw new Error("إعداد VITE_SUPABASE_URL ليس رابطاً صالحاً وآمناً.");
  }

  return { supabaseUrl, supabaseKey };
}

export function getSupabaseClient(): SupabaseClient {
  if (supabaseClient) return supabaseClient;
  const { supabaseUrl, supabaseKey } = getSupabaseConfig();
  supabaseClient = createClient(supabaseUrl, supabaseKey, {
    global: { fetch: fetchWithTimeout },
  });
  return supabaseClient;
}
/** Never let a queued request pick up a different user's access token after an await.
 * The captured JWT is held in memory only; RLS still verifies the current membership.
 */
export async function getActorBoundSupabaseClient(expectedUserId: string): Promise<SupabaseClient> {
  const { data, error } = await getSupabaseClient().auth.getSession();
  const session = data.session;
  if (error || !session || session.user.id !== expectedUserId || !session.access_token) {
    throw new Error("تغير حساب المزامنة؛ لم نرسل الطلب تحت حساب آخر.");
  }
  const token = session.access_token;
  const { supabaseUrl, supabaseKey } = getSupabaseConfig();
  return createClient(supabaseUrl, supabaseKey, {
    accessToken: async () => token,
    global: { fetch: fetchWithTimeout },
  });
}

/** Self-service Auth identity changes must use the same verified user's JWT.
 * Unlike the mutable singleton's auth.updateUser, this fixed-token request
 * cannot accidentally change a newly signed-in account after an await.
 * Supabase Auth's documented PUT /user endpoint, never a service-role key.
 */
async function verifiedSelfSession(expectedUserId:string) {
  if(!navigator.onLine)throw new Error("يتطلب تثبيت الحساب اتصالاً بالإنترنت.");
  const auth=getSupabaseClient().auth;
  const {data,error}=await auth.getSession();
  const session=data.session;
  if(error||!session||session.user.id!==expectedUserId||!session.access_token)throw new Error("تغير الحساب المفتوح.");
  const {data:verified,error:verifyError}=await auth.getUser(session.access_token);
  if(verifyError||verified.user?.id!==expectedUserId)throw new Error("تعذر تأكيد هوية الحساب.");
  const {data:current,error:currentError}=await auth.getSession();
  if(currentError||current.session?.user.id!==expectedUserId)throw new Error("تغير الحساب المفتوح.");
  return {user:verified.user,token:session.access_token};
}
export async function readVerifiedSelf(expectedUserId:string):Promise<User>{
  return (await verifiedSelfSession(expectedUserId)).user;
}
export async function updateVerifiedTrialIdentity(expectedUserId:string,change:{email:string}|{password:string}):Promise<void>{
  const {user,token}=await verifiedSelfSession(expectedUserId);
  if("email" in change){
    if(user.is_anonymous!==true||user.email_confirmed_at)throw new Error("هذا الحساب ليس تجربة مجهولة قابلة للربط.");
  }else if(!user.email||!user.email_confirmed_at||user.is_anonymous===true){
    throw new Error("أكد بريدك الإلكتروني أولاً قبل تعيين كلمة المرور.");
  }
  const {supabaseUrl,supabaseKey}=getSupabaseConfig();
  const url=new URL(supabaseUrl.replace(/\/$/,"")+"/auth/v1/user");
  if("email" in change)url.searchParams.set("redirect_to",window.location.origin);
  const response=await fetchWithTimeout(url.toString(),{
    method:"PUT",headers:{apikey:supabaseKey,Authorization:"Bearer "+token,"Content-Type":"application/json"},
    body:JSON.stringify(change),
  });
  if(!response.ok){
    if(response.status===422||response.status===409)throw new Error("تعذر الربط. تأكد من أن البريد غير مستخدم بحساب آخر، أو من استيفاء شروط كلمة المرور.");
    if(response.status===429)throw new Error("محاولات كثيرة. انتظر ثم أعد المحاولة.");
    throw new Error("لم يؤكد الخادم تغيير بيانات الحساب. حدّث الحالة وأعد المحاولة عند الحاجة.");
  }
  const result=await response.json() as {id?:unknown};
  if(result.id!==expectedUserId)throw new Error("لم يؤكد الخادم هوية الحساب بعد التغيير.");
  const {data,error}=await getSupabaseClient().auth.getSession();
  if(error||data.session?.user.id!==expectedUserId)throw new Error("تغير الحساب المفتوح. لم ننقل بياناته.");
}

/** Password recovery belongs to the account that received PASSWORD_RECOVERY.
 * Never send a password through the mutable singleton after an async identity check.
 */
export async function updateVerifiedRecoveryPassword(expectedUserId:string,password:string,stillCurrent:()=>boolean):Promise<void>{
  if(password.length<8||!stillCurrent())throw new Error("انتهت صلاحية نموذج الاستعادة.");
  const {token}=await verifiedSelfSession(expectedUserId);
  if(!stillCurrent())throw new Error("تغير حساب الاستعادة.");
  const {supabaseUrl,supabaseKey}=getSupabaseConfig();
  const url=supabaseUrl.replace(/\/$/,"")+"/auth/v1/user";
  const response=await fetchWithTimeout(url,{
    method:"PUT",headers:{apikey:supabaseKey,Authorization:"Bearer "+token,"Content-Type":"application/json"},
    body:JSON.stringify({password}),
  });
  if(!response.ok)throw new Error("لم يؤكد الخادم تغيير كلمة المرور.");
  const result=await response.json() as {id?:unknown};
  if(result.id!==expectedUserId||!stillCurrent())throw new Error("تغير حساب الاستعادة.");
  const {data,error}=await getSupabaseClient().auth.getSession();
  if(error||data.session?.user.id!==expectedUserId||!stillCurrent())throw new Error("تغير حساب الاستعادة.");
}

/** Google login is delegated to Supabase OAuth. No provider secrets in the bundle,
 * and no new identity is opened from an existing guest session. */
export async function startGoogleSignIn():Promise<void>{
 if(!navigator.onLine)throw new Error("يتطلب الدخول عبر Google اتصالاً بالإنترنت.");
 const auth=getSupabaseClient().auth;
 const {data:initial,error:initialError}=await auth.getSession();
 if(initialError||initial.session)throw new Error("يوجد حساب مفتوح. ثبّت حساب التجربة الحالي بدلاً من فتح حساب آخر.");
 const {supabaseUrl,supabaseKey}=getSupabaseConfig();
 const response=await fetchWithTimeout(supabaseUrl.replace(/\/$/,"")+"/auth/v1/settings",{headers:{apikey:supabaseKey}});
 if(!response.ok)throw new Error("تعذر التحقق من توفر الدخول عبر Google.");
 if(!googleEnabled(await response.json()))throw new Error("الدخول عبر Google لم يُفعّل على الخادم بعد. يمكنك المتابعة بالبريد أو التجربة المجانية.");
 const {data:current,error:sessionError}=await auth.getSession();
 if(sessionError||current.session)throw new Error("تغير الحساب المفتوح. لم نفتح حسابًا آخر.");
 const {data,error}=await auth.signInWithOAuth({provider:"google",options:{redirectTo:window.location.origin,skipBrowserRedirect:true,queryParams:{prompt:"select_account"}}});
 if(error||!data.url)throw new Error("تعذر بدء الدخول عبر Google. جرّب مجددًا أو استخدم البريد.");
 const {data:after,error:afterError}=await auth.getSession();
 if(afterError||after.session)throw new Error("تغير الحساب المفتوح. لم نفتح حسابًا آخر.");
 window.location.assign(checkedOAuthUrl(data.url,supabaseUrl));
}
