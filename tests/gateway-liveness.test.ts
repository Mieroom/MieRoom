import { describe, expect, it } from "vitest";
import { teacherLocationView } from "@/lib/domain/gateway-event";
import {
  GATEWAY_STALE_MS,
  LOCATION_EXPIRE_MS,
  isGatewayStale,
  isLocationExpired,
  lastConfirmedAt,
} from "@/lib/domain/gateway-liveness";
import { MAX_SYNC_PRESENT, deviceSyncSchema } from "@/lib/domain/device-sync";

// 中継 (ゲートウェイ) の生存の規則 (外部設計書 14-17 #19、14-12 の未決、14-23)。
const NOW = new Date("2026-11-30T10:00:00+09:00");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const MINUTE = 60 * 1000;

describe("isGatewayStale", () => {
  it("3 分以内なら生きている。ちょうど 3 分も生きている。3 分より 1 ミリ秒長いと、止まっている", () => {
    expect(GATEWAY_STALE_MS).toBe(3 * 60 * 1000);
    expect(isGatewayStale(ago(0), NOW)).toBe(false);
    expect(isGatewayStale(ago(60 * 1000), NOW)).toBe(false);
    expect(isGatewayStale(ago(GATEWAY_STALE_MS), NOW)).toBe(false);
    expect(isGatewayStale(ago(GATEWAY_STALE_MS + 1), NOW)).toBe(true);
    expect(isGatewayStale(ago(24 * 60 * 60 * 1000), NOW)).toBe(true);
  });

  it("一度も同期が来ていない(行がない)ときは、止まったとみなさない(古い中継を巻き込まない)", () => {
    expect(isGatewayStale(null, NOW)).toBe(false);
  });

  it("サーバーの時刻より先の時刻は、止まっていない(時計のずれで、誤って止めない)", () => {
    expect(isGatewayStale(new Date(NOW.getTime() + 60 * 1000), NOW)).toBe(
      false,
    );
  });
});

describe("isLocationExpired(先生ごとの「まだいる」の期限。14-23)", () => {
  it("3 分以内なら有効。ちょうど 3 分も有効。3 分より 1 ミリ秒長いと、期限切れ", () => {
    expect(LOCATION_EXPIRE_MS).toBe(3 * 60 * 1000);
    expect(isLocationExpired(ago(0), NOW)).toBe(false);
    expect(isLocationExpired(ago(2 * MINUTE + 59_999), NOW)).toBe(false);
    expect(isLocationExpired(ago(LOCATION_EXPIRE_MS), NOW)).toBe(false);
    expect(isLocationExpired(ago(LOCATION_EXPIRE_MS + 1), NOW)).toBe(true);
    expect(isLocationExpired(ago(24 * 60 * MINUTE), NOW)).toBe(true);
  });

  it("サーバーの時刻より先の時刻は、期限切れではない(時計のずれで、誤って消さない)", () => {
    expect(isLocationExpired(new Date(NOW.getTime() + MINUTE), NOW)).toBe(
      false,
    );
  });
});

describe("lastConfirmedAt(位置のイベントと、「まだいる」の、新しいほう)", () => {
  const updatedAt = ago(10 * MINUTE);

  it("知らせがまだない(空)なら、更新時刻。疑似の行(DB に直接入れたもの)もこれ", () => {
    expect(lastConfirmedAt({ updatedAt, lastSeenAt: null })).toEqual(updatedAt);
  });

  it("知らせのほうが新しければ、知らせの時刻", () => {
    const lastSeenAt = ago(MINUTE);
    expect(lastConfirmedAt({ updatedAt, lastSeenAt })).toEqual(lastSeenAt);
  });

  it("イベントのほうが新しければ(別の教室に移った直後)、更新時刻。古い知らせは使わない", () => {
    const fresh = ago(5_000);
    expect(
      lastConfirmedAt({ updatedAt: fresh, lastSeenAt: ago(8 * MINUTE) }),
    ).toEqual(fresh);
  });
});

describe("teacherLocationView と中継の生存", () => {
  const at = (
    status: "DETECTED" | "UNKNOWN" | "OFFLINE",
    confirmedAt: Date = NOW,
  ) => ({ status, roomName: "304", confirmedAt });

  it("中継が止まっているとき、位置があっても(detected・unknown・offline のどれでも)「確認できません」。検知エリア外とは言わない", () => {
    for (const status of ["DETECTED", "UNKNOWN", "OFFLINE"] as const) {
      expect(
        teacherLocationView({
          tagId: "12",
          location: at(status),
          gatewayStale: true,
          now: NOW,
        }),
      ).toEqual({ kind: "unavailable" });
    }
  });

  it("中継が止まっていて、しかも期限切れでも、「確認できません」が先(止まっていると分かる)", () => {
    expect(
      teacherLocationView({
        tagId: "12",
        location: at("DETECTED", ago(60 * MINUTE)),
        gatewayStale: true,
        now: NOW,
      }),
    ).toEqual({ kind: "unavailable" });
  });

  it("中継が止まっていても、タグが未登録なら、位置情報なしのまま", () => {
    expect(
      teacherLocationView({
        tagId: null,
        location: at("DETECTED"),
        gatewayStale: true,
        now: NOW,
      }),
    ).toEqual({ kind: "no-tag" });
  });

  it("中継が生きている(または、指定なし)ときは、これまでどおり", () => {
    expect(
      teacherLocationView({
        tagId: "12",
        location: at("DETECTED"),
        gatewayStale: false,
        now: NOW,
      }),
    ).toEqual({ kind: "room", room: "304" });
    expect(
      teacherLocationView({ tagId: "12", location: at("UNKNOWN"), now: NOW }),
    ).toEqual({ kind: "room", room: "304" });
  });
});

describe("teacherLocationView と先生ごとの期限(14-23)", () => {
  const view = (
    status: "DETECTED" | "UNKNOWN" | "OFFLINE",
    confirmedAgo: number,
    tagId: string | null = "12",
  ) =>
    teacherLocationView({
      tagId,
      location: { status, roomName: "304", confirmedAt: ago(confirmedAgo) },
      now: NOW,
    });

  it("detected と unknown は、3 分までは教室。3 分より 1 ミリ秒長いと、検知エリア外", () => {
    for (const status of ["DETECTED", "UNKNOWN"] as const) {
      expect(view(status, LOCATION_EXPIRE_MS)).toEqual({
        kind: "room",
        room: "304",
      });
      expect(view(status, LOCATION_EXPIRE_MS + 1)).toEqual({
        kind: "out-of-area",
      });
    }
  });

  it("offline は、確認の時刻に関わらず、検知エリア外", () => {
    expect(view("OFFLINE", 0)).toEqual({ kind: "out-of-area" });
    expect(view("OFFLINE", 60 * MINUTE)).toEqual({ kind: "out-of-area" });
  });

  it("タグが未登録なら、期限切れでも、位置情報なし", () => {
    expect(view("DETECTED", 60 * MINUTE, null)).toEqual({ kind: "no-tag" });
  });
});

describe("機器の同期の本文(present。14-23)", () => {
  const base = { gatewayId: "school-pc-001", devices: [] };

  it("present は任意。付けない同期(古い中継)も、これまでどおり受ける", () => {
    expect(deviceSyncSchema.safeParse(base).success).toBe(true);
    expect(deviceSyncSchema.safeParse({ ...base, present: [] }).success).toBe(
      true,
    );
  });

  it("minor は 0〜65535 の整数、roomId は 1〜64 文字の文字。境目を確かめる", () => {
    const ok = (minor: unknown, roomId: unknown) =>
      deviceSyncSchema.safeParse({ ...base, present: [{ minor, roomId }] })
        .success;
    expect(ok(0, "304")).toBe(true);
    expect(ok(65535, "x".repeat(64))).toBe(true);
    expect(ok(-1, "304")).toBe(false);
    expect(ok(65536, "304")).toBe(false);
    expect(ok(1.5, "304")).toBe(false);
    expect(ok("12", "304")).toBe(false); // 文字の数は、拒否する
    expect(ok(12, "")).toBe(false);
    expect(ok(12, "x".repeat(65))).toBe(false);
    expect(ok(12, 304)).toBe(false);
    expect(ok(12, null)).toBe(false);
  });

  it("件数は 200 まで。知らない項目は、受け付けない", () => {
    const list = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ minor: i, roomId: "304" }));
    expect(MAX_SYNC_PRESENT).toBe(200);
    expect(
      deviceSyncSchema.safeParse({ ...base, present: list(200) }).success,
    ).toBe(true);
    expect(
      deviceSyncSchema.safeParse({ ...base, present: list(201) }).success,
    ).toBe(false);
    expect(
      deviceSyncSchema.safeParse({
        ...base,
        present: [{ minor: 1, roomId: "304", status: "detected" }],
      }).success,
    ).toBe(false);
    expect(deviceSyncSchema.safeParse({ ...base, present: "x" }).success).toBe(
      false,
    );
  });
});
