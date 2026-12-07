import { createClient, type SupabaseClient } from "@supabase/supabase-js";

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

export function getSupabaseClient(): SupabaseClient {
  if (supabaseClient) {
    return supabaseClient;
  }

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

  supabaseClient = createClient(supabaseUrl, supabaseKey, {
    global: { fetch: fetchWithTimeout },
  });
  return supabaseClient;
}