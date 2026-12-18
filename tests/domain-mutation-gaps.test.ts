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
import { isPassphraseShape } from "@/lib/domain/monitor";
import { buildMasterData } from "@/lib/domain/master-csv";
import { firstApplicableDate } from "@/lib/domain/reservation-rules";
import {
  applicantText,
  applicationMessage,
  warningMessage,
} from "@/lib/domain/reservation-text";
import { statusesOf } from "@/lib/domain/room-window";
import { togglePin } from "@/lib/domain/teacher-pins";
import {
  findCurrentAndNext,
  lessonSlotsByRoom,
} from "@/lib/domain/timetable-read";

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

// ここから下は、2026-12-15 に lib/domain 全体を回した変異テストで見逃した所。

describe("予約の初めの日付・空き状況・固定表示・合言葉の境目", () => {
  it("申請できる最初の日が、ちょうど 30 日後でも見つける", () => {
    const now = new Date("2026-12-15T00:00:00+09:00");
    const closures = [{ startDate: "2026-12-16", endDate: "2027-01-13" }];
    expect(firstApplicableDate(now, closures)).toBe("2027-01-14");
  });

  it("今日の日付の枠の状態は、読める", () => {
    expect(
      statusesOf({ [R1]: {} }, R1, "2026-12-15", "2026-12-15"),
    ).not.toBeNull();
  });

  it("固定した先生を 1 人外しても、ほかの人は残る", () => {
    expect(togglePin(["a", "b"], "a")).toEqual(["b"]);
  });

  it("合言葉は、先頭に使えない文字があれば、形が違う", () => {
    expect(isPassphraseShape("a".repeat(32))).toBe(true);
    expect(isPassphraseShape("!" + "a".repeat(32))).toBe(false);
  });
});

describe("時間割の読み取り: 並びと境目", () => {
  const lesson = (date: string, startMinutes: number) => ({
    date,
    startMinutes,
    endMinutes: startMinutes + 90,
    cancelled: false,
  });

  it("授業が時刻の順に渡されなくても、次の授業は早いほう", () => {
    const result = findCurrentAndNext({
      today: "2026-12-15",
      minutes: 8 * 60,
      lessons: [
        lesson("2026-12-15", 13 * 60),
        lesson("2026-12-15", 11 * 60),
        lesson("2026-12-15", 15 * 60),
      ],
      isEntered: () => true,
    });
    expect(result).toMatchObject({ next: { startMinutes: 11 * 60 } });
  });

  it("枠の終わりちょうどに始まる授業は、その枠を使わない", () => {
    const slots = lessonSlotsByRoom([
      {
        roomId: R1,
        className: "A1年",
        startMinutes: 10 * 60, // 1限前半(9:15-10:00)の終わり
        endMinutes: 10 * 60 + 45,
        cancelled: false,
      },
    ]).get(R1)!;
    expect(slots[1].kind).toBe("free");
    expect(slots[2].kind).toBe("lesson");
  });
});

describe("マスタの取り込みの結果に、余分な行が混ざらない", () => {
  it("教科の講師と教室は、CSV の行だけ", () => {
    const { data } = buildMasterData({
      classes: "クラス名,ホームルーム教室\r\nA1年,A101\r\n",
      teachers: "時間割での表記\r\n岸本\r\n",
      subjects: "教科名\r\n英語\r\n",
      rooms: "教室名,棟・階,分類,備考\r\nA101,A棟1階,ホームルーム,\r\n",
      classSubjects: "クラス,教科\r\nA1年,英語\r\n",
      subjectTeachers: "クラス,教科,講師\r\nA1年,英語,岸本\r\n",
      subjectRooms: "クラス,教科,教室\r\nA1年,英語,A101\r\n",
      closures: "開始日,終了日,名称,対象クラス\r\n",
    });
    expect(data!.subjectTeachers).toEqual([
      { className: "A1年", subjectName: "英語", teacherName: "岸本" },
    ]);
    expect(data!.subjectRooms).toEqual([
      { className: "A1年", subjectName: "英語", roomName: "A101" },
    ]);
  });
});

describe("画面の文言の割り当て", () => {
  const context = { date: "2026-12-16", today: "2026-12-15" };

  it("予約の断りの番号ごとに、その文言を出す", () => {
    expect(applicationMessage({ code: "ME103" } as never, context)).toBe(
      MESSAGES.ME103,
    );
    expect(applicationMessage({ code: "ME109" } as never, context)).toBe(
      MESSAGES.ME109,
    );
  });

  it("承認の注意の番号ごとに、その文言を出す", () => {
    expect(warningMessage({ code: "MW202" })).toBe(MESSAGES.MW202);
    expect(warningMessage({ code: "MW203", classes: ["A1年", "B1年"] })).toBe(
      MESSAGES.MW203("A1年、B1年"),
    );
  });

  it("代理入力の申請者の欄は、入れた人(対応した人)の名前を出す", () => {
    expect(
      applicantText({
        proxy: true,
        applicantName: "佐藤",
        requesterName: "山田",
        handledByName: "岸本",
      }),
    ).toBe("山田(代理入力: 岸本)");
  });
});
