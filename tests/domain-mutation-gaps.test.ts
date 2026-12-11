import { describe, expect, it } from "vitest";
import { nearestClosure } from "@/lib/domain/closures";
import { MESSAGES } from "@/lib/messages";
import {
  MY_CLASS_COOKIE_MAX_AGE,
  parseMyClassCookie,
} from "@/lib/domain/my-class";
import {
  ISSUE_FIELD,
  overlapMessage,
  parseApplyBatch,
  parseProxyBatch,
  pendingEntry,
  type BatchEntry,
} from "@/lib/domain/reservation-batch";
import {
  parseEntriesParam,
  parsePicks,
  picksToRuns,
  removeRun,
  wouldExceed,
  type Picks,
} from "@/lib/domain/room-picks";

// 変異テスト(2026-12-11)で、テストが壊れ方を見逃した所を、1 つずつ守る。
// 対象: room-picks、reservation-batch、my-class、closures。アプリのコードは変えていない。

const R1 = "5b0f2f3a-8a4e-4a39-8a5c-1e6a0a1d3b11";
const R2 = "7c1a3b4d-9b5f-4b4a-9b6d-2f7b1b2e4c22";
const D = "2026-12-14";

describe("room-picks: 並び・上限・外す操作", () => {
  it("同じ教室・同じ日の続かない枠は、枠の小さい順に別の件で出る", () => {
    const picks: Picks = { [`${R1}|${D}`]: [1, 2, 5, 6, 8] };
    expect(picksToRuns(picks).map((run) => run.slots)).toEqual([
      [1, 2],
      [5, 6],
      [8],
    ]);
  });

  it("上限いっぱいでも、いまある枠を外す操作は上限を超えない扱い(続いた枠を分けて 11 件になっても)", () => {
    // 1 件目は 1〜3 の続いた枠(1 件)。あと 9 日分の 1 枠で、合計 10 件。
    const picks: Picks = { [`${R1}|${D}`]: [1, 2, 3] };
    for (let day = 15; day <= 23; day += 1) {
      picks[`${R1}|2026-12-${day}`] = [1];
    }
    expect(picksToRuns(picks)).toHaveLength(10);
    // 真ん中の 2 を外すと、1 と 3 に分かれて 11 件になるが、外す操作は止めない
    expect(wouldExceed(picks, R1, D, 2)).toBe(false);
    // 新しく選ぶ(別の枠を足して 11 件目になる)ときは、超える
    expect(wouldExceed(picks, R1, D, 5)).toBe(true);
  });

  it("removeRun: 選んでいない教室・日付の件を外しても、何も増えない", () => {
    const picks: Picks = { [`${R2}|${D}`]: [3] };
    expect(removeRun(picks, { roomId: R1, date: D, slots: [1] })).toEqual(
      picks,
    );
  });

  it("removeRun は、ほかの教室・日付の選びを残す", () => {
    const picks: Picks = {
      [`${R1}|${D}`]: [1, 2],
      [`${R2}|${D}`]: [3],
    };
    expect(removeRun(picks, { roomId: R1, date: D, slots: [1, 2] })).toEqual({
      [`${R2}|${D}`]: [3],
    });
    expect(removeRun(picks, { roomId: R1, date: D, slots: [1] })).toEqual({
      [`${R1}|${D}`]: [2],
      [`${R2}|${D}`]: [3],
    });
  });
});

describe("room-picks: parsePicks(ブラウザの保存。書き換えられていても安全)", () => {
  it("null や数字・文字・配列の中身は、読み捨てて空にする(例外を出さない)", () => {
    expect(parsePicks("null")).toEqual({});
    expect(parsePicks("5")).toEqual({});
    expect(parsePicks('"x"')).toEqual({});
    expect(parsePicks("[1,2]")).toEqual({});
    expect(parsePicks('[["a","2026-12-14"]]')).toEqual({});
    expect(parsePicks("{")).toEqual({});
    expect(parsePicks("")).toEqual({});
    expect(parsePicks(null)).toEqual({});
  });

  it("枠が配列でない項目は、読み捨てる(数字でも例外を出さない)", () => {
    expect(parsePicks(JSON.stringify({ [`${R1}|${D}`]: 5 }))).toEqual({});
    expect(parsePicks(JSON.stringify({ [`${R1}|${D}`]: "12" }))).toEqual({});
    expect(parsePicks(JSON.stringify({ [`${R1}|${D}`]: { a: 1 } }))).toEqual(
      {},
    );
  });

  it("枠は 1〜8 の整数だけ残し、重なりを 1 つにして、小さい順にする", () => {
    const raw = JSON.stringify({
      [`${R1}|${D}`]: [5, 3, 8, 1, 2, 3, 0, 9, 1.5, "1", null, -1],
    });
    expect(parsePicks(raw)).toEqual({ [`${R1}|${D}`]: [1, 2, 3, 5, 8] });
  });

  it("1 と 8 の境目: 8 は残り、0 と 9 は捨てる", () => {
    expect(parsePicks(JSON.stringify({ [`${R1}|${D}`]: [8] }))).toEqual({
      [`${R1}|${D}`]: [8],
    });
    expect(parsePicks(JSON.stringify({ [`${R1}|${D}`]: [0, 9] }))).toEqual({});
  });
});

describe("room-picks: parseEntriesParam(URL の文字)", () => {
  it("2000 文字ちょうどまでは読み、2001 文字は読まない", () => {
    const head = `${R1}.${D}.12`;
    const pad = (n: number) => head + ",".repeat(n - head.length);
    expect(pad(2000)).toHaveLength(2000);
    expect(parseEntriesParam(pad(2000))).toEqual([
      { roomId: R1, date: D, slots: [1, 2] },
    ]);
    expect(parseEntriesParam(pad(2001))).toEqual([]);
  });

  it("undefined は空", () => {
    expect(parseEntriesParam(undefined)).toEqual([]);
  });

  it("形の違う件は読み捨てる(4 つに分かれるもの、教室の ID が不正、枠が 1〜8 以外)", () => {
    expect(parseEntriesParam(`${R1}.${D}.1.extra`)).toEqual([]);
    expect(parseEntriesParam(`bad id!.${D}.1`)).toEqual([]);
    expect(parseEntriesParam(`${R1}.${D}.19`)).toEqual([]);
    expect(parseEntriesParam(`${R1}.${D}.91`)).toEqual([]);
    expect(parseEntriesParam(`${R1}.${D}.0`)).toEqual([]);
    expect(parseEntriesParam(`${R1}.${D}.123456789`)).toEqual([]);
    // 正しい件は、間に不正があっても読む
    expect(parseEntriesParam(`${R1}.${D}.19,${R2}.${D}.3`)).toEqual([
      { roomId: R2, date: D, slots: [3] },
    ]);
  });
});

describe("reservation-batch: 読み取りの失敗と、入力欄の判定", () => {
  const entryBody = {
    date: "2026-12-16",
    slots: ["1"],
    purpose: "就活",
    note: "",
  };

  it("undefined や数字は読めない(例外を出さない)", () => {
    expect(parseApplyBatch(undefined)).toBeNull();
    expect(parseApplyBatch(5)).toBeNull();
    expect(parseProxyBatch(undefined)).toBeNull();
    expect(parseProxyBatch({})).toBeNull();
  });

  it("代理入力: 件にも全体にも教室がないときは、読めない", () => {
    expect(parseProxyBatch({ entries: [entryBody] })).toBeNull();
    expect(parseApplyBatch({ entries: [entryBody] })).toBeNull();
    expect(
      parseProxyBatch({ roomId: R1, entries: [entryBody] })?.entries[0].roomId,
    ).toBe(R1);
  });

  it("overlapMessage は、1 から数えた番号で文を作る", () => {
    expect(overlapMessage(0, 1)).toBe(MESSAGES.ME112(1, 2));
    expect(overlapMessage(2, 4)).toBe(MESSAGES.ME112(3, 5));
  });

  it("ISSUE_FIELD: 日付・枠・用途・備考・教室の項目に振り分ける", () => {
    expect(ISSUE_FIELD).toMatchObject({
      ME101: "date",
      ME102: "date",
      ME103: "date",
      ME104: "slots",
      ME105: "slots",
      ME106: "slots",
      ME107: "purpose",
      ME108: "note",
      ME109: "room",
      ME111: "note",
      ME112: "slots",
    });
  });

  const staged = (slots: number[]): BatchEntry => ({
    roomId: R1,
    date: D,
    slots: slots as BatchEntry["slots"],
    purpose: "自習",
    note: "",
  });
  const input = (slots: number[], over = {}) => ({
    roomId: R1,
    date: D,
    slots,
    purpose: "",
    note: "",
    ...over,
  });

  it("pendingEntry: 一覧があっても、枠が空なら null(例外を出さない)", () => {
    expect(pendingEntry([staged([1, 2])], input([]))).toBeNull();
  });

  it("pendingEntry: 枠の数や中身が違えば、いまの 1 件として数える", () => {
    // 同じ枠: 数えない
    expect(pendingEntry([staged([1, 2])], input([1, 2]))).toBeNull();
    // 枠が増えた(前の枠は含まれる): 数える
    expect(pendingEntry([staged([1])], input([1, 2]))?.slots).toEqual([1, 2]);
    // 同じ数で中身が違う(一部だけ同じ): 数える
    expect(pendingEntry([staged([1, 2])], input([1, 3]))?.slots).toEqual([
      1, 3,
    ]);
    // 全部違う: 数える
    expect(pendingEntry([staged([1, 2])], input([3, 4]))?.slots).toEqual([
      3, 4,
    ]);
  });
});

describe("my-class・closures", () => {
  it("cookie の有効期間は 1 年(秒)", () => {
    expect(MY_CLASS_COOKIE_MAX_AGE).toBe(31_536_000);
  });

  it("cookie の値は、41 文字の形だけ読む", () => {
    expect(parseMyClassCookie(`${R1}.2026`)).toEqual({
      classId: R1,
      fiscalYear: 2026,
    });
    expect(parseMyClassCookie(`${R1}.2026${"x".repeat(30)}`)).toBeNull();
  });

  it("休み・行事: 始まりも終わりも同じときは、名前を数字の大きさで並べる(2 が 10 より前)", () => {
    const closures = [
      { startDate: "2026-12-28", endDate: null, name: "行事10" },
      { startDate: "2026-12-28", endDate: null, name: "行事2" },
    ];
    expect(nearestClosure("2026-12-20", closures)?.name).toBe("行事2");
  });
});
