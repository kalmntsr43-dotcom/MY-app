import { getSupabaseClient } from "./supabaseClient";

const DEVICE_ID_KEY = "daftar_device_id_v1";

export interface AccessState {
  deviceId: string;
  status: "pending" | "approved" | "blocked";
  trialDays: number;
  remainingDays: number;
  isAllowed: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getAccessStatus(value: unknown): AccessState["status"] {
  if (value === "pending" || value === "approved" || value === "blocked") {
    return value;
  }
  throw new Error("حالة الجهاز في جدول app_access غير معروفة.");
}

function getTrialDays(value: unknown): number {
  if (value === null || value === undefined) {
    return 30;
  }

  const trialDays = Number(value);
  if (!Number.isInteger(trialDays) || trialDays < 0) {
    throw new Error("قيمة trial_days في جدول app_access غير صالحة.");
  }
  return trialDays;
}

function buildAccessState(
  deviceId: string,
  record: Record<string, unknown>
): AccessState {
  const status = getAccessStatus(record.status);
  const trialDays = getTrialDays(record.trial_days);
  const startedAt = record.started_at;
  const startedTime =
    startedAt === null || startedAt === undefined
      ? Date.now()
      : typeof startedAt === "number"
        ? startedAt
        : typeof startedAt === "string"
          ? Date.parse(startedAt)
          : Number.NaN;

  if (!Number.isFinite(startedTime)) {
    throw new Error("تاريخ بدء التجربة في جدول app_access غير صالح.");
  }

  const elapsedDays = Math.max(
    0,
    Math.floor((Date.now() - startedTime) / (1000 * 60 * 60 * 24))
  );
  const remainingDays = Math.max(0, trialDays - elapsedDays);

  return {
    deviceId,
    status,
    trialDays,
    remainingDays,
    isAllowed: status === "approved" && remainingDays > 0,
  };
}

async function getAccessRecord(
  deviceId: string
): Promise<Record<string, unknown> | null> {
  const { data, error } = await getSupabaseClient()
    .from("app_access")
    .select("status,trial_days,started_at")
    .eq("id", deviceId)
    .maybeSingle();

  if (error) {
    throw error;
  }
  if (data === null) {
    return null;
  }
  if (!isRecord(data)) {
    throw new Error("تعذر قراءة سجل الجهاز من جدول app_access.");
  }
  return data;
}

export function getOrCreateDeviceId(): string {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id =
      "dev_" +
      Math.random().toString(36).slice(2, 10) +
      "_" +
      Date.now().toString(36);
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}

export async function getAppAccess(): Promise<AccessState | null> {
  const deviceId = getOrCreateDeviceId();
  const record = await getAccessRecord(deviceId);

  if (record === null) {
    return null;
  }

  return buildAccessState(deviceId, record);
}

export async function requestTrialAccess(): Promise<AccessState> {
  const deviceId = getOrCreateDeviceId();
  const record = await getAccessRecord(deviceId);

  if (record === null) {
    const nowIso = new Date().toISOString();
    const { error: insertError } = await getSupabaseClient()
      .from("app_access")
      .insert({
        id: deviceId,
        device_label: navigator.platform || "جهاز مستخدم",
        status: "pending",
        trial_days: 30,
        started_at: nowIso,
      });

    if (insertError) {
      if (insertError.code === "23505") {
        const existingRecord = await getAccessRecord(deviceId);
        if (existingRecord !== null) {
          return buildAccessState(deviceId, existingRecord);
        }
      }
      throw insertError;
    }

    return {
      deviceId,
      status: "pending",
      trialDays: 30,
      remainingDays: 30,
      isAllowed: false,
    };
  }

  return buildAccessState(deviceId, record);
}