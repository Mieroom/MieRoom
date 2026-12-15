import { describe, expect, it } from "vitest";
import {
  MY_CLASS_COOKIE,
  myClassCookieValue,
  parseMyClassCookie,
  pickMyClass,
} from "@/lib/domain/my-class";

// 自分のクラスの cookie (外部設計書 R6-1。2026-12-10)。サーバーが最初の読み込みで読んで、先頭のクラスが
// 一瞬出ることを防ぐ。cookie は手で書き換えられるので、形・年度・クラスの有無を、サーバーで確かめる。

const A = "00000000-0000-4000-8000-000000000010";
const B = "00000000-0000-4000-8000-0000000000ab";
const classes = [{ id: A }, { id: B }];

describe("cookie の値", () => {
  it("クラスの ID と年度を、「ID.年度」で書き、そのまま読み戻せる", () => {
    expect(myClassCookieValue(A, 2026)).toBe(`${A}.2026`);
    expect(parseMyClassCookie(`${A}.2026`)).toEqual({
      classId: A,
      fiscalYear: 2026,
    });
    expect(MY_CLASS_COOKIE).toBe("mieroom.myClass");
  });

  it("形が違うものは、選んでいないのと同じ(null)", () => {
    for (const raw of [
      undefined,
      null,
      "",
      "abc",
      A,
      `${A}.`,
      `${A}.26`,
      `${A}.20266`,
      `${A}.2026 `,
      ` ${A}.2026`,
      `${A}.2026;x=1`,
      `${A}.2026\n`,
      `x${A}.2026`,
      `${A.slice(1)}.2026`,
      `${A.replace(/0/g, "g")}.2026`,
      `'; DROP TABLE classes;--.2026`,
      `${"a".repeat(100)}.2026`,
    ]) {
      expect(parseMyClassCookie(raw), String(raw)).toBeNull();
    }
  });

  it("大文字の ID は、小文字にそろえて読む", () => {
    expect(parseMyClassCookie(`${B.toUpperCase()}.2026`)?.classId).toBe(B);
  });
});

describe("pickMyClass: 使えるクラスだけ選ぶ", () => {
  it("今日の年度で選んだ、表示できるクラスなら、その ID", () => {
    expect(pickMyClass(`${A}.2026`, classes, 2026)).toBe(A);
    expect(pickMyClass(`${B}.2026`, classes, 2026)).toBe(B);
    expect(pickMyClass(`${B.toUpperCase()}.2026`, classes, 2026)).toBe(B);
  });

  it("年度が替わっていたら使わない(年度の境目: 2026 年度に選んだものは、2027 年度では null)", () => {
    expect(pickMyClass(`${A}.2026`, classes, 2027)).toBeNull();
    expect(pickMyClass(`${A}.2027`, classes, 2026)).toBeNull();
  });

  it("いま表示できるクラスにないもの(消えた・別の年度のクラス)は使わない", () => {
    const other = "00000000-0000-4000-8000-0000000000ff";
    expect(pickMyClass(`${other}.2026`, classes, 2026)).toBeNull();
    expect(pickMyClass(`${A}.2026`, [], 2026)).toBeNull();
  });

  it("cookie がない・壊れているときは null", () => {
    expect(pickMyClass(undefined, classes, 2026)).toBeNull();
    expect(pickMyClass("garbage", classes, 2026)).toBeNull();
  });

  it("返すのは、一覧の側の ID(cookie の文字ではない)", () => {
    expect(pickMyClass(`${B.toUpperCase()}.2026`, classes, 2026)).toBe(
      classes[1].id,
    );
  });
});
