import { describe, expect, it } from "vitest";
import {
  entriesParam,
  parseEntriesParam,
  parsePicks,
  pickKey,
  picksToRuns,
  resolveRuns,
  prunePicks,
  removeRun,
  runCount,
  serializePicks,
  slotRuns,
  togglePick,
  wouldExceed,
  type Picks,
} from "@/lib/domain/room-picks";
import { sparseStatuses, statusesOf } from "@/lib/domain/room-window";
import { ALL_FREE } from "@/lib/domain/room-status";

// S04 で選んだ枠 (教室と日付をまたぐ) と、S06・S12 に渡す URL の文字。

const R1 = "5b0f2f3a-8a4e-4a39-8a5c-1e6a0a1d3b11";
const R2 = "7c1a3b4d-9b5f-4b4a-9b6d-2f7b1b2e4c22";

describe("slotRuns: 続いた枠のまとまり", () => {
  it("続いた枠は 1 まとまり、離れたら別。小さい順・重ならない", () => {
    expect(slotRuns([1, 2, 3])).toEqual([[1, 2, 3]]);
    expect(slotRuns([4, 1, 2, 7])).toEqual([[1, 2], [4], [7]]);
    expect(slotRuns([2, 2, 1])).toEqual([[1, 2]]);
    expect(slotRuns([])).toEqual([]);
    expect(slotRuns([8, 1])).toEqual([[1], [8]]);
  });
});

describe("togglePick", () => {
  it("入れる・外す。小さい順。空になった組は消す。元は変えない", () => {
    const empty: Picks = {};
    const a = togglePick(empty, R1, "2026-12-14", 3);
    const b = togglePick(a, R1, "2026-12-14", 1);
    expect(b[pickKey(R1, "2026-12-14")]).toEqual([1, 3]);
    const c = togglePick(b, R1, "2026-12-14", 3);
    const d = togglePick(c, R1, "2026-12-14", 1);
    expect(d).toEqual({});
    expect(empty).toEqual({});
    expect(a[pickKey(R1, "2026-12-14")]).toEqual([3]);
  });

  it("教室と日付が違えば、別の組。日付を変えても、前の組は消えない", () => {
    let picks: Picks = {};
    picks = togglePick(picks, R1, "2026-12-14", 1);
    picks = togglePick(picks, R1, "2026-12-16", 3);
    picks = togglePick(picks, R2, "2026-12-14", 1);
    expect(Object.keys(picks)).toHaveLength(3);
  });
});

describe("picksToRuns: 続いた枠ごとの件", () => {
  it("日付の順、同じ日は教室の順。続いていない枠は別の件(1 限と 4 限は 2 件)", () => {
    let picks: Picks = {};
    picks = togglePick(picks, R2, "2026-12-14", 2);
    picks = togglePick(picks, R1, "2026-12-16", 3);
    picks = togglePick(picks, R1, "2026-12-16", 4);
    picks = togglePick(picks, R1, "2026-12-14", 4);
    picks = togglePick(picks, R1, "2026-12-14", 1);
    const runs = picksToRuns(picks);
    expect(
      runs.map((r) => [r.roomId === R1 ? "R1" : "R2", r.date, r.slots]),
    ).toEqual([
      ["R1", "2026-12-14", [1]],
      ["R1", "2026-12-14", [4]],
      ["R2", "2026-12-14", [2]],
      ["R1", "2026-12-16", [3, 4]],
    ]);
    expect(runCount(picks)).toBe(4);
  });
});

describe("wouldExceed: 件の上限 (10)", () => {
  const build = (n: number): Picks => {
    let picks: Picks = {};
    for (let i = 0; i < n; i += 1) {
      picks = togglePick(
        picks,
        R1,
        `2026-12-${String(14 + i).padStart(2, "0")}`,
        1,
      );
    }
    return picks;
  };

  it("10 件ちょうどまでは選べて、11 件目になる選び方は止める", () => {
    expect(wouldExceed(build(9), R1, "2026-12-30", 1)).toBe(false);
    expect(wouldExceed(build(10), R1, "2026-12-30", 1)).toBe(true);
  });

  it("すでにある件の隣の枠を足しても、件は増えない(続くので 1 件のまま)", () => {
    expect(wouldExceed(build(10), R1, "2026-12-14", 2)).toBe(false);
  });

  it("真ん中の枠を外すと件が 2 つに分かれて 11 件になるときも、外す操作は許す", () => {
    // 9 件 + 1 つの組の 1・2・3 限(1 件)= 10 件。2 限を外すと 1 限と 3 限の 2 件になり、11 件
    let picks = build(9);
    for (const slot of [1, 2, 3] as const) {
      picks = togglePick(picks, R2, "2026-12-14", slot);
    }
    expect(runCount(picks)).toBe(10);
    expect(wouldExceed(picks, R2, "2026-12-14", 2)).toBe(false);
  });

  it("離れた枠を足すと件が増える。外す操作は、上限でも許す", () => {
    expect(wouldExceed(build(10), R1, "2026-12-14", 4)).toBe(true);
    expect(wouldExceed(build(10), R1, "2026-12-14", 1)).toBe(false);
  });
});

describe("prunePicks / removeRun", () => {
  it("申請できる範囲の外の日付は、外す(範囲の端は残す)", () => {
    let picks: Picks = {};
    for (const d of ["2026-12-09", "2026-12-10", "2027-01-09", "2027-01-10"]) {
      picks = togglePick(picks, R1, d, 1);
    }
    expect(Object.keys(prunePicks(picks, "2026-12-10", "2027-01-09"))).toEqual([
      pickKey(R1, "2026-12-10"),
      pickKey(R1, "2027-01-09"),
    ]);
  });

  it("1 件(続いた枠)だけを外す。同じ組のほかの枠は残る", () => {
    let picks: Picks = {};
    for (const s of [1, 2, 4] as const)
      picks = togglePick(picks, R1, "2026-12-14", s);
    const next = removeRun(picks, {
      roomId: R1,
      date: "2026-12-14",
      slots: [1, 2],
    });
    expect(next[pickKey(R1, "2026-12-14")]).toEqual([4]);
    const none = removeRun(next, {
      roomId: R1,
      date: "2026-12-14",
      slots: [4],
    });
    expect(none).toEqual({});
  });
});

describe("parsePicks: ブラウザの保存を読む", () => {
  it("書き出した形は、そのまま読める", () => {
    let picks: Picks = {};
    picks = togglePick(picks, R1, "2026-12-14", 1);
    picks = togglePick(picks, R2, "2026-12-16", 4);
    expect(parsePicks(serializePicks(picks))).toEqual(picks);
  });

  it("壊れた・書き換えられた保存は、空か、安全な部分だけにする", () => {
    expect(parsePicks(null)).toEqual({});
    expect(parsePicks("")).toEqual({});
    expect(parsePicks("{")).toEqual({});
    expect(parsePicks("[1,2]")).toEqual({});
    expect(parsePicks('"x"')).toEqual({});
    expect(
      parsePicks(
        JSON.stringify({
          [pickKey(R1, "2026-12-14")]: [1, "2", 9, 0, 1.5, 3, 3],
          [pickKey(R1, "2026-13-14")]: [1],
          [pickKey("a.b", "2026-12-14")]: [1],
          "x|2026-12-14|y": [1],
          noseparator: [1],
          [pickKey(R2, "2026-12-14")]: "x",
          [pickKey(R2, "2026-12-15")]: [],
        }),
      ),
    ).toEqual({ [pickKey(R1, "2026-12-14")]: [1, 3] });
  });
});

describe("entriesParam / parseEntriesParam: S06・S12 に渡す URL の文字", () => {
  it("書いた形を、そのまま読める", () => {
    const runs = [
      { roomId: R1, date: "2026-12-14", slots: [1, 2] as never },
      { roomId: R2, date: "2026-12-16", slots: [4] as never },
    ];
    const text = entriesParam(runs);
    expect(text).toBe(`${R1}.2026-12-14.12,${R2}.2026-12-16.4`);
    expect(parseEntriesParam(text)).toEqual(runs);
  });

  it("続いていない枠は、続いた枠ごとの別の件に分ける", () => {
    expect(
      parseEntriesParam(`${R1}.2026-12-14.1245`).map((r) => r.slots),
    ).toEqual([
      [1, 2],
      [4, 5],
    ]);
  });

  it("形が違う件は読み捨てる(教室の形、日付、枠の数字、区切りの数)", () => {
    const good = `${R1}.2026-12-14.1`;
    for (const bad of [
      `a.b.2026-12-14.1`,
      `${R1}.2026-13-14.1`,
      `${R1}.2026-12-14.0`,
      `${R1}.2026-12-14.9`,
      `${R1}.2026-12-14.`,
      `${R1}.2026-12-14`,
      `${R1}.2026-12-14.1.x`,
      `${R1}|2026-12-14.1`,
      `<script>.2026-12-14.1`,
    ]) {
      expect(parseEntriesParam(`${bad},${good}`), bad).toHaveLength(1);
    }
    expect(parseEntriesParam(undefined)).toEqual([]);
    expect(parseEntriesParam("")).toEqual([]);
    expect(parseEntriesParam("x".repeat(2001))).toEqual([]);
  });

  it("同じ教室・同じ日の枠が重ねて渡されても、1 つにまとめる(重なる 2 件は作らない)。隣り合えば 1 件", () => {
    expect(
      parseEntriesParam(`${R1}.2026-12-14.1,${R1}.2026-12-14.1`).map(
        (r) => r.slots,
      ),
    ).toEqual([[1]]);
    expect(
      parseEntriesParam(`${R1}.2026-12-14.12,${R1}.2026-12-14.23`).map(
        (r) => r.slots,
      ),
    ).toEqual([[1, 2, 3]]);
    // 教室や日付が違えば、別
    expect(
      parseEntriesParam(`${R1}.2026-12-14.1,${R2}.2026-12-14.1`),
    ).toHaveLength(2);
  });

  it("10 件までに切る", () => {
    const text = Array.from(
      { length: 12 },
      (_, i) => `${R1}.2026-12-${String(14 + i).padStart(2, "0")}.1`,
    ).join(",");
    expect(parseEntriesParam(text)).toHaveLength(10);
  });
});

describe("room-window: 空きでない枠だけを持つ", () => {
  const busy = {
    ...ALL_FREE,
    3: { kind: "lesson" as const, className: "A" },
    5: { kind: "pending" as const },
  };

  it("sparseStatuses は空きを落とす。statusesOf で全部に戻る", () => {
    const sparse = sparseStatuses(busy);
    expect(Object.keys(sparse)).toEqual(["3", "5"]);
    const windows = { [R1]: { "2026-12-14": sparse } };
    expect(statusesOf(windows, R1, "2026-12-14", "2026-12-10")).toEqual(busy);
    // その日の記録がなければ、全部空き
    expect(statusesOf(windows, R1, "2026-12-15", "2026-12-10")).toEqual(
      ALL_FREE,
    );
  });

  it("範囲の外の日、教室なし、読んでいない教室は null", () => {
    const windows = { [R1]: {} };
    expect(statusesOf(windows, R1, "2026-12-09", "2026-12-10")).toBeNull();
    expect(statusesOf(windows, R1, "2027-01-10", "2026-12-10")).toBeNull();
    expect(statusesOf(windows, R1, "2027-01-09", "2026-12-10")).toEqual(
      ALL_FREE,
    );
    expect(statusesOf(windows, "", "2026-12-14", "2026-12-10")).toBeNull();
    expect(statusesOf(windows, R2, "2026-12-14", "2026-12-10")).toBeNull();
    expect(statusesOf(null, R1, "2026-12-14", "2026-12-10")).toBeNull();
  });
});

describe("resolveRuns: URL の件を使う前の整理", () => {
  const run = (roomId: string, date: string, ...slots: number[]) => ({
    roomId,
    date,
    slots: slots as never,
  });
  const keepAll = (r: { slots: number[] }) => r.slots as never;

  it("ない教室の件は捨てる(その枠の数は、外した数に入る)。ある教室の件は残る", () => {
    const result = resolveRuns(
      [run(R1, "2026-12-14", 1, 2), run(R2, "2026-12-14", 3)],
      new Set([R1]),
      keepAll,
    );
    expect(result.queue).toEqual([run(R1, "2026-12-14", 1, 2)]);
    expect(result.dropped).toBe(1);
  });

  it("選べなくなった枠は外す。枠が 1 つも残らない件は捨てる。外した数を数える", () => {
    const result = resolveRuns(
      [run(R1, "2026-12-14", 1, 2, 3), run(R1, "2026-12-15", 4)],
      new Set([R1]),
      (r) => (r.date === "2026-12-14" ? ([1] as never) : ([] as never)),
    );
    expect(result.queue).toEqual([run(R1, "2026-12-14", 1)]);
    expect(result.dropped).toBe(3);
  });

  it("何も外さなければ、そのまま。外した数は 0", () => {
    const runs = [run(R1, "2026-12-14", 1)];
    expect(resolveRuns(runs, new Set([R1]), keepAll)).toEqual({
      queue: runs,
      dropped: 0,
    });
    expect(resolveRuns([], new Set([R1]), keepAll)).toEqual({
      queue: [],
      dropped: 0,
    });
  });
});
