import { describe, expect, it } from "vitest";
import {
  MAX_RESERVATION_ENTRIES,
  canAddToList,
  canGoNext,
  currentEntry,
  pendingEntry,
  entriesToSend,
  removeEntry,
  submitButtonLabel,
  overlapMessage,
  overlappingEntries,
  parseApplyBatch,
  parseProxyBatch,
  withEntryPrefix,
  type BatchEntry,
} from "@/lib/domain/reservation-batch";

// 予約をまとめて申請する (2026-12-10): 本文の読み取りと、同じ日の枠の重なり。

const ROOM = "5b0f2f3a-8a4e-4a39-8a5c-1e6a0a1d3b11";
const entry = (over: Record<string, unknown> = {}) => ({
  date: "2026-12-16",
  slots: ["1", "2"],
  purpose: "就活",
  note: "",
  ...over,
});

describe("parseApplyBatch", () => {
  it("古い形(日付 1 つ)は、1 件の申請として読む。枠は小さい順で、重ならない", () => {
    expect(
      parseApplyBatch({ roomId: ROOM, ...entry({ slots: ["6", "5", "5"] }) }),
    ).toEqual({
      entries: [
        {
          roomId: ROOM,
          date: "2026-12-16",
          slots: [5, 6],
          purpose: "就活",
          note: "",
        },
      ],
    });
  });

  it("新しい形(entries)は、件の並びのまま読む。前後の空白は取る", () => {
    const batch = parseApplyBatch({
      roomId: ROOM,
      entries: [
        entry({ date: "2026-12-10", slots: ["1"], purpose: " 就活 " }),
        entry({
          date: "2026-12-10",
          slots: ["4"],
          purpose: "自習",
          note: " メモ ",
        }),
        entry({ date: "2026-12-15", slots: ["4", "3"] }),
      ],
    });
    expect(batch?.entries).toEqual([
      {
        roomId: ROOM,
        date: "2026-12-10",
        slots: [1],
        purpose: "就活",
        note: "",
      },
      {
        roomId: ROOM,
        date: "2026-12-10",
        slots: [4],
        purpose: "自習",
        note: "メモ",
      },
      {
        roomId: ROOM,
        date: "2026-12-15",
        slots: [3, 4],
        purpose: "就活",
        note: "",
      },
    ]);
  });

  it("件数: 1〜10 件。0 件と 11 件は、読めない(null)", () => {
    const many = (n: number) => ({
      roomId: ROOM,
      entries: Array.from({ length: n }, () => entry()),
    });
    expect(MAX_RESERVATION_ENTRIES).toBe(10);
    expect(parseApplyBatch(many(1))?.entries).toHaveLength(1);
    expect(parseApplyBatch(many(10))?.entries).toHaveLength(10);
    expect(parseApplyBatch(many(0))).toBeNull();
    expect(parseApplyBatch(many(11))).toBeNull();
  });

  it("形が違うものは、読めない(null): 日付の形、枠の範囲、文字の長さ、型", () => {
    const base = { roomId: ROOM, entries: [entry()] };
    expect(parseApplyBatch(base)).not.toBeNull();
    for (const bad of [
      { ...base, entries: [entry({ date: "2026-13-40" })] },
      { ...base, entries: [entry({ date: "2026/12/16" })] },
      { ...base, entries: [entry({ slots: ["0"] })] },
      { ...base, entries: [entry({ slots: ["9"] })] },
      { ...base, entries: [entry({ slots: Array(9).fill("1") })] },
      { ...base, entries: [entry({ purpose: "x".repeat(21) })] },
      { ...base, entries: [entry({ note: "x".repeat(2001) })] },
      { ...base, entries: [{ date: "2026-12-16" }] },
      { ...base, entries: "x" },
      { ...base, entries: [null] },
      { roomId: 1, entries: [entry()] },
      { entries: [entry()] },
      { roomId: "x".repeat(65), entries: [entry()] },
      null,
      "x",
      42,
      [],
    ]) {
      expect(parseApplyBatch(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it("entries がある本文では、古い形の項目は使わない(date だけ・枠だけを足しても、件は増えない)", () => {
    const batch = parseApplyBatch({
      roomId: ROOM,
      date: "2026-12-30",
      slots: ["8"],
      entries: [entry({ date: "2026-12-10" })],
    });
    expect(batch?.entries).toHaveLength(1);
    expect(batch?.entries[0].date).toBe("2026-12-10");
  });

  it("申請者・状態・代理の印は、読み取りの結果に出てこない", () => {
    const batch = parseApplyBatch({
      roomId: ROOM,
      applicantId: "x",
      status: "APPROVED",
      proxy: true,
      entries: [
        { ...entry(), status: "APPROVED", proxy: true, applicantId: "x" },
      ],
    });
    expect(JSON.stringify(batch)).not.toMatch(/APPROVED|applicantId|proxy/);
  });
});

describe("parseProxyBatch", () => {
  it("依頼者は、全部の件で共通。古い形も読める", () => {
    expect(
      parseProxyBatch({
        roomId: ROOM,
        requesterName: "山田",
        entries: [entry(), entry({ date: "2026-12-17" })],
      }),
    ).toMatchObject({ requesterName: "山田", entries: [{}, {}] });
    expect(
      parseProxyBatch({ roomId: ROOM, ...entry(), requesterId: "stu-1" }),
    ).toMatchObject({
      requesterId: "stu-1",
      entries: [{ date: "2026-12-16" }],
    });
  });

  it("依頼者の長さが多すぎるときは、読めない。件数の上限も同じ", () => {
    expect(
      parseProxyBatch({
        roomId: ROOM,
        requesterName: "x".repeat(201),
        entries: [entry()],
      }),
    ).toBeNull();
    expect(
      parseProxyBatch({
        roomId: ROOM,
        entries: Array.from({ length: 11 }, () => entry()),
      }),
    ).toBeNull();
  });
});

describe("overlappingEntries (同じ日で、枠が重なる 2 件)", () => {
  const e = (date: string, ...slots: number[]): BatchEntry => ({
    roomId: "r1",
    date,
    slots: slots as BatchEntry["slots"],
    purpose: "自習",
    note: "",
  });

  it("同じ教室・同じ日で、1 つでも同じ枠があれば、重なり(小さい番号が先)", () => {
    expect(
      overlappingEntries([e("2026-12-10", 1, 2), e("2026-12-10", 2, 3)]),
    ).toEqual([[0, 1]]);
  });

  it("教室が違えば、同じ日・同じ枠でも、重ならない(別の教室を同じ時間に、は、よい)", () => {
    expect(
      overlappingEntries([
        e("2026-12-10", 1),
        { ...e("2026-12-10", 1), roomId: "r2" },
      ]),
    ).toEqual([]);
    expect(
      overlappingEntries([
        { ...e("2026-12-10", 1), roomId: "r2" },
        e("2026-12-10", 1),
        { ...e("2026-12-10", 1), roomId: "r2" },
      ]),
    ).toEqual([[0, 2]]);
  });

  it("違う日、または、同じ日でも枠が別なら、重ならない(同じ日に別の用途で 1限と4限は、よい)", () => {
    expect(
      overlappingEntries([e("2026-12-10", 1), e("2026-12-10", 4)]),
    ).toEqual([]);
    expect(
      overlappingEntries([e("2026-12-10", 1), e("2026-12-11", 1)]),
    ).toEqual([]);
  });

  it("3 件以上でも、重なる組を全部出す", () => {
    expect(
      overlappingEntries([
        e("2026-12-10", 1),
        e("2026-12-10", 1),
        e("2026-12-10", 1, 2),
        e("2026-12-11", 1),
      ]),
    ).toEqual([
      [0, 1],
      [0, 2],
      [1, 2],
    ]);
    expect(overlappingEntries([])).toEqual([]);
  });
});

describe("文面", () => {
  it("2 件以上のときだけ、「N件目(日付): 」を前に付ける。1 件だけなら、そのまま", () => {
    expect(
      withEntryPrefix("使えません。", 1, 3, "2026-12-10", "2026-12-09"),
    ).toBe("2件目(12/10(木)): 使えません。");
    expect(
      withEntryPrefix("使えません。", 0, 1, "2026-12-10", "2026-12-09"),
    ).toBe("使えません。");
  });

  it("重なりの文は、1 から数えた番号で、どちらも出す", () => {
    expect(overlapMessage(0, 2)).toContain("1件目と3件目");
  });

  it("今年でない日付は、年も出る", () => {
    expect(withEntryPrefix("x", 0, 2, "2027-01-04", "2026-12-30")).toBe(
      "1件目(2027/1/4(月)): x",
    );
  });
});

describe("入力中の予約(一覧と、入力欄)", () => {
  const e = (date: string, ...slots: number[]): BatchEntry => ({
    roomId: "r1",
    date,
    slots: slots as BatchEntry["slots"],
    purpose: "自習",
    note: "",
  });

  it("入力欄の内容: 枠を 1 つも選んでいなければ「空」(null)。枠は小さい順・重ならない。用途・備考は空白を取る", () => {
    expect(
      currentEntry({
        roomId: "r1",
        date: "2026-12-14",
        slots: [],
        purpose: "就活",
        note: "",
      }),
    ).toBeNull();
    expect(
      currentEntry({
        roomId: "r1",
        date: "2026-12-14",
        slots: new Set([4, 2, 3]),
        purpose: " 就活 ",
        note: " 面接 ",
      }),
    ).toEqual({
      roomId: "r1",
      date: "2026-12-14",
      slots: [2, 3, 4],
      purpose: "就活",
      note: "面接",
    });
    expect(
      currentEntry({
        roomId: "r1",
        date: "2026-12-14",
        slots: [1, 1, 1],
        purpose: "",
        note: "",
      })?.slots,
    ).toEqual([1]);
  });

  it("送る件: 一覧の並びのあとに、入力欄の内容(あれば)。入力欄が空なら、一覧だけ", () => {
    const list = [e("2026-12-10", 1), e("2026-12-12", 4)];
    const now = e("2026-12-15", 2, 4);
    expect(entriesToSend(list, now)).toEqual([...list, now]);
    expect(entriesToSend(list, null)).toEqual(list);
    expect(entriesToSend([], now)).toEqual([now]);
    expect(entriesToSend([], null)).toEqual([]);
    // 元の一覧は変えない
    const copy = entriesToSend(list, null);
    copy.pop();
    expect(list).toHaveLength(2);
  });

  it("「次の予約へ」を押せるのは、入力欄に内容があり、一覧が上限(10 件)に達していないとき", () => {
    const now = e("2026-12-15", 2);
    expect(canAddToList(0, now)).toBe(true);
    expect(canAddToList(9, now)).toBe(true);
    expect(canAddToList(10, now)).toBe(false);
    expect(canAddToList(0, null)).toBe(false);
    expect(canAddToList(MAX_RESERVATION_ENTRIES - 1, now)).toBe(true);
  });

  it("S04 でチェックして来たとき、「次の予約へ」は、選んだ件数までしか押せない。チェックなしなら、これまでどおり", () => {
    const now = e("2026-12-15", 2);
    const go = (
      stagedCount: number,
      queueCount: number,
      pickCount: number,
      current = now,
    ) => canGoNext({ stagedCount, current, queueCount, pickCount });
    // 2 件選んで来た: 1 件目の入力中(あと 1 件ある)は押せる。最後の件(2 件目)の入力中は押せない
    expect(go(0, 1, 2)).toBe(true);
    expect(go(1, 0, 2)).toBe(false);
    // 1 件だけ選んで来た: 最初から押せない
    expect(go(0, 0, 1)).toBe(false);
    // 3 件: 2 件目の入力中は押せる、3 件目は押せない
    expect(go(1, 1, 3)).toBe(true);
    expect(go(2, 0, 3)).toBe(false);
    // まだ入力していない件があるときは、件数に達して見えても、次の件を出すために押せる(念のため)
    expect(go(2, 1, 2)).toBe(true);
    // × で一覧から外すと、外した分だけ足せる
    expect(go(0, 0, 2)).toBe(true);
    // チェックなし(0): 上限 10 件まで、押せる
    expect(go(0, 0, 0)).toBe(true);
    expect(go(9, 0, 0)).toBe(true);
    expect(go(10, 0, 0)).toBe(false);
    // 入力欄が空なら、どのときも押せない
    expect(
      canGoNext({ stagedCount: 0, current: null, queueCount: 1, pickCount: 2 }),
    ).toBe(false);
    expect(
      canGoNext({ stagedCount: 0, current: null, queueCount: 0, pickCount: 0 }),
    ).toBe(false);
  });

  it("× で 1 件消す: 指した番号だけ。範囲外は何も消さない。元の一覧は変えない", () => {
    const list = [e("2026-12-10", 1), e("2026-12-11", 2), e("2026-12-12", 3)];
    expect(removeEntry(list, 1).map((x) => x.date)).toEqual([
      "2026-12-10",
      "2026-12-12",
    ]);
    expect(removeEntry(list, 0)).toHaveLength(2);
    expect(removeEntry(list, 2)).toHaveLength(2);
    expect(removeEntry(list, 3)).toHaveLength(3);
    expect(removeEntry(list, -1)).toHaveLength(3);
    expect(list).toHaveLength(3);
  });

  it("「申請する」の文字: 2 件以上のときだけ、件数を付ける", () => {
    expect(submitButtonLabel("申請する", 0)).toBe("申請する");
    expect(submitButtonLabel("申請する", 1)).toBe("申請する");
    expect(submitButtonLabel("申請する", 2)).toBe("申請する(2件)");
    expect(submitButtonLabel("保存する", 10)).toBe("保存する(10件)");
  });
});

describe("pendingEntry (「次の予約へ」のあと、枠と日付が残った入力欄)", () => {
  const last = {
    roomId: "r1",
    date: "2027-01-12",
    slots: [3, 4],
    purpose: "自習",
    note: "",
  };
  const input = (
    o: Partial<{
      roomId: string;
      date: string;
      slots: number[];
      purpose: string;
      note: string;
    }>,
  ) => ({
    roomId: "r1",
    date: "2027-01-12",
    slots: [3, 4],
    purpose: "",
    note: "",
    ...o,
  });

  it("一覧の最後と同じ日付・同じ枠で、用途も備考も空なら、数えない", () => {
    expect(pendingEntry([last as never], input({}))).toBeNull();
  });
  it("教室を変えたら数える(同じ日・同じ枠でも、別の教室なら 1 件)", () => {
    expect(pendingEntry([last as never], input({ roomId: "r2" }))?.roomId).toBe(
      "r2",
    );
  });
  it("日付を変えたら数える", () => {
    expect(
      pendingEntry([last as never], input({ date: "2027-01-13" }))?.date,
    ).toBe("2027-01-13");
  });
  it("枠を変えたら数える", () => {
    expect(pendingEntry([last as never], input({ slots: [3] }))?.slots).toEqual(
      [3],
    );
  });
  it("用途か備考を入れたら数える(同じ枠なら重なりとして断られる)", () => {
    expect(
      pendingEntry([last as never], input({ purpose: "就活" }))?.purpose,
    ).toBe("就活");
    expect(pendingEntry([last as never], input({ note: "x" }))?.note).toBe("x");
  });
  it("一覧が空のときは、枠があれば数える。枠がなければ数えない", () => {
    expect(pendingEntry([], input({}))).not.toBeNull();
    expect(pendingEntry([], input({ slots: [] }))).toBeNull();
  });
  it("一覧の最後以外と同じでも、最後と違えば数える", () => {
    const first = { ...last, slots: [1] };
    expect(
      pendingEntry([first as never, last as never], input({ slots: [1] })),
    ).not.toBeNull();
  });
});

describe("parseApplyBatch: 件ごとの教室 (2026-12-11)", () => {
  const ROOM2 = "7c1a3b4d-9b5f-4b4a-9b6d-2f7b1b2e4c22";

  it("件に教室があれば、それを使う。全体の roomId がなくてもよい", () => {
    const batch = parseApplyBatch({
      entries: [
        entry({ roomId: ROOM, slots: ["1"] }),
        entry({ roomId: ROOM2, date: "2026-12-17", slots: ["3", "4"] }),
      ],
    });
    expect(batch?.entries.map((e) => [e.roomId, e.date, e.slots])).toEqual([
      [ROOM, "2026-12-16", [1]],
      [ROOM2, "2026-12-17", [3, 4]],
    ]);
  });

  it("件に教室がなければ、全体の roomId を使う(件の教室が先)", () => {
    const batch = parseApplyBatch({
      roomId: ROOM,
      entries: [entry(), entry({ roomId: ROOM2, date: "2026-12-17" })],
    });
    expect(batch?.entries.map((e) => e.roomId)).toEqual([ROOM, ROOM2]);
  });

  it("どの件も教室が決まらなければ、読めない(null)。1 件だけでも", () => {
    expect(parseApplyBatch({ entries: [entry()] })).toBeNull();
    expect(
      parseApplyBatch({ entries: [entry({ roomId: ROOM }), entry()] }),
    ).toBeNull();
  });

  it("教室の ID が長すぎる・型が違うなら、読めない", () => {
    expect(
      parseApplyBatch({ entries: [entry({ roomId: "x".repeat(65) })] }),
    ).toBeNull();
    expect(parseApplyBatch({ entries: [entry({ roomId: 1 })] })).toBeNull();
  });

  it("代理入力でも同じ。依頼者は全体で 1 つ", () => {
    const batch = parseProxyBatch({
      requesterName: "山田",
      entries: [
        entry({ roomId: ROOM }),
        entry({ roomId: ROOM2, date: "2026-12-17" }),
      ],
    });
    expect(batch?.requesterName).toBe("山田");
    expect(batch?.entries.map((e) => e.roomId)).toEqual([ROOM, ROOM2]);
  });

  it("理由の前に、教室名を付けられる(教室が複数のとき)", () => {
    expect(withEntryPrefix("x", 1, 3, "2026-12-10", "2026-12-09", "302")).toBe(
      "2件目(302 12/10(木)): x",
    );
    expect(withEntryPrefix("x", 0, 1, "2026-12-10", "2026-12-09", "302")).toBe(
      "x",
    );
  });
});

describe("申請の本文: NUL などの制御文字 (DB が受け付けず 500 になっていた)", () => {
  it("備考の NUL は取る。改行は残す", () => {
    expect(
      parseApplyBatch({
        roomId: ROOM,
        ...entry({ note: "資\u0000料\n持ち物\u0007" }),
      }),
    ).toMatchObject({ entries: [{ note: "資料\n持ち物" }] });
  });
  it("用途は、選ぶ項目なので、NUL を取らない(「就\\u0000活」を「就活」に化けさせて通さない。確認 ME107 で断る)", () => {
    expect(
      parseApplyBatch({ roomId: ROOM, ...entry({ purpose: "就\u0000活" }) }),
    ).toMatchObject({ entries: [{ purpose: "就\u0000活" }] });
  });
  it("まとめて申請 (entries) でも、代理入力でも、同じ", () => {
    const entries = [entry({ note: "a\u0000b" }), entry({ note: "\u0000" })];
    expect(parseApplyBatch({ roomId: ROOM, entries })).toMatchObject({
      entries: [{ note: "ab" }, { note: "" }],
    });
    expect(
      parseProxyBatch({ roomId: ROOM, entries, requesterName: "山田" }),
    ).toMatchObject({ entries: [{ note: "ab" }, { note: "" }] });
  });
});
