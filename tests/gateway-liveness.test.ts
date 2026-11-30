import { describe, expect, it } from "vitest";
import { teacherLocationView } from "@/lib/domain/gateway-event";
import {
  GATEWAY_STALE_MS,
  isGatewayStale,
} from "@/lib/domain/gateway-liveness";

// 中継 (ゲートウェイ) の生存の規則 (外部設計書 14-17 #19、14-12 の未決)。
const NOW = new Date("2026-11-30T10:00:00+09:00");
const ago = (ms: number) => new Date(NOW.getTime() - ms);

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

describe("teacherLocationView と中継の生存", () => {
  const at = (status: "DETECTED" | "UNKNOWN" | "OFFLINE") => ({
    status,
    roomName: "304",
  });

  it("中継が止まっているとき、位置があっても(detected・unknown・offline のどれでも)「確認できません」。検知エリア外とは言わない", () => {
    for (const status of ["DETECTED", "UNKNOWN", "OFFLINE"] as const) {
      expect(
        teacherLocationView({
          tagId: "12",
          location: at(status),
          gatewayStale: true,
        }),
      ).toEqual({ kind: "unavailable" });
    }
  });

  it("中継が止まっていても、タグが未登録なら、位置情報なしのまま", () => {
    expect(
      teacherLocationView({
        tagId: null,
        location: at("DETECTED"),
        gatewayStale: true,
      }),
    ).toEqual({ kind: "no-tag" });
  });

  it("中継が生きている(または、指定なし)ときは、これまでどおり", () => {
    expect(
      teacherLocationView({
        tagId: "12",
        location: at("DETECTED"),
        gatewayStale: false,
      }),
    ).toEqual({ kind: "room", room: "304" });
    expect(
      teacherLocationView({ tagId: "12", location: at("UNKNOWN") }),
    ).toEqual({ kind: "room", room: "304" });
  });
});
