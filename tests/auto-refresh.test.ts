import { describe, expect, it } from "vitest";
import {
  AUTO_REFRESH_MS,
  IDLE_LIMIT_MS,
  inRefreshHours,
  shouldAutoRefresh,
} from "@/lib/domain/auto-refresh";

// 画面の自動更新の決まり (外部設計書 14-1 #12、14-22)。無料枠に収めるための 3 つの歯止め:
// 見えている間だけ / 操作がない状態が 10 分続いたら止める / 日本時間の 7:00〜20:00 だけ。
const jst = (time: string) => new Date(`2026-11-10T${time}+09:00`);

describe("更新の間隔", () => {
  it("先生一覧は 1 分、先生ホームは 5 分", () => {
    expect(AUTO_REFRESH_MS.teachers).toBe(60_000);
    expect(AUTO_REFRESH_MS.approvals).toBe(300_000);
    expect(IDLE_LIMIT_MS).toBe(600_000);
  });
});

describe("日本時間の 7:00〜20:00 だけ", () => {
  it("境目: 6:59:59 は止める。7:00:00 から動く。19:59:59 まで動く。20:00:00 は止める", () => {
    expect(inRefreshHours(jst("06:59:59"))).toBe(false);
    expect(inRefreshHours(jst("07:00:00"))).toBe(true);
    expect(inRefreshHours(jst("19:59:59"))).toBe(true);
    expect(inRefreshHours(jst("20:00:00"))).toBe(false);
  });

  it("夜中・深夜・早朝は止める。昼は動く", () => {
    for (const time of ["00:00:00", "03:30:00", "23:59:59"]) {
      expect(inRefreshHours(jst(time)), time).toBe(false);
    }
    expect(inRefreshHours(jst("12:00:00"))).toBe(true);
  });

  it("サーバーが UTC でも、日本時間で判定する(UTC の 22:00 は、日本の翌 7:00)", () => {
    expect(inRefreshHours(new Date("2026-11-09T22:00:00Z"))).toBe(true);
    expect(inRefreshHours(new Date("2026-11-09T21:59:59Z"))).toBe(false);
    expect(inRefreshHours(new Date("2026-11-10T11:00:00Z"))).toBe(false); // 日本の 20:00
  });
});

describe("shouldAutoRefresh(3 つの歯止めを、すべて満たすときだけ)", () => {
  const noon = jst("12:00:00");

  it("見えていて、操作から 10 分未満で、授業の時間帯なら、更新する", () => {
    expect(shouldAutoRefresh({ now: noon, visible: true, idleMs: 0 })).toBe(
      true,
    );
    expect(
      shouldAutoRefresh({
        now: noon,
        visible: true,
        idleMs: IDLE_LIMIT_MS - 1,
      }),
    ).toBe(true);
  });

  it("見えていない(別のタブ)なら、止める", () => {
    expect(shouldAutoRefresh({ now: noon, visible: false, idleMs: 0 })).toBe(
      false,
    );
  });

  it("操作がない状態が 10 分ちょうどになったら、止める(9 分 59.999 秒までは動く)", () => {
    expect(
      shouldAutoRefresh({ now: noon, visible: true, idleMs: IDLE_LIMIT_MS }),
    ).toBe(false);
    expect(
      shouldAutoRefresh({
        now: noon,
        visible: true,
        idleMs: IDLE_LIMIT_MS + 60_000,
      }),
    ).toBe(false);
  });

  it("授業の時間帯の外なら、止める(操作していても)", () => {
    expect(
      shouldAutoRefresh({ now: jst("20:00:00"), visible: true, idleMs: 0 }),
    ).toBe(false);
    expect(
      shouldAutoRefresh({ now: jst("06:00:00"), visible: true, idleMs: 0 }),
    ).toBe(false);
  });
});
