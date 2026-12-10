import { describe, expect, it } from "vitest";
import {
  scrollLeftForToday,
  type ScrollMeasure,
} from "@/lib/domain/scroll-to-today";

// 時間割の月の表を開いたとき、今日の列を、固定列のすぐ右に置く横スクロールの位置 (2026-12-10)。

const base: ScrollMeasure = {
  scrollLeft: 0,
  clientWidth: 360,
  scrollWidth: 900,
  boxLeft: 16,
  cellLeft: 16 + 84 + 96 * 5, // 固定列(84px)の右に、4 日ぶんの列(各 96px)を飛ばした 5 つ目
  stickyWidth: 84,
};

describe("scrollLeftForToday", () => {
  it("今日の列を、固定列のすぐ右に置く(今日の左の列を、左へ押し出す)", () => {
    // 今日の列は、枠の左から 84 + 480 の位置。固定列の分(84)を引いた 480 だけ、ずらす
    expect(scrollLeftForToday(base)).toBe(480);
  });

  it("今日がもう固定列のすぐ右にあれば、ずらさない(0 のまま)", () => {
    expect(scrollLeftForToday({ ...base, cellLeft: 16 + 84 })).toBe(0);
  });

  it("すでに横にずれているときは、そこからの差を足す", () => {
    // いま 200 ずれていて、今日の列が枠の左から 84 + 100 の位置 → さらに 100
    expect(
      scrollLeftForToday({ ...base, scrollLeft: 200, cellLeft: 16 + 84 + 100 }),
    ).toBe(300);
  });

  it("固定していない(PC の広い画面)ときは、固定列の分を引かない", () => {
    expect(
      scrollLeftForToday({ ...base, stickyWidth: 0, scrollWidth: 1200 }),
    ).toBe(564);
  });

  it("端を超えない: 月の終わりの日は、右端まで(今日が左端にならなくてもよい)", () => {
    // 動かせるのは 900 - 360 = 540 まで
    expect(scrollLeftForToday({ ...base, cellLeft: 16 + 84 + 800 })).toBe(540);
  });

  it("左へ戻る値は 0 にする(今日の列が、固定列より左に隠れていても、負にしない)", () => {
    expect(
      scrollLeftForToday({ ...base, scrollLeft: 0, cellLeft: 16 + 10 }),
    ).toBe(0);
  });

  it("中身が枠に収まるとき(横にずらせない)は、null(何もしない)", () => {
    expect(scrollLeftForToday({ ...base, scrollWidth: 360 })).toBeNull();
    expect(scrollLeftForToday({ ...base, scrollWidth: 300 })).toBeNull();
  });

  it("ずらせるのが 1px だけでも、ずらす(境目: 中身が枠より 1px 広い)", () => {
    expect(
      scrollLeftForToday({ ...base, scrollWidth: 361, cellLeft: 16 + 84 + 50 }),
    ).toBe(1);
  });

  it("小数の位置は、四捨五入した整数", () => {
    expect(scrollLeftForToday({ ...base, cellLeft: 16 + 84 + 100.6 })).toBe(
      101,
    );
    expect(scrollLeftForToday({ ...base, cellLeft: 16 + 84 + 100.4 })).toBe(
      100,
    );
  });

  it("枠が画面の左に寄っていない(枠の左が 0 でない)ときも、枠の左からの差で決まる", () => {
    const shifted = {
      ...base,
      boxLeft: 100,
      cellLeft: 100 + 84 + 300,
    };
    expect(scrollLeftForToday(shifted)).toBe(300);
  });
});
