import { lazy, Suspense, useEffect, useState } from "react";
import { BrowserRouter } from "react-router-dom";
import {
  getAppAccess,
  requestTrialAccess,
  type AccessState,
} from "./accessGuard";

const ShopWorkspace = lazy(() => import("./ShopWorkspace"));

function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "تعذر الاتصال بقاعدة البيانات.";
}

function LoadingScreen() {
  return (
    <div
      dir="rtl"
      className="flex min-h-screen items-center justify-center bg-gray-100 p-6 text-center"
    >
      <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow">
        <p className="text-base font-bold text-gray-800">
          جاري التحقق من صلاحية الدخول...
        </p>
      </div>
    </div>
  );
}

function TrialEntryScreen({ onStart }: { onStart: () => void }) {
  return (
    <div
      dir="rtl"
      className="flex min-h-screen items-center justify-center bg-gray-100 p-6 text-center"
    >
      <div className="w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow">
        <div className="bg-[#143d29] px-6 py-5 text-white">
          <h1 className="text-xl font-extrabold">دفتر المحل</h1>
          <p className="mt-1 text-sm text-[#d5e5dc]">تسجيل الدخول / التجربة</p>
        </div>
        <div className="space-y-4 p-6">
          <p className="text-sm leading-relaxed text-gray-600">
            سجّل جهازك لبدء طلب التجربة. ستتمكن من استخدام التطبيق بعد موافقة
            الإدارة على الجهاز.
          </p>
          <button
            type="button"
            onClick={onStart}
            className="w-full rounded-xl bg-gray-900 px-4 py-3 text-sm font-bold text-white"
          >
            تجربة الدخول
          </button>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [loading, setLoading] = useState(true);
  const [access, setAccess] = useState<AccessState | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    getAppAccess()
      .then((state) => {
        if (active) {
          setAccess(state);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setErrorMessage(getErrorMessage(error));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  function refreshAccessStatus() {
    setLoading(true);
    setErrorMessage(null);

    getAppAccess()
      .then((state) => {
        setAccess(state);
      })
      .catch((error: unknown) => {
        setErrorMessage(getErrorMessage(error));
      })
      .finally(() => {
        setLoading(false);
      });
  }

  function startTrial() {
    setLoading(true);
    setErrorMessage(null);

    requestTrialAccess()
      .then((state) => {
        setAccess(state);
      })
      .catch((error: unknown) => {
        setErrorMessage(getErrorMessage(error));
      })
      .finally(() => {
        setLoading(false);
      });
  }

  if (loading) {
    return <LoadingScreen />;
  }

  if (errorMessage !== null) {
    return (
      <div
        dir="rtl"
        className="flex min-h-screen items-center justify-center bg-gray-100 p-6 text-center"
      >
        <div className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-6 shadow">
          <h2 className="text-lg font-bold text-red-600">تنبيه الاتصال</h2>
          <p className="text-sm text-gray-700">{errorMessage}</p>
          <button
            type="button"
            onClick={refreshAccessStatus}
            className="w-full rounded-xl bg-gray-900 px-4 py-2.5 text-sm font-bold text-white"
          >
            إعادة المحاولة
          </button>
        </div>
      </div>
    );
  }

  if (access === null) {
    return <TrialEntryScreen onStart={startTrial} />;
  }

  if (!access.isAllowed) {
    const isBlocked = access?.status === "blocked";
    const isExpired = access.remainingDays <= 0;
    const title = isBlocked
      ? "تم إيقاف الوصول لهذا الجهاز"
      : isExpired
        ? "انتهت فترة التجربة (30 يوماً)"
        : "بانتظار الموافقة على الجهاز";
    const message = isBlocked
      ? "يرجى التواصل مع المسؤول لإعادة تفعيل الحساب."
      : isExpired
        ? "انتهت المدة المحددة لتشغيل التطبيق. يرجى مراجعة المسؤول لتجديد الصلاحية."
        : "تم تسجيل جهازك بنجاح، وسيتم فتح حسابات المحل فور اعتماد حالته إلى approved.";

    return (
      <div
        dir="rtl"
        className="flex min-h-screen items-center justify-center bg-gray-100 p-6 text-center"
      >
        <div className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-6 shadow">
          <h2 className="text-lg font-bold text-gray-900">{title}</h2>
          <p className="text-sm leading-relaxed text-gray-600">{message}</p>
          <div className="break-all rounded-xl bg-gray-100 p-3 text-xs text-gray-700">
            رقم الجهاز:{" "}
            <span className="font-mono font-bold">{access.deviceId}</span>
          </div>
          <button
            type="button"
            onClick={refreshAccessStatus}
            className="w-full rounded-xl bg-gray-900 px-4 py-2.5 text-sm font-bold text-white"
          >
            تحديث حالة الموافقة
          </button>
        </div>
      </div>
    );
  }

  return (
    <Suspense fallback={<LoadingScreen />}>
      <BrowserRouter>
        <ShopWorkspace />
      </BrowserRouter>
    </Suspense>
  );
}
