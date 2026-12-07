import { lazy, Suspense, useEffect, useState } from "react";
import { AuthScreen } from "./features/auth/AuthScreen";
import { getSupabaseClient } from "./supabaseClient";
import {
  getAppAccess,
  requestTrialAccess,
  type AccessState,
} from "./accessGuard";

const ShopWorkspace = lazy(() => import("./ShopWorkspace"));

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "تعذر الاتصال بقاعدة البيانات.";
}

function LoadingScreen() {
  return (
    <div dir="rtl" className="flex min-h-screen items-center justify-center bg-[#f3f6f9] p-6 text-center">
      <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow">
        <p className="text-base font-bold text-gray-800">جاري تجهيز حسابك...</p>
      </div>
    </div>
  );
}

function TrialEntryScreen({ onStart, onSignOut }: { onStart: () => void; onSignOut: () => void }) {
  return (
    <div dir="rtl" className="flex min-h-screen items-center justify-center bg-[#f3f6f9] p-6 text-center">
      <div className="w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow">
        <div className="bg-[#0f2a47] px-6 py-5 text-white">
          <h1 className="text-xl font-extrabold">دفتر المحل الذكي</h1>
          <p className="mt-1 text-sm text-slate-200">طلب تفعيل الجهاز</p>
        </div>
        <div className="space-y-4 p-6">
          <p className="text-sm leading-relaxed text-gray-600">
            حسابك مسجل. أرسل طلب تفعيل هذا الجهاز، وبعد موافقة الإدارة ستتمكن من فتح مساحة المحل.
          </p>
          <button type="button" onClick={onStart} className="w-full rounded-xl bg-[#e8590c] px-4 py-3 text-sm font-bold text-white">
            طلب تفعيل الجهاز
          </button>
          <button type="button" onClick={onSignOut} className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-600">
            تسجيل الخروج
          </button>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [authLoading, setAuthLoading] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [authError, setAuthError] = useState("");
  const [loading, setLoading] = useState(false);
  const [access, setAccess] = useState<AccessState | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let subscription: { unsubscribe: () => void } | undefined;

    try {
      const client = getSupabaseClient();
      const authState = client.auth.onAuthStateChange((_event, session) => {
        if (active) {
          setAuthenticated(Boolean(session));
          setAuthLoading(false);
          setAuthError("");
        }
      });
      subscription = authState.data.subscription;

      void client.auth.getSession().then(({ data, error }) => {
        if (!active) return;
        if (error) throw error;
        setAuthenticated(Boolean(data.session));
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

  function startTrial() {
    setLoading(true);
    setErrorMessage(null);
    requestTrialAccess()
      .then(setAccess)
      .catch((error: unknown) => setErrorMessage(getErrorMessage(error)))
      .finally(() => setLoading(false));
  }

  if (authLoading) return <LoadingScreen />;

  if (authError) {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-[#f3f6f9] p-6 text-center">
        <div className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-6 shadow">
          <h2 className="text-lg font-bold text-red-700">تعذر التحقق من الحساب</h2>
          <p className="text-sm text-gray-700">{authError}</p>
          <button type="button" onClick={() => window.location.reload()} className="w-full rounded-xl bg-[#0f2a47] px-4 py-3 text-sm font-bold text-white">
            إعادة المحاولة
          </button>
        </div>
      </div>
    );
  }

  if (!authenticated) return <AuthScreen />;
  if (loading) return <LoadingScreen />;

  if (errorMessage !== null) {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-[#f3f6f9] p-6 text-center">
        <div className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-6 shadow">
          <h2 className="text-lg font-bold text-red-700">تعذر التحقق من صلاحية الجهاز</h2>
          <p className="text-sm text-gray-700">{errorMessage}</p>
          <button type="button" onClick={refreshAccessStatus} className="w-full rounded-xl bg-[#0f2a47] px-4 py-3 text-sm font-bold text-white">
            إعادة المحاولة
          </button>
        </div>
      </div>
    );
  }

  if (access === null) return <TrialEntryScreen onStart={startTrial} onSignOut={signOut} />;

  if (!access.isAllowed) {
    const isBlocked = access.status === "blocked";
    const isExpired = access.remainingDays <= 0;
    const title = isBlocked
      ? "تم إيقاف الوصول لهذا الجهاز"
      : isExpired
        ? "انتهت فترة التجربة"
        : "بانتظار الموافقة على الجهاز";
    const message = isBlocked
      ? "يرجى التواصل مع المسؤول لإعادة تفعيل الحساب."
      : isExpired
        ? "انتهت المدة المحددة لتشغيل التطبيق. يرجى مراجعة المسؤول لتجديد الصلاحية."
        : "تم تسجيل طلبك. ستفتح مساحة المحل بعد اعتماد الجهاز من الإدارة.";

    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-[#f3f6f9] p-6 text-center">
        <div className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-6 shadow">
          <h2 className="text-lg font-bold text-gray-900">{title}</h2>
          <p className="text-sm leading-relaxed text-gray-600">{message}</p>
          <div className="break-all rounded-xl bg-gray-100 p-3 text-xs text-gray-700">
            رقم الجهاز: <span className="font-mono font-bold">{access.deviceId}</span>
          </div>
          <button type="button" onClick={refreshAccessStatus} className="w-full rounded-xl bg-[#0f2a47] px-4 py-3 text-sm font-bold text-white">
            تحديث حالة الموافقة
          </button>
          <button type="button" onClick={signOut} className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-600">
            تسجيل الخروج
          </button>
        </div>
      </div>
    );
  }

  return <Suspense fallback={<LoadingScreen />}><ShopWorkspace /></Suspense>;
}
