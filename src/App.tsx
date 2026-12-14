import { lazy, Suspense, useEffect, useSyncExternalStore, useRef, useState } from "react";
import { AuthScreen } from "./features/auth/AuthScreen";
import { StoreMark } from "./components/StoreMark";
import { TrialIdentityPanel } from "./features/auth/TrialIdentityPanel";
import { useLocation } from "react-router-dom";
import { getSupabaseClient, updateVerifiedRecoveryPassword } from "./supabaseClient";
import {
  getAppAccess,
  redeemActivationCode,
  activationFailureMessage,
  type AccessState,
} from "./accessGuard";

import type { OfflineLease } from "./data/offlineLease";
import { createWarmOfflineGrant, validWarmOfflineGrant, type WarmOfflineGrant } from "./data/warmOfflineAccess";
import { clearOfflineLease, issueOfflineLease, readOfflineLease } from "./data/offlineLeaseRuntime";
import { isLegacyOwnerDatabase, verifyOnlineWorkspaceDatabase } from "./data/workspaceDatabaseScope";

const ShopWorkspace = lazy(() => import("./ShopWorkspace"));
const AdminRoute = lazy(() => import("./features/admin/AdminRoute"));
const DeviceRecoveryScreen = lazy(() => import("./features/settings/DeviceRecoveryScreen"));
const LegacyArchiveReviewScreen = lazy(() => import("./features/settings/LegacyArchiveReviewScreen"));

function getErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : "";
  const value = raw.toLowerCase();
  const offline = typeof navigator !== "undefined" && !navigator.onLine;
  const networkFailure = offline || value.includes("network") || value.includes("fetch") ||
    value.includes("timeout") || value.includes("connection") || value.includes("load failed");

  if (networkFailure) {
    return "تعذر الاتصال للتحقق من صلاحية الحساب أو تنفيذ العملية. لا يمكن فتح مساحة المحل قبل التحقق من حالة الاشتراك. احتفظ ببيانات هذا الجهاز كما هي، وأعد الاتصال بالإنترنت ثم اختر إعادة المحاولة. لا تمسح بيانات المتصفح أو التخزين.";
  }

  return "تعذر إكمال التحقق من الحساب حالياً. أعد المحاولة، وإذا استمرت المشكلة فتواصل مع دعم التطبيق. لم نطلب منك حذف بيانات المحل.";
}

function LoadingScreen() {
  return (
    <div dir="rtl" className="flex min-h-screen items-center justify-center bg-ds-canvas p-6 text-center">
      <div className="w-full max-w-sm rounded-3xl bg-[#092d2b] p-8 text-white shadow-[0_18px_48px_rgba(15,34,56,0.08)]" role="status">
        <div className="mx-auto mb-4 grid h-24 w-24 place-items-center overflow-hidden rounded-3xl [&>img]:h-full [&>img]:w-full"><StoreMark /></div>
        <p className="text-xl font-bold">دفتر المحل الذكي</p>
        <p className="mt-2 text-sm text-[#64dcc1]">نبض تجارتك، كل يوم</p>
        <p className="mt-5 text-sm text-[#e4fff6]">جاري تجهيز حسابك...</p>
      </div>
    </div>
  );
}


// The existing offline watchdog enforces expiry, rollback and reconnect.
function subscribeToConnection(notify: () => void) {
  window.addEventListener('online', notify)
  window.addEventListener('offline', notify)
  document.addEventListener('visibilitychange', notify)
  return () => {
    window.removeEventListener('online', notify)
    window.removeEventListener('offline', notify)
    document.removeEventListener('visibilitychange', notify)
  }
}

function offlineWindowValid(offlineLease: OfflineLease | null) {
  return !!offlineLease && Date.now() >= offlineLease.issuedAt && Date.now() < offlineLease.expiresAt
}

export default function App() {
  const location = useLocation();
  const [authLoading, setAuthLoading] = useState(true);
  const [recovering, setRecovering] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoverySaved, setRecoverySaved] = useState(false);
  const recoveryActor = useRef<string | null>(null);
  const recoveryGeneration = useRef(0);
  const recoveryLock = useRef(false);
  const [recoveryError, setRecoveryError] = useState("");
  const [authenticated, setAuthenticated] = useState(false);
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  const [anonymousUser,setAnonymousUser]=useState(false);
  const currentUserId = useRef<string | null>(null);
  const accessGeneration=useRef(0);
  const warmGrant=useRef<WarmOfflineGrant|null>(null);
  const activationLock=useRef(false);
  const [authError, setAuthError] = useState("");
  const [loading, setLoading] = useState(false);
  const [access, setAccess] = useState<AccessState | null>(null);
  const [offlineLease, setOfflineLease] = useState<OfflineLease | null>(null);
  const [accessEpoch, setAccessEpoch] = useState(0);
  const [verifiedUserId, setVerifiedUserId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activationCode, setActivationCode] = useState("");
  const [activationBusy, setActivationBusy] = useState(false);
  const [showActivation, setShowActivation] = useState(false);
  const [activationError, setActivationError] = useState("");
  const offlineWindowOpen = useSyncExternalStore(subscribeToConnection, () => offlineWindowValid(offlineLease))

  function startAccessCheck(required: boolean) {
    setAccess(null);
    setVerifiedUserId(null);
    setOfflineLease(null);
    setErrorMessage(null);
    setLoading(required);
  }

  useEffect(() => {
    let active = true;
    let authEventSeen = false;
    let subscription: { unsubscribe: () => void } | undefined;

    // A discarded StrictMode mount must never start a second session read.
    queueMicrotask(() => {
      if (!active) return;
      try {
        const client = getSupabaseClient();
        const authState = client.auth.onAuthStateChange((event, session) => {
          if (active) {
            authEventSeen = true;
            const nextUserId = session?.user.id ?? null;
            const actorChanged = currentUserId.current !== nextUserId;
            if (actorChanged || event === "SIGNED_OUT" || event === "PASSWORD_RECOVERY") {
              startAccessCheck(Boolean(nextUserId) && event !== "PASSWORD_RECOVERY" && event !== "SIGNED_OUT");
              warmGrant.current=null;
              recoveryGeneration.current += 1;
              recoveryLock.current = false;
              recoveryActor.current = event === "PASSWORD_RECOVERY" ? nextUserId : null;
              setRecovering(recoveryActor.current !== null);
              setNewPassword("");
              setConfirmPassword("");
              setRecoveryError("");
              setRecoveryBusy(false);
              setRecoverySaved(false);
            }
            if (event === "PASSWORD_RECOVERY") {
              accessGeneration.current += 1;
              activationLock.current = false;
              setActivationBusy(false);
              setAccess(null);
              setVerifiedUserId(null);
              clearOfflineLease();
              setOfflineLease(null);
            }
            if (event === "SIGNED_OUT") {
              clearOfflineLease();
              setOfflineLease(null);
              setVerifiedUserId(null);
              setRecovering(false);
              setNewPassword("");
              setConfirmPassword("");
              setRecoveryError("");
              setActivationCode("");
              setActivationError("");
              setShowActivation(false);
              setAccess(null);
            }
            if (actorChanged) {
              accessGeneration.current+=1;
              activationLock.current=false;
              setActivationCode("");
              setActivationError("");
              setShowActivation(false);
              if (currentUserId.current !== null) clearOfflineLease();
              setOfflineLease(null);
              setActivationBusy(false);
            }
            currentUserId.current = session?.user.id ?? null;
            setSessionUserId(currentUserId.current);
            setAnonymousUser(session?.user.is_anonymous===true);
            setAuthenticated(Boolean(session));
            setAuthLoading(false);
            setAuthError("");
          }
        });
        subscription = authState.data.subscription;

        void client.auth.getSession().then(({ data, error }) => {
          // A late startup read may not replace a newer auth callback.
          if (!active || authEventSeen) return;
          if (error) throw error;
          startAccessCheck(Boolean(data.session));
          currentUserId.current = data.session?.user.id ?? null;
          setSessionUserId(currentUserId.current);
          setAnonymousUser(data.session?.user.is_anonymous===true);
          setAuthenticated(Boolean(data.session));
          setAuthLoading(false);
        }).catch((error: unknown) => {
          if (!active || authEventSeen) return;
          setAuthError(getErrorMessage(error));
          setAuthLoading(false);
        });
      } catch (error) {
        setAuthError(getErrorMessage(error));
        setAuthLoading(false);
      }
    });

    return () => {
      active = false;
      subscription?.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!authenticated || recovering || !sessionUserId) return;
    const userId = sessionUserId;
    const generation=++accessGeneration.current;
    warmGrant.current=null;
    let active = true;
    const stillCurrent = () => active && currentUserId.current === userId && accessGeneration.current===generation;

    async function verify() {
      try {
        if (!navigator.onLine) {
          const lease = await readOfflineLease(userId);
          if (!stillCurrent()) return;
          if (!lease || navigator.onLine || !isLegacyOwnerDatabase()) throw new Error("offline_lease_unavailable");
          setOfflineLease(lease);
          setVerifiedUserId(userId);
          return;
        }
        // Online decisions are authoritative. Do not use an old lease as a
        // fallback for a denial or an error returned while online.
        const state = await getAppAccess(userId);
        if (!stillCurrent()) return;
        if (!navigator.onLine) throw new Error("offline_access_recheck_required");
        if(state.isAllowed){
          const scope=await verifyOnlineWorkspaceDatabase(userId,stillCurrent);
          if(!stillCurrent()||!scope.ready)return;
          if(!navigator.onLine)throw new Error("offline_access_recheck_required");
          if(scope.legacyOwner){
            warmGrant.current=createWarmOfflineGrant(userId,state,Date.now(),performance.now());
            void issueOfflineLease(userId,stillCurrent);
          }else clearOfflineLease();
        }else clearOfflineLease();
        setAccess(state);
        setVerifiedUserId(userId);
      } catch (error: unknown) {
        if (stillCurrent()) {
          if (navigator.onLine) clearOfflineLease();
          setErrorMessage(getErrorMessage(error));
        }
      } finally {
        if (stillCurrent()) setLoading(false);
      }
    }
    void verify();
    return () => { active = false; };
  }, [authenticated, recovering, sessionUserId, accessEpoch]);

  useEffect(() => {
    if (!offlineLease) return;
    const openedAt = Date.now();
    const monotonicDeadline = performance.now() + Math.max(0, offlineLease.expiresAt - openedAt);
    const reconnect = () => {
      // The offline workspace is removed before ordinary cloud sync can run.
      startAccessCheck(true);
      setAccessEpoch(value => value + 1);
    };
    const check = () => {
      if (navigator.onLine) { reconnect(); return; }
      if (Date.now() < openedAt || Date.now() >= offlineLease.expiresAt ||
          performance.now() >= monotonicDeadline) {
        clearOfflineLease();
        setOfflineLease(null);
        setErrorMessage("انتهت صلاحية العمل دون اتصال. بياناتك محفوظة؛ أعد الاتصال للتحقق من الحساب.");
      }
    };
    window.addEventListener("online", reconnect);
    document.addEventListener("visibilitychange", check);
    const timer = window.setInterval(check, 1000);
    check();
    return () => {
      window.removeEventListener("online", reconnect);
      document.removeEventListener("visibilitychange", check);
      window.clearInterval(timer);
    };
  }, [offlineLease]);

  // Revalidate an already-open online account without remounting healthy
  // workspaces every 30 seconds. Signed offline behavior remains Stage 5.
  const onlineAllowed=access?.isAllowed===true;
  // An existing owner workspace may keep its in-memory draft during a network
  // interruption, but not indefinitely and not in a staff-scoped database.
  useEffect(()=>{
    if(!authenticated||recovering||!sessionUserId||!onlineAllowed)return;
    let locked=false;
    const check=()=>{
      if(locked||navigator.onLine)return;
      if(isLegacyOwnerDatabase()&&validWarmOfflineGrant(warmGrant.current,sessionUserId,Date.now(),performance.now()))return;
      locked=true;
      accessGeneration.current+=1;
      activationLock.current=false;
      setActivationBusy(false);
      warmGrant.current=null;
      clearOfflineLease();
      setAccess(null);
      setOfflineLease(null);
      setLoading(false);
      setErrorMessage("انتهت أو تعذرت صلاحية الجلسة المحلية. بياناتك المحفوظة باقية؛ اتصل بالإنترنت للتحقق من الحساب.");
    };
    window.addEventListener("offline",check);
    window.addEventListener("focus",check);
    document.addEventListener("visibilitychange",check);
    const timer=window.setInterval(check,1000);
    check();
    return()=>{
      window.removeEventListener("offline",check);
      window.removeEventListener("focus",check);
      document.removeEventListener("visibilitychange",check);
      window.clearInterval(timer);
    };
  },[authenticated,recovering,sessionUserId,onlineAllowed]);

  useEffect(()=>{
    if(!authenticated||recovering||!sessionUserId||!onlineAllowed||loading||activationBusy||offlineLease)return;
    const userId=sessionUserId;
    let active=true;
    let checking=false;
    async function recheck(){
      if(checking||!navigator.onLine||activationLock.current)return;
      const generation=accessGeneration.current;
      const current=()=>active&&currentUserId.current===userId&&accessGeneration.current===generation&&!activationLock.current;
      checking=true;
      try{
        const state=await getAppAccess(userId);
        if(!current()||!navigator.onLine)return;
        warmGrant.current=isLegacyOwnerDatabase()?createWarmOfflineGrant(userId,state,Date.now(),performance.now()):null;
        if(!state.isAllowed)clearOfflineLease();
        setAccess(state);
      }catch(error){
        if(current()&&navigator.onLine){
          warmGrant.current=null;
          clearOfflineLease();
          setAccess(null);
          setErrorMessage(getErrorMessage(error));
        }
      }finally{checking=false;}
    }
    const visible=()=>{if(document.visibilityState==='visible')void recheck();};
    const timer=window.setInterval(()=>void recheck(),30000);
    window.addEventListener('online',recheck);
    document.addEventListener('visibilitychange',visible);
    return()=>{active=false;window.clearInterval(timer);window.removeEventListener('online',recheck);document.removeEventListener('visibilitychange',visible);};
  },[authenticated,recovering,sessionUserId,onlineAllowed,loading,activationBusy,offlineLease]);

  async function signOut() {
    const expectedUserId = currentUserId.current;
    warmGrant.current=null;
    clearOfflineLease();
    setOfflineLease(null);
    try {
      const { error } = await getSupabaseClient().auth.signOut();
      if (error) throw error;
    } catch {
      // A late failure must not overwrite the state of a signed-out/new actor.
      if (!expectedUserId || currentUserId.current !== expectedUserId) return;
      const message = "تعذر تأكيد تسجيل الخروج. تحقق من الاتصال ثم أعد المحاولة. لم نحذف بيانات المحل.";
      if (recovering) setRecoveryError(message);
      else setAuthError(message);
    }
  }

  function refreshAccessStatus() {
    if (!currentUserId.current || activationLock.current) return;
    startAccessCheck(true);
    setAccessEpoch(value => value + 1);
  }

  function lockOfflineWorkspace() {
    clearOfflineLease();
    setOfflineLease(null);
    setErrorMessage("تم قفل العمل المحلي. أعد الاتصال بالإنترنت للتحقق من الحساب وفتحه.");
  }

  function activateSubscription() {
    const userId = currentUserId.current;
    if (!userId || activationBusy || activationLock.current || !activationCode.trim()) return;
    activationLock.current=true;
    const generation=++accessGeneration.current;
    const stillCurrent=()=>currentUserId.current===userId&&accessGeneration.current===generation;
    setActivationBusy(true);
    setActivationError("");
    redeemActivationCode(activationCode, userId)
      .then(async (state) => {
        if (!stillCurrent()) return;
        if(state.isAllowed){
          const scope=await verifyOnlineWorkspaceDatabase(userId,stillCurrent);
          if(!stillCurrent()||!scope.ready)return;
          if(!navigator.onLine)throw new Error("offline_access_recheck_required");
          if(scope.legacyOwner){
            warmGrant.current=createWarmOfflineGrant(userId,state,Date.now(),performance.now());
            void issueOfflineLease(userId,stillCurrent);
          }else {warmGrant.current=null;clearOfflineLease();}
        }else {warmGrant.current=null;clearOfflineLease();}
        setVerifiedUserId(userId);
        setAccess(state);
        setActivationCode("");
      })
      .catch((error: unknown) => { if (stillCurrent()) setActivationError(activationFailureMessage(error) ?? getErrorMessage(error)); })
      .finally(() => { if (stillCurrent()) {activationLock.current=false;setActivationBusy(false);} });
  }

  async function completeRecovery() {
    const actor = recoveryActor.current;
    const generation = recoveryGeneration.current;
    const stillCurrent = () => actor !== null && recoveryActor.current === actor &&
      currentUserId.current === actor && recoveryGeneration.current === generation;
    if (recoveryBusy || recoveryLock.current || recoverySaved || !actor || !stillCurrent()) return;
    if (newPassword.length < 8 || newPassword !== confirmPassword) {
      setRecoveryError("استخدم 8 أحرف على الأقل وتأكد من تطابق كلمتي المرور.");
      return;
    }
    recoveryLock.current = true;
    setRecoveryBusy(true);
    setRecoveryError("");
    try {
      await updateVerifiedRecoveryPassword(actor, newPassword, stillCurrent);
      if (!stillCurrent()) return;
      setNewPassword("");
      setConfirmPassword("");
      // Keep the recovery gate closed until the user explicitly signs out.
      // A delayed completion must never sign out a newly opened account.
      setRecoverySaved(true);
    } catch {
      if (stillCurrent()) setRecoveryError("تعذر تأكيد استعادة كلمة المرور. أعد المحاولة أو سجّل الخروج.");
    } finally {
      if (stillCurrent()) {
        recoveryLock.current = false;
        setRecoveryBusy(false);
      }
    }
  }

  if (authLoading) return <LoadingScreen />;
  if (recovering && authenticated) return (
    <main dir="rtl" className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <form onSubmit={event => { event.preventDefault(); void completeRecovery(); }} className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-6 shadow">
        <h1 className="text-xl font-bold">تعيين كلمة مرور جديدة</h1>
        <p className="text-sm text-slate-600">بعد حفظ كلمة المرور، سجّل الدخول مجدداً باستخدام كلمة المرور الجديدة.</p>
        {recoverySaved ? <p role="status" className="text-sm">تم حفظ كلمة المرور. سجّل الخروج ثم ادخل بكلمة المرور الجديدة.</p> : <>
          <label className="block">كلمة المرور الجديدة<input type="password" autoComplete="new-password" required minLength={8} disabled={recoveryBusy} value={newPassword} onChange={event => setNewPassword(event.target.value)} className="mt-1 w-full rounded-xl border p-3" /></label>
          <label className="block">تأكيد كلمة المرور<input type="password" autoComplete="new-password" required minLength={8} disabled={recoveryBusy} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} className="mt-1 w-full rounded-xl border p-3" /></label>
          <button type="submit" disabled={recoveryBusy} className="ui-button ui-button-primary w-full">{recoveryBusy ? "جارٍ الحفظ..." : "حفظ كلمة المرور"}</button>
        </>}
        {recoveryError && <p role="alert" className="text-sm text-red-700">{recoveryError}</p>}
        <button type="button" disabled={recoveryBusy} onClick={signOut} className="ui-button ui-button-secondary w-full">{recoverySaved ? "تسجيل الخروج وإعادة الدخول" : "إلغاء وتسجيل الخروج"}</button>
      </form>
    </main>
  );

  if (authError) {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-ds-canvas p-6 text-center">
        <div className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_18px_48px_rgba(15,34,56,0.08)]">
          <h2 className="text-lg font-bold text-red-700">تعذر التحقق من الحساب</h2>
          <p className="text-sm text-gray-700">{authError}</p>
          <button type="button" onClick={() => window.location.reload()} className="min-h-12 w-full rounded-xl bg-ds-brand-deep px-4 py-3 text-sm font-bold text-white transition hover:bg-ds-brand-mid">
            إعادة المحاولة
          </button>
          {authenticated && <button type="button" onClick={() => void signOut()} className="ui-button ui-button-secondary w-full">إعادة محاولة تسجيل الخروج</button>}
        </div>
      </div>
    );
  }

  if (!authenticated) return <AuthScreen />;
  if (loading) return <LoadingScreen />;
  if ((access !== null || offlineLease !== null) && verifiedUserId !== sessionUserId) return <LoadingScreen />;
  if (offlineLease && offlineLease.userId === sessionUserId && !navigator.onLine && offlineWindowOpen) {
    return (
      <>
        <div dir="rtl" role="status" className="border-b border-notice-300 bg-notice-50 px-4 py-3 text-center text-sm font-bold text-notice-950">
          عمل محلي بتصريح مؤقت حتى {new Date(offlineLease.expiresAt).toLocaleString("ar-YE")}. لا تتوفر إدارة الحساب أو العمليات السحابية حتى عودة الاتصال.
        </div>
        <Suspense fallback={<LoadingScreen />}><ShopWorkspace key={"offline:" + sessionUserId} offlineAccess={offlineLease} onOfflineLock={lockOfflineWorkspace} /></Suspense>
      </>
    );
  }
  if (offlineLease) return <LoadingScreen />;

  if (errorMessage !== null) {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-ds-canvas p-6 text-center">
        <div className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_18px_48px_rgba(15,34,56,0.08)]">
          <h2 className="text-lg font-bold text-red-700">تعذر التحقق من صلاحية الحساب</h2>
          <p className="text-sm text-gray-700">{errorMessage}</p>
          <button type="button" onClick={refreshAccessStatus} className="min-h-12 w-full rounded-xl bg-ds-brand-deep px-4 py-3 text-sm font-bold text-white transition hover:bg-ds-brand-mid">
            إعادة المحاولة
          </button>
        </div>
      </div>
    );
  }

  if (access === null) {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-ds-canvas p-6 text-center">
        <div className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_18px_48px_rgba(15,34,56,0.08)]">
          <h2 className="text-lg font-bold text-red-700">تعذر قراءة اشتراك الحساب</h2>
          <p className="text-sm text-gray-700">لم تصل حالة التجربة أو الاشتراك من قاعدة البيانات. لا يمكن فتح المحل قبل التحقق منها.</p>
          <button type="button" onClick={refreshAccessStatus} className="min-h-12 w-full rounded-xl bg-ds-brand-deep px-4 py-3 text-sm font-bold text-white transition hover:bg-ds-brand-mid">إعادة المحاولة</button>
          <button type="button" onClick={signOut} className="min-h-12 w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-600 transition hover:bg-slate-50">تسجيل الخروج</button>
        </div>
      </div>
    );
  }

  if (!access.isAllowed) {
    const isBlocked = access.status === "blocked";
    const isExpired = access.accessMode === "expired";
    const title = isBlocked
      ? "تم إيقاف الحساب"
      : isExpired
        ? "انتهت فترة التجربة أو الاشتراك"
        : "الحساب غير نشط";
    const message = isBlocked
      ? "يرجى التواصل مع المسؤول لإعادة تفعيل الحساب."
      : isExpired
        ? "انتهت مدة التجربة المجانية أو الاشتراك. يمكنك تجديد الاشتراك شهريًا (30 يومًا) أو سنويًا (365 يومًا) بكود التفعيل الذي تحصل عليه من الإدارة. ستبقى بيانات محلك محفوظة."
        : "لا يمكن فتح التطبيق حالياً. تواصل مع إدارة التطبيق.";

    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-ds-canvas p-6 text-center">
        <div className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_18px_48px_rgba(15,34,56,0.08)]">
          <h2 className="text-lg font-bold text-gray-900">{title}</h2>
          <p className="text-sm leading-relaxed text-gray-600">{message}</p>
          {isExpired&&sessionUserId&&<TrialIdentityPanel key={sessionUserId} userId={sessionUserId} isAnonymous={anonymousUser} />}
          {access.accessMode === "expired" && (
            <div className="space-y-2 text-right">
              <label className="block text-sm font-bold text-slate-700" htmlFor="activation-code">كود التفعيل</label>
              <input id="activation-code" value={activationCode} onChange={(event) => { setActivationCode(event.target.value); setActivationError(""); }} dir="ltr" autoComplete="off" className="min-h-12 w-full rounded-xl border border-slate-300 bg-slate-50 px-3 text-left font-mono focus:border-ds-action focus:ring-4 focus:ring-ds-action/10" placeholder="أدخل كود التفعيل" />
              {activationError && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{activationError}</p>}
              <button type="button" disabled={activationBusy || !activationCode.trim()} onClick={activateSubscription} className="min-h-12 w-full rounded-xl bg-ds-action px-4 py-3 text-sm font-bold text-ds-on-action transition hover:bg-ds-action-hover disabled:opacity-50">{activationBusy ? "جارٍ تفعيل الاشتراك..." : "تفعيل الاشتراك"}</button>
            </div>
          )}
          <button type="button" onClick={refreshAccessStatus} className="min-h-12 w-full rounded-xl bg-ds-brand-deep px-4 py-3 text-sm font-bold text-white transition hover:bg-ds-brand-mid">
            تحديث حالة الاشتراك
          </button>
          <button type="button" onClick={signOut} className="min-h-12 w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-600 transition hover:bg-slate-50">
            تسجيل الخروج
          </button>
        </div>
      </div>
    );
  }

  if (location.pathname === "/admin" && sessionUserId) {
    return <Suspense fallback={<LoadingScreen />}><AdminRoute key={sessionUserId} userId={sessionUserId} onSignOut={signOut} /></Suspense>;
  }
  if ((location.pathname === "/recover-device" || location.pathname === "/review-legacy") && !isLegacyOwnerDatabase()) {
    return <div dir="rtl" className="mx-auto max-w-xl space-y-4 p-6"><p>استعادة النسخة القديمة متاحة في مساحة المالك الأصلية فقط. لم نحذف أي بيانات.</p><a href="/" className="font-bold underline">العودة للمحل</a><button type="button" onClick={signOut} className="block rounded-xl border p-3">تسجيل الخروج</button></div>;
  }
  if (location.pathname === "/recover-device") {
    return <Suspense fallback={<LoadingScreen />}><DeviceRecoveryScreen key={sessionUserId} /></Suspense>;
  }
  if (location.pathname === "/review-legacy") {
    return <Suspense fallback={<LoadingScreen />}><LegacyArchiveReviewScreen key={sessionUserId} /></Suspense>;
  }

  return (
    <>
      {sessionUserId&&<TrialIdentityPanel key={sessionUserId} userId={sessionUserId} isAnonymous={anonymousUser} />}
      {access.accessMode === "trial" && (
        <div dir="rtl" className="border-b border-emerald-200/80 bg-emerald-50/90 px-4 py-2.5 text-center text-sm font-bold text-emerald-900">
          تجربتك المجانية فعّالة · متبقي {access.remainingDays} يوماً
        </div>
      )}
      {access.accessMode === "subscription" && access.subscriptionUntil && (
        <div dir="rtl" className="border-b border-[var(--ds-line)] bg-ds-surface px-4 py-2.5 text-center text-sm text-[var(--ds-muted)]">
          الاشتراك فعّال حتى {new Date(access.subscriptionUntil).toLocaleDateString("ar-YE")}
        </div>
      )}
      {access.remainingDays > 0 && access.remainingDays <= 7 && (access.accessMode === "trial" || access.accessMode === "subscription") && (
        <div dir="rtl" role="status" className="border-b border-notice-300 bg-notice-50 px-4 py-2.5 text-center text-sm font-semibold text-notice-900">
          تنتهي صلاحية حسابك خلال {access.remainingDays} أيام. يمكنك تمديد الاشتراك بكود التفعيل قبل انتهائه.
        </div>
      )}
      <div id="account-activation-panel" dir="rtl" className="border-b border-[var(--ds-line)] bg-ds-surface px-4 py-3 text-center text-ds-ink shadow-[0_2px_8px_rgba(15,34,56,0.025)]">
        <button type="button" onClick={() => { setShowActivation((value) => !value); setActivationError(""); }} className="text-sm font-bold text-ds-ink underline underline-offset-4">
          {showActivation ? "إخفاء حقل كود التفعيل" : "لدي كود تفعيل أو أريد تمديد الاشتراك"}
        </button>
        {showActivation && <p className="mt-2 text-sm">اشتراك شهري (30 يومًا) أو سنوي (365 يومًا). مدة الاشتراك يحددها الكود الصادر من الإدارة؛ لا يوجد خصم تلقائي.</p>}
        {showActivation && (
          <form onSubmit={(event) => { event.preventDefault(); activateSubscription(); }} className="mx-auto mt-3 flex w-full max-w-xl flex-col gap-2 sm:flex-row">
            <input
              value={activationCode}
              onChange={(event) => { setActivationCode(event.target.value); setActivationError(""); }}
              dir="ltr"
              autoComplete="off"
              className="ui-field min-h-11 min-w-0 flex-1 text-left font-mono"
              placeholder="أدخل كود التفعيل"
              aria-label="كود التفعيل"
            />
            <button type="submit" disabled={activationBusy || !activationCode.trim()} className="min-h-11 rounded-xl bg-ds-action px-5 text-sm font-bold text-ds-on-action disabled:opacity-50">
              {activationBusy ? "جارٍ تفعيل الاشتراك..." : "تفعيل / تمديد"}
            </button>
          </form>
        )}
        {showActivation && activationError && <p role="alert" className="mx-auto mt-2 max-w-xl rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{activationError}</p>}
      </div>
      <Suspense fallback={<LoadingScreen />}><ShopWorkspace key={sessionUserId} accountAccess={access} onOpenActivation={()=>{setShowActivation(true);setActivationError("");document.getElementById("account-activation-panel")?.scrollIntoView({block:"start"})}} /></Suspense>
    </>
  );
}
