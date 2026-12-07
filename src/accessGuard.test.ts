import { beforeEach, describe, expect, it, vi } from "vitest";

const supabaseMocks = vi.hoisted(() => ({
  getSupabaseClient: vi.fn(),
}));

vi.mock("./supabaseClient", () => ({
  getSupabaseClient: supabaseMocks.getSupabaseClient,
}));

import { getAppAccess, requestTrialAccess } from "./accessGuard";

const NOW = new Date("2026-12-07T12:00:00.000Z");

function installSupabaseRecord(
  record: Record<string, unknown> | null,
) {
  const maybeSingle = vi.fn().mockResolvedValue({
    data: record,
    error: null,
  });
  const insert = vi.fn().mockResolvedValue({ error: null });
  const eq = vi.fn().mockReturnValue({ maybeSingle });
  const select = vi.fn().mockReturnValue({ eq });
  const from = vi.fn().mockReturnValue({ select, insert });

  supabaseMocks.getSupabaseClient.mockReturnValue({ from });

  return { from, select, eq, maybeSingle, insert };
}

function installLocalStorage() {
  const values = new Map<string, string>();
  const storage = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => values.set(key, value)),
    removeItem: vi.fn((key: string) => values.delete(key)),
    clear: vi.fn(() => values.clear()),
  };
  vi.stubGlobal("localStorage", storage);
  return { storage, values };
}

describe("device access gate", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.clearAllMocks();
    installLocalStorage();
  });

  it("returns null when the device has no access record yet", async () => {
    installSupabaseRecord(null);

    await expect(getAppAccess()).resolves.toBeNull();
  });

  it("allows an approved device while its trial is still active", async () => {
    installSupabaseRecord({
      status: "approved",
      trial_days: 30,
      started_at: NOW.toISOString(),
    });

    await expect(getAppAccess()).resolves.toMatchObject({
      status: "approved",
      trialDays: 30,
      remainingDays: 30,
      isAllowed: true,
    });
  });

  it("does not allow a device that is still awaiting approval", async () => {
    installSupabaseRecord({
      status: "pending",
      trial_days: 30,
      started_at: NOW.toISOString(),
    });

    await expect(getAppAccess()).resolves.toMatchObject({
      status: "pending",
      isAllowed: false,
    });
  });

  it("does not allow an approved device after the trial has expired", async () => {
    installSupabaseRecord({
      status: "approved",
      trial_days: 30,
      started_at: "2026-11-01T12:00:00.000Z",
    });

    await expect(getAppAccess()).resolves.toMatchObject({
      status: "approved",
      remainingDays: 0,
      isAllowed: false,
    });
  });

  it("rejects unknown access statuses instead of silently granting access", async () => {
    installSupabaseRecord({
      status: "unknown",
      trial_days: 30,
      started_at: NOW.toISOString(),
    });

    await expect(getAppAccess()).rejects.toThrow(
      "حالة الجهاز في جدول app_access غير معروفة.",
    );
  });

  it("creates a pending 30-day trial request without granting access", async () => {
    const { insert } = installSupabaseRecord(null);
    vi.stubGlobal("navigator", { platform: "Test Device" });

    await expect(requestTrialAccess()).resolves.toMatchObject({
      status: "pending",
      trialDays: 30,
      remainingDays: 30,
      isAllowed: false,
    });

    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "pending",
        trial_days: 30,
        device_label: "Test Device",
      }),
    );
  });
});
