import { describe, expect, it } from "vitest";
import {
  pinnedOnly,
  MAX_PINNED_TEACHERS,
  parsePins,
  pinnedFirst,
  togglePin,
} from "@/lib/domain/teacher-pins";

const ids = (count: number) => Array.from({ length: count }, (_, i) => `t${i}`);

describe("先生一覧の「上に固定」(S05)", () => {
  it("保存がなければ、何も固定していない", () => {
    expect(parsePins(null)).toEqual([]);
  });

  it.each([
    ["JSON でない", "abc"],
    ["空の文字", ""],
    ["オブジェクト", '{"a":1}'],
    ["文字だけ", '"t1"'],
    ["数", "3"],
    ["null", "null"],
  ])("保存の中身が %s なら、何も固定していない扱いにする", (_label, raw) => {
    expect(parsePins(raw)).toEqual([]);
  });

  it("文字でないもの、空の文字、長すぎる文字、重なりは捨てる", () => {
    const raw = JSON.stringify([
      "a",
      1,
      null,
      {},
      ["b"],
      "",
      "x".repeat(65),
      "y".repeat(64),
      "a",
    ]);
    expect(parsePins(raw)).toEqual(["a", "y".repeat(64)]);
  });

  it("読み込むのは、上限の人数まで(古いものから落ちる)", () => {
    const all = ids(MAX_PINNED_TEACHERS + 1);
    expect(parsePins(JSON.stringify(all))).toEqual(all.slice(1));
  });

  it("固定していなければ足し、していれば外す。渡した一覧は変えない", () => {
    const pins = ["a"];
    expect(togglePin(pins, "b")).toEqual(["a", "b"]);
    expect(togglePin(pins, "a")).toEqual([]);
    expect(pins).toEqual(["a"]);
  });

  it("上限まで固定しているときに足すと、いちばん古いものが外れる", () => {
    const next = togglePin(ids(MAX_PINNED_TEACHERS), "new");
    expect(next).toHaveLength(MAX_PINNED_TEACHERS);
    expect(next[0]).toBe("t1");
    expect(next.at(-1)).toBe("new");
  });

  const rows = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
  const order = (pins: string[]) =>
    pinnedFirst(rows, pins).map((row) => row.id);

  it("固定がなければ、元の順(表記の順)のまま", () => {
    expect(order([])).toEqual(["a", "b", "c", "d"]);
  });

  it("固定した先生を上に。固定した中も、残りも、元の順(押した順ではない)", () => {
    expect(order(["d", "b"])).toEqual(["b", "d", "a", "c"]);
  });

  it("いない先生の番号(削除・絞り込みで出ていない)があっても、人は増えも減りもしない", () => {
    expect(order(["zzz", "c"])).toEqual(["c", "a", "b", "d"]);
    expect(rows.map((row) => row.id)).toEqual(["a", "b", "c", "d"]);
  });

  const only = (pins: string[]) => pinnedOnly(rows, pins).map((row) => row.id);

  it("ホーム用: 固定した先生だけ、元の順(表記の順)で。押した順ではない", () => {
    expect(only(["d", "b"])).toEqual(["b", "d"]);
    expect(only(["b", "d"])).toEqual(["b", "d"]);
  });

  it("ホーム用: 固定がなければ空。いない先生の番号は無視する", () => {
    expect(only([])).toEqual([]);
    expect(only(["zzz"])).toEqual([]);
    expect(only(["zzz", "c"])).toEqual(["c"]);
    expect(rows).toHaveLength(4);
  });
});
