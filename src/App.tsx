import { lazy, Suspense, useEffect, useState, type FormEvent } from "react";
import { getSupabaseClient } from "./supabaseClient";
import {
  getAppAccess,
  redeemActivationCode,
  type AccessState,
} from "./accessGuard";

const AuthScreen = lazy(() => import("./features/auth/AuthScreen").then(({ AuthScreen }) => ({ default: AuthScreen })));
const ShopWorkspace = lazy(() => import("./ShopWorkspace"));

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "تعذر الاتصال بقاعدة البيانات.";
}

function LoadingScreen() {
  return (
    <div dir="rtl" className="flex min-h-screen items-center justify-center bg-[#f3f6f9] p-6 text-center">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_18px_48px_rgba(15,34,56,0.08)]">
        <p className="text-base font-bold text-gray-800">جاري تجهيز حسابك...</p>
      </div>
    </div>
  );
}



function CreateAccountPasswordScreen() {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function createPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (password.length < 8) {
      setError("كلمة المرور يجب ألا تقل عن 8 أحرف.");
      return;
    }
    if (password !== confirmPassword) {
      setError("كلمتا المرور غير متطابقتين.");
      return;
    }
    setBusy(true);
    try {
      const { error: updateError } = await getSupabaseClient().auth.updateUser({
        password,
        data: { phone_password_ready: true },
      });
      if (updateError) throw updateError;
    } catch (caught) {
      setError(getErrorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main dir="rtl" className="flex min-h-screen items-center justify-center bg-[#f3f6f9] p-5">
      <form onSubmit={createPassword} className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-lg">
        <h1 className="text-xl font-black text-[#0f2a47]">أنشئ كلمة مرور لحسابك</h1>
        <p className="text-sm leading-6 text-slate-600">تم تأكيد رقم هاتفك بنجاح. أنشئ كلمة مرور تستخدمها للدخول في المرات القادمة.</p>
        <label className="block text-sm font-bold">كلمة المرور
          <input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-slate-300 px-3" />
        </label>
        <label className="block text-sm font-bold">تأكيد كلمة المرور
          <input type="password" autoComplete="new-password" minLength={8} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-slate-300 px-3" />
        </label>
        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <button type="submit" disabled={busy} className="min-h-12 w-full rounded-xl bg-[#0f2a47] px-4 font-bold text-white disabled:opacity-50">{busy ? "جارٍ حفظ كلمة المرور..." : "إنشاء كلمة المرور والمتابعة"}</button>
      </form>
    </main>
  );
}

function PasswordRecoveryScreen({ onComplete }: { onComplete: () => void }) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSuccess("");
    if (password.length < 8) {
      setError("كلمة المرور يجب ألا تقل عن 8 أحرف.");
      return;
    }
    if (password !== confirmPassword) {
      setError("كلمتا المرور غير متطابقتين.");
      return;
    }
    setBusy(true);
    try {
      const { error: updateError } = await getSupabaseClient().auth.updateUser({ password, data: { phone_password_ready: true } });
      if (updateError) throw updateError;
      setPassword("");
      setConfirmPassword("");
      sessionStorage.removeItem("phone-password-recovery");
      setSuccess("تم تحديث كلمة المرور بنجاح. يمكنك الآن متابعة استخدام التطبيق.");
    } catch (caught) {
      setError(getErrorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main dir="rtl" className="flex min-h-screen items-center justify-center bg-[#f3f6f9] p-5">
      <form onSubmit={savePassword} className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-lg">
        <h1 className="text-xl font-black text-[#0f2a47]">استعادة كلمة المرور</h1>
        <p className="text-sm leading-6 text-slate-600">أدخل كلمة مرور جديدة لحسابك.</p>
        <label className="block text-sm font-bold">كلمة المرور الجديدة
          <input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-slate-300 px-3" />
        </label>
        <label className="block text-sm font-bold">تأكيد كلمة المرور
          <input type="password" autoComplete="new-password" minLength={8} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-slate-300 px-3" />
        </label>
        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {success && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{success}</p>}
        <button type="submit" disabled={busy} className="min-h-12 w-full rounded-xl bg-[#0f2a47] px-4 font-bold text-white disabled:opacity-50">{busy ? "جارٍ تحديث كلمة المرور..." : "حفظ كلمة المرور الجديدة"}</button>
        {success && <button type="button" onClick={onComplete} className="min-h-12 w-full rounded-xl border border-slate-300 px-4 font-bold text-[#0f2a47]">متابعة إلى التطبيق</button>}
      </form>
    </main>
  );
}

export default function App() {
  const [authLoading, setAuthLoading] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [passwordSetupRequired, setPasswordSetupRequired] = useState(false);
  const [authError, setAuthError] = useState("");
  const [loading, setLoading] = useState(false);
  const [access, setAccess] = useState<AccessState | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activationCode, setActivationCode] = useState("");
  const [activationBusy, setActivationBusy] = useState(false);
  const [showActivation, setShowActivation] = useState(false);
  const [activationError, setActivationError] = useState("");
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMessage, setBackupMessage] = useState("");

  useEffect(() => {
    // Fetch the sign-in screen while the local Supabase session is being restored.
    void import("./features/auth/AuthScreen").catch(() => undefined);
    let active = true;
    let subscription: { unsubscribe: () => void } | undefined;

    try {
      const client = getSupabaseClient();
      const authState = client.auth.onAuthStateChange((event, session) => {
        if (active) {
          setAuthenticated(Boolean(session));
          setRecoveryMode(event === "PASSWORD_RECOVERY" || (event === "SIGNED_IN" && sessionStorage.getItem("phone-password-recovery") === "1"));
          setPasswordSetupRequired(Boolean(session?.user.phone) && session?.user.user_metadata?.phone_password_ready !== true);
          setAuthLoading(false);
          setAuthError("");
        }
      });
      subscription = authState.data.subscription;

      void client.auth.getSession().then(({ data, error }) => {
        if (!active) return;
        if (error) throw error;
        setAuthenticated(Boolean(data.session));
        setRecoveryMode(sessionStorage.getItem("phone-password-recovery") === "1");
        setPasswordSetupRequired(Boolean(data.session?.user.phone) && data.session?.user.user_metadata?.phone_password_ready !== true);
        setAuthLoading(false);
      }).catch((error: unknown) => {
        if (!active) return;
        setAuthError(getErrorMessage(error));
        setAuthLoading(false);
      });
    } catch (error) {
      setAuthError(getErrorMessage(error));
      setAuthLoading(false);
    }

    return () => {
      active = false;
      subscription?.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!authenticated) {
      setAccess(null);
      setLoading(false);
      setErrorMessage(null);
      return;
    }

    let active = true;
    setLoading(true);
    setErrorMessage(null);
    getAppAccess()
      .then((state) => { if (active) setAccess(state); })
      .catch((error: unknown) => { if (active) setErrorMessage(getErrorMessage(error)); })
      .finally(() => { if (active) setLoading(false); });

    return () => { active = false; };
  }, [authenticated]);

  function signOut() {
    void getSupabaseClient().auth.signOut();
  }

  function refreshAccessStatus() {
    setLoading(true);
    setErrorMessage(null);
    getAppAccess()
      .then(setAccess)
      .catch((error: unknown) => setErrorMessage(getErrorMessage(error)))
      .finally(() => setLoading(false));
  }

  async function exportExpiredAccountBackup() {
    setBackupBusy(true);
    setBackupMessage("");
    try {
      const { createBackup } = await import("./domain/backup");
      const payload = await createBackup();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      const localDate = new Date();
      const dateStamp = `${localDate.getFullYear()}-${String(localDate.getMonth() + 1).padStart(2, "0")}-${String(localDate.getDate()).padStart(2, "0")}`;
      link.download = `daftar-backup-${dateStamp}.json`;
      link.style.display = "none";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      const storeCount = payload.tables.stores.length;
      const recordCount = Object.values(payload.tables).reduce((total, rows) => total + rows.length, 0);
      setBackupMessage(`تم تجهيز النسخة للتنزيل: ${storeCount} محل و${recordCount} سجل. احفظ الملف خارج الهاتف ولا تشاركه مع الآخرين لأنه يحتوي على بياناتك التجارية.`);
    } catch (caught) {
      setBackupMessage(caught instanceof Error ? caught.message : "تعذر إنشاء النسخة الاحتياطية.");
    } finally {
      setBackupBusy(false);
    }
  }

  function activateSubscription() {
    setActivationBusy(true);
    setActivationError("");
    redeemActivationCode(activationCode)
      .then((state) => {
        setAccess(state);
        setActivationCode("");
      })
      .catch((error: unknown) => setActivationError(getErrorMessage(error)))
      .finally(() => setActivationBusy(false));
  }

  if (authLoading) return <LoadingScreen />;

  if (authError) {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-[#f3f6f9] p-6 text-center">
        <div className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_18px_48px_rgba(15,34,56,0.08)]">
          <h2 className="text-lg font-bold text-red-700">تعذر التحقق من الحساب</h2>
          <p className="text-sm text-gray-700">{authError}</p>
          <button type="button" onClick={() => window.location.reload()} className="min-h-12 w-full rounded-xl bg-[#0f2a47] px-4 py-3 text-sm font-bold text-white transition hover:bg-[#173b60]">
            إعادة المحاولة
          </button>
        </div>
      </div>
    );
  }

  if (recoveryMode) return <PasswordRecoveryScreen onComplete={() => setRecoveryMode(false)} />;
  if (authenticated && passwordSetupRequired) return <CreateAccountPasswordScreen />;

  if (!authenticated) return <Suspense fallback={<LoadingScreen />}><AuthScreen /></Suspense>;
  if (loading) return <LoadingScreen />;

  if (errorMessage !== null) {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-[#f3f6f9] p-6 text-center">
        <div className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_18px_48px_rgba(15,34,56,0.08)]">
          <h2 className="text-lg font-bold text-red-700">تعذر التحقق من صلاحية الحساب</h2>
          <p className="text-sm text-gray-700">{errorMessage}</p>
          <button type="button" onClick={refreshAccessStatus} className="min-h-12 w-full rounded-xl bg-[#0f2a47] px-4 py-3 text-sm font-bold text-white transition hover:bg-[#173b60]">
            إعادة المحاولة
          </button>
        </div>
      </div>
    );
  }

  if (access === null) {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-[#f3f6f9] p-6 text-center">
        <div className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_18px_48px_rgba(15,34,56,0.08)]">
          <h2 className="text-lg font-bold text-red-700">تعذر قراءة اشتراك الحساب</h2>
          <p className="text-sm text-gray-700">لم تصل حالة التجربة أو الاشتراك من قاعدة البيانات. لا يمكن فتح المحل قبل التحقق منها.</p>
          <button type="button" onClick={refreshAccessStatus} className="min-h-12 w-full rounded-xl bg-[#0f2a47] px-4 py-3 text-sm font-bold text-white transition hover:bg-[#173b60]">إعادة المحاولة</button>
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
        ? "انتهت مدة التجربة المجانية. أدخل كود التفعيل الذي حصلت عليه لتجديد صلاحية الحساب. ستبقى بيانات محلك محفوظة."
        : "لا يمكن فتح التطبيق حالياً. تواصل مع إدارة التطبيق.";

    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-[#f3f6f9] p-6 text-center">
        <div className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_18px_48px_rgba(15,34,56,0.08)]">
          <h2 className="text-lg font-bold text-gray-900">{title}</h2>
          <p className="text-sm leading-relaxed text-gray-600">{message}</p>
          {access.accessMode === "expired" && (
            <div className="space-y-3 text-right">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-sm font-bold text-slate-800">بيانات محلك تظل ملكك</p>
                <p className="mt-1 text-xs leading-6 text-slate-600">يمكنك تنزيل نسخة احتياطية من بيانات هذا الجهاز حتى بعد انتهاء التجربة، دون فتح عمليات البيع أو تعديل البيانات.</p>
                <button type="button" disabled={backupBusy} onClick={exportExpiredAccountBackup} className="mt-3 min-h-11 w-full rounded-xl border border-[#0f2a47] px-4 font-bold text-[#0f2a47] disabled:opacity-50">{backupBusy ? "جارٍ تجهيز النسخة..." : "تنزيل نسخة احتياطية من بياناتي"}</button>
                {backupMessage && <p role="status" className="mt-2 text-xs leading-5 text-slate-700">{backupMessage}</p>}
              </div>
              <div className="space-y-2 text-right">
              <label className="block text-sm font-bold text-slate-700" htmlFor="activation-code">كود التفعيل</label>
              <input id="activation-code" value={activationCode} onChange={(event) => { setActivationCode(event.target.value); setActivationError(""); }} dir="ltr" autoComplete="off" className="min-h-12 w-full rounded-xl border border-slate-300 bg-slate-50 px-3 text-left font-mono focus:border-[#e8590c] focus:ring-4 focus:ring-orange-500/10" placeholder="أدخل كود التفعيل" />
              {activationError && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{activationError}</p>}
              <button type="button" disabled={activationBusy || !activationCode.trim()} onClick={activateSubscription} className="min-h-12 w-full rounded-xl bg-[#e8590c] px-4 py-3 text-sm font-bold text-white transition hover:bg-[#cf4e0b] disabled:opacity-50">{activationBusy ? "جارٍ تفعيل الاشتراك..." : "تفعيل الاشتراك"}</button>
              </div>
            </div>
          )}
          <button type="button" onClick={refreshAccessStatus} className="min-h-12 w-full rounded-xl bg-[#0f2a47] px-4 py-3 text-sm font-bold text-white transition hover:bg-[#173b60]">
            تحديث حالة الاشتراك
          </button>
          <button type="button" onClick={signOut} className="min-h-12 w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-600 transition hover:bg-slate-50">
            تسجيل الخروج
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      {access.accessMode === "trial" && (
        <div dir="rtl" className="border-b border-emerald-200/80 bg-emerald-50/90 px-4 py-2.5 text-center text-sm font-bold text-emerald-900">
          تجربتك المجانية فعّالة · متبقي {access.remainingDays} يوماً
        </div>
      )}
      {access.accessMode === "subscription" && access.subscriptionUntil && (
        <div dir="rtl" className="border-b border-slate-200 bg-white px-4 py-2.5 text-center text-sm text-slate-700">
          الاشتراك فعّال حتى {new Date(access.subscriptionUntil).toLocaleDateString("ar-YE")}
        </div>
      )}
      <div dir="rtl" className="border-b border-slate-200 bg-white px-4 py-3 text-center shadow-[0_2px_8px_rgba(15,34,56,0.025)]">
        <button type="button" onClick={() => { setShowActivation((value) => !value); setActivationError(""); }} className="text-sm font-bold text-[#0f2a47] underline underline-offset-4">
          {showActivation ? "إخفاء حقل كود التفعيل" : "لدي كود تفعيل أو أريد تمديد الاشتراك"}
        </button>
        {showActivation && (
          <form onSubmit={(event) => { event.preventDefault(); activateSubscription(); }} className="mx-auto mt-3 flex w-full max-w-xl flex-col gap-2 sm:flex-row">
            <input
              value={activationCode}
              onChange={(event) => { setActivationCode(event.target.value); setActivationError(""); }}
              dir="ltr"
              autoComplete="off"
              className="min-h-11 min-w-0 flex-1 rounded-xl border border-slate-300 px-3 text-left font-mono"
              placeholder="أدخل كود التفعيل"
              aria-label="كود التفعيل"
            />
            <button type="submit" disabled={activationBusy || !activationCode.trim()} className="min-h-11 rounded-xl bg-[#e8590c] px-5 text-sm font-bold text-white disabled:opacity-50">
              {activationBusy ? "جارٍ تفعيل الاشتراك..." : "تفعيل / تمديد"}
            </button>
          </form>
        )}
        {showActivation && activationError && <p role="alert" className="mx-auto mt-2 max-w-xl rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{activationError}</p>}
      </div>
      <Suspense fallback={<LoadingScreen />}><ShopWorkspace /></Suspense>
    </>
  );
}
