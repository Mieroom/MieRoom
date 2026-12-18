import { NextRequest } from "next/server";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { dateColumnToText, textToDateColumn } from "@/lib/domain/school-date";
import {
  LOGIN_ERROR_MESSAGES,
  MESSAGES,
  SYSTEM_ERROR_MESSAGE,
} from "@/lib/messages";
import { closeDatabase, resetDatabase, testDb } from "./support/db";
import {
  ID,
  PERIOD,
  ROOM_FREE_NAME,
  USERS,
  seedBase,
  type TestRole,
} from "./support/fixtures";

// まとめて申請 (S06) と、まとめて代理入力 (S12)。1 回の送信に、予約を最大 10 件入れる (entries)。
// 入り口 (route)・サーバーの処理・本物のデータベースを通す。単体テストは DB を模擬しているので、
// 「1 件でも通らなければ、1 件も残らない」を、DB の行で確かめるのは、ここだけ。
// 期待値は、外部設計書の R4-4・R4-5・R4-7・R4-9 と 10 章、14-30 #13・#14 から書いた
// (tests/cases/reservation-batch.cases.ts と同じ内容)。実装を見て期待値を決めない。
// 基準の「いま」は 2026-11-10(火)10:00 JST。11/12・13 は学園祭。枠は 1=1限前半、2=1限後半、5=3限前半 …

vi.mock("server-only", () => ({}));
type TestUser = { id: string; name: string; role: TestRole };
const session = vi.hoisted(() => ({
  user: null as null | TestUser,
  /** 同時の操作: 呼び出しの順に、別の人にする。空なら user。 */
  queue: [] as TestUser[],
}));
vi.mock("@/lib/server/session", async () => {
  const { hasRole } = await import("./support/session");
  return {
    getCurrentUser: async () => session.queue.shift() ?? session.user,
    hasRole,
  };
});
vi.mock("@/lib/server/db", async () => {
  const { testDb } = await import("./support/db");
  return { getDb: () => testDb() };
});
vi.mock("@/lib/server/env", () => ({
  getEnv: () => ({
    INITIAL_ADMIN_EMAIL: "",
    // 学生の形: テストの「学生」2 人だけが生徒
    STUDENT_EMAIL_PATTERN: /^(?:u-student|u-other-student)$/,
  }),
}));

import { POST as apply } from "@/app/(main)/reservations/apply/route";
import { POST as proxy } from "@/app/(main)/teacher/reservations/proxy/route";
import { listMyReservations } from "@/lib/server/queries/reservations";

const HOST = "mieroom.example";
const NOW = new Date("2026-11-10T10:00:00+09:00");
/** seedBase の、ホームルーム教室の名前 */
const ROOM_HOME_NAME = "101";
const ROUNDS = 3;

type Entry = {
  roomId?: string;
  date: string;
  slots: number[];
  purpose: string;
  note: string;
};

/** 1 件分。言わなければ、展示室・11/16(月)・1限前半・自習・備考なし。 */
const one = (over: Partial<Entry> = {}): Entry => ({
  roomId: ID.roomFree,
  date: "2026-11-16",
  slots: [1],
  purpose: "自習",
  note: "",
  ...over,
});

function post(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return new NextRequest(`https://${HOST}${path}`, {
    method: "POST",
    headers: {
      host: HOST,
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

const APPLY = "/reservations/apply";
const PROXY = "/teacher/reservations/proxy";

const applyAll = (entries: unknown[], extra: Record<string, unknown> = {}) =>
  apply(post(APPLY, { ...extra, entries }));

const proxyAll = (entries: unknown[], extra: Record<string, unknown> = {}) =>
  proxy(post(PROXY, { requesterName: "山田", ...extra, entries }));

type Issue = { code: string; message: string };

async function issuesOf(response: Response): Promise<Issue[]> {
  expect(response.status).toBe(400);
  return ((await response.json()) as { issues: Issue[] }).issues;
}

const count = () => testDb().reservation.count();

/** 保存された予約を、日付・教室・枠の順に並べて読む。 */
async function saved() {
  const rows = await testDb().reservation.findMany({
    include: { slots: true, room: { select: { name: true } } },
  });
  return rows
    .map((row) => ({
      room: row.room.name,
      date: dateColumnToText(row.date),
      slots: row.slots.map((item) => item.slot).sort((a, b) => a - b),
      purpose: row.purpose,
      note: row.note,
      status: row.status,
      proxy: row.proxy,
      applicantId: row.applicantId,
      applicantName: row.applicantName,
      requesterName: row.requesterName,
      handledById: row.handledById,
    }))
    .sort((a, b) =>
      `${a.date} ${a.room} ${a.slots}`.localeCompare(
        `${b.date} ${b.room} ${b.slots}`,
      ),
    );
}

const enterMonth = (month: string, last: string) =>
  testDb().monthStatus.create({
    data: {
      classId: ID.classA,
      month,
      importedAt: NOW,
      lastInputDate: textToDateColumn(last),
    },
  });

const lesson = (roomId: string, roomName: string, date: string) =>
  testDb().lesson.create({
    data: {
      classId: ID.classA,
      date: textToDateColumn(date),
      startMinutes: PERIOD.p1.start,
      endMinutes: PERIOD.p1.end,
      subjectName: "プログラミング",
      roomId,
      roomName,
      kind: "FIXED",
    },
  });

const approved = (date: string, slot: number) =>
  testDb().reservation.create({
    data: {
      roomId: ID.roomFree,
      date: textToDateColumn(date),
      purpose: "自習",
      status: "APPROVED",
      applicantId: USERS.otherStudent.id,
      applicantName: USERS.otherStudent.name,
      slots: { create: [{ slot }] },
    },
  });

// 途中の 1 件だけ、DB が断る状況を作る: 備考がこの文字の行は、表の制約で入らない。アプリの確認は通る値なので、
// 「確認は全部通ったが、書き込みの途中で失敗した」場面になる。終わったら、必ず制約を外す。
const REFUSED_NOTE = "DBが断る備考";
const CONSTRAINT = "zz_test_refuse_note";
const dropConstraint = () =>
  testDb().$executeRawUnsafe(
    `ALTER TABLE reservations DROP CONSTRAINT IF EXISTS ${CONSTRAINT}`,
  );
async function whileDbRefuses(run: () => Promise<void>): Promise<void> {
  await dropConstraint();
  await testDb().$executeRawUnsafe(
    `ALTER TABLE reservations ADD CONSTRAINT ${CONSTRAINT} CHECK (note <> '${REFUSED_NOTE}')`,
  );
  try {
    await run();
  } finally {
    await dropConstraint();
  }
}

/**
 * 失敗の返事のあと、遅れて入る行がないかを見るために待つ(偽の時刻は Date だけなので、本当に待つ)。
 * まとめて 1 回の処理(トランザクション)でなければ、ほかの件は、返事のあとに保存されることがある。
 * 返事の直後に数えると 0 件に見えて、気づけなかった(2026-12-15 の、わざと壊す確認)。
 */
const SETTLE_MS = 2_000;
const settle = () => new Promise((resolve) => setTimeout(resolve, SETTLE_MS));

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetDatabase();
  await seedBase();
  session.user = USERS.student;
  session.queue = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await closeDatabase();
});

describe("まとめて申請(R4-4、R4-5)", () => {
  it("T-RSV-025 教室・日付・枠・用途・備考が違う 2 件が、どちらも承認待ちで入る(MI105)。1 件だけなら MI101", async () => {
    const response = await applyAll([
      one({ slots: [1, 2], purpose: "その他", note: "ゼミの準備" }),
      one({
        roomId: ID.roomHome,
        date: "2026-11-17",
        slots: [5],
        purpose: "就活",
      }),
    ]);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ notice: "MI105" });
    const same = {
      status: "PENDING",
      proxy: false,
      applicantId: USERS.student.id,
      applicantName: USERS.student.name,
      requesterName: null,
      handledById: null,
    };
    expect(await saved()).toEqual([
      {
        ...same,
        room: ROOM_FREE_NAME,
        date: "2026-11-16",
        slots: [1, 2],
        purpose: "その他",
        note: "ゼミの準備",
      },
      {
        ...same,
        room: ROOM_HOME_NAME,
        date: "2026-11-17",
        slots: [5],
        purpose: "就活",
        note: "",
      },
    ]);

    const single = await applyAll([one({ date: "2026-11-18" })]);
    expect(single.status).toBe(200);
    expect(await single.json()).toMatchObject({ notice: "MI101" });
    expect(await count()).toBe(3);
  });

  it("T-RSV-026 2 件目だけが通らなければ、1 件も保存しない。理由は「2件目」(R4-5 の確認ごとに)", async () => {
    await lesson(ID.roomFree, ROOM_FREE_NAME, "2026-11-19");
    await testDb().roomBlock.create({
      data: {
        roomId: ID.roomFree,
        startDate: textToDateColumn("2026-11-20"),
        startPeriod: 1,
        endDate: textToDateColumn("2026-11-20"),
        endPeriod: 1,
        setById: USERS.teacher.id,
        setByName: USERS.teacher.name,
      },
    });
    const first = one();
    const third = one({ date: "2026-11-18" });
    const bad: [string, Partial<Entry>][] = [
      ["ME101", { date: "2026-11-10", slots: [5] }],
      ["ME102", { date: "2026-12-11" }],
      ["ME103", { date: "2026-11-09" }],
      ["ME104", { date: "2026-11-17", slots: [1, 3] }],
      ["ME104", { date: "2026-11-17", slots: [] }],
      ["ME105", { date: "2026-11-19", slots: [2] }],
      ["ME106", { date: "2026-11-20", slots: [2, 3] }],
      ["ME107", { date: "2026-11-17", purpose: "" }],
      ["ME108", { date: "2026-11-17", note: "あ".repeat(101) }],
      ["ME111", { date: "2026-11-17", purpose: "その他" }],
    ];
    for (const [code, over] of bad) {
      const issues = await issuesOf(
        await applyAll([first, one({ ...over }), third]),
      );
      expect([code, issues.map((issue) => issue.code)]).toEqual([code, [code]]);
      expect(issues[0].message).toMatch(/^2件目\(/);
      expect([code, await count()]).toEqual([code, 0]);
    }
    // 比較: 2 件目を直せば、3 件とも入る(1 件目・3 件目が原因で断られていたのではない)
    const fixed = await applyAll([first, one({ date: "2026-11-17" }), third]);
    expect(fixed.status).toBe(200);
    expect(await count()).toBe(3);
  });

  it("T-RSV-026b 教室が複数のとき、理由の頭に、件の番号と教室名と日付が付く", async () => {
    await lesson(ID.roomHome, ROOM_HOME_NAME, "2026-11-17");
    const issues = await issuesOf(
      await applyAll([
        one(),
        one({ roomId: ID.roomHome, date: "2026-11-17", slots: [1] }),
      ]),
    );
    expect(issues.map((issue) => issue.code)).toEqual(["ME105"]);
    expect(issues[0].message).toMatch(/^2件目\(101 11\/17\(火\)\): /);
    expect(await count()).toBe(0);
  });

  it("T-RSV-027 10 件は全部入る(備考がどれも 100 文字でも)。11 件と 0 件は断り、1 件も保存しない", async () => {
    const dates = [16, 17, 18, 19, 20].map((day) => `2026-11-${day}`);
    const ten = [ID.roomFree, ID.roomHome].flatMap((roomId) =>
      dates.map((date) => one({ roomId, date, note: "あ".repeat(100) })),
    );
    const eleven = [...ten, one({ date: "2026-11-24" })];
    expect((await applyAll(eleven)).status).toBe(400);
    expect(await count()).toBe(0);
    expect((await applyAll([])).status).toBe(400);
    expect(await count()).toBe(0);

    const response = await applyAll(ten);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ notice: "MI105" });
    expect(await count()).toBe(10);
  });

  it("T-RSV-028 同じ教室・同じ日で枠が重なる 2 件は ME112。教室か枠が違えば、重ならない", async () => {
    const overlapping = await applyAll([
      one({ slots: [1, 2] }),
      one({ slots: [2, 3] }),
    ]);
    const issues = await issuesOf(overlapping);
    expect(issues.map((issue) => issue.code)).toEqual(["ME112"]);
    expect(issues[0].message).toBe(MESSAGES.ME112(1, 2));
    expect(await count()).toBe(0);

    const apart = await applyAll([
      one({ slots: [1, 2] }),
      one({ slots: [5] }), // 同じ教室・同じ日の、別の枠
      one({ roomId: ID.roomHome, slots: [1, 2] }), // 別の教室の、同じ日・同じ枠
    ]);
    expect(apart.status).toBe(200);
    expect(await count()).toBe(3);
  });

  it("T-RSV-029 使えない教室が混じると ME109 で全部断る。同じ教室の件がいくつあっても、ME109 は 1 回", async () => {
    await testDb().room.update({
      where: { id: ID.roomHome },
      data: { active: false },
    });
    const missing = "00000000-0000-4000-8000-00000000dead";
    for (const roomId of [ID.roomHome, missing]) {
      const issues = await issuesOf(
        await applyAll([
          one(),
          one({ roomId, date: "2026-11-17" }),
          one({ roomId, date: "2026-11-18" }),
        ]),
      );
      expect(issues.map((issue) => issue.code)).toEqual(["ME109"]);
      expect(await count()).toBe(0);
    }
  });

  it("T-RSV-030 件に教室がなければ、送信全体の教室を使う。どちらにもなければ断る", async () => {
    const bare = { ...one(), roomId: undefined };
    expect((await applyAll([bare])).status).toBe(400);
    expect(await count()).toBe(0);

    const response = await applyAll(
      [bare, one({ roomId: ID.roomHome, date: "2026-11-17" })],
      { roomId: ID.roomFree },
    );
    expect(response.status).toBe(200);
    expect((await saved()).map((row) => [row.date, row.room])).toEqual([
      ["2026-11-16", ROOM_FREE_NAME],
      ["2026-11-17", ROOM_HOME_NAME],
    ]);
  });

  it("T-RSV-031 書き込みの途中で DB が断ったら、前の件も残らない。500 と一般の文言だけ", async () => {
    await whileDbRefuses(async () => {
      const entries = [
        one(),
        one({ date: "2026-11-17" }),
        one({ date: "2026-11-18", note: REFUSED_NOTE }),
      ];
      const response = await applyAll(entries);
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ message: SYSTEM_ERROR_MESSAGE });
      await settle();
      expect(await count()).toBe(0);
      expect(await testDb().reservationSlot.count()).toBe(0);
      // 比較: 断られる備考がなければ、同じ 3 件が入る
      entries[2].note = "";
      expect((await applyAll(entries)).status).toBe(200);
      expect(await count()).toBe(3);
    });
  });

  it("T-RSV-032 件の中に、状態・申請者・代理の印を書いても、使わない(承認待ち・ログイン中の人のまま)", async () => {
    const extra = {
      id: "00000000-0000-4000-8000-00000000beef",
      status: "APPROVED",
      proxy: true,
      applicantId: USERS.admin.id,
      applicantName: "別の人",
      requesterName: "別の人",
      handledById: USERS.admin.id,
    };
    const response = await applyAll(
      [
        { ...one(), ...extra },
        { ...one({ date: "2026-11-17" }), ...extra },
      ],
      extra,
    );
    expect(response.status).toBe(200);
    const rows = await saved();
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toMatchObject({
        status: "PENDING",
        proxy: false,
        applicantId: USERS.student.id,
        applicantName: USERS.student.name,
        requesterName: null,
        handledById: null,
      });
    }
    expect(await testDb().reservation.count({ where: { id: extra.id } })).toBe(
      0,
    );
  });

  it("T-RSV-033 ログインなしは 401(ME005)、他サイトからは 403(ME004)。1 件も保存しない", async () => {
    const entries = [one(), one({ date: "2026-11-17" })];
    const outside = await apply(
      post(APPLY, { entries }, { "sec-fetch-site": "cross-site" }),
    );
    expect(outside.status).toBe(403);
    expect(await outside.json()).toEqual({ message: MESSAGES.ME004 });
    session.user = null;
    const nobody = await applyAll(entries);
    expect(nobody.status).toBe(401);
    expect(await nobody.json()).toEqual({
      message: LOGIN_ERROR_MESSAGES.ME005,
    });
    expect(await count()).toBe(0);
  });

  it("T-RSV-034 2 人が同じ枠を同時にまとめて申請すると、どちらも全部入る(途中までの人はいない)", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      await testDb().reservation.deleteMany();
      session.queue = [USERS.student, USERS.otherStudent];
      const entries = [
        one({ slots: [1, 2] }),
        one({ roomId: ID.roomHome, date: "2026-11-17", slots: [5] }),
      ];
      const responses = await Promise.all([
        applyAll(entries),
        applyAll(entries),
      ]);
      expect(responses.map((response) => response.status)).toEqual([200, 200]);
      const rows = await saved();
      for (const user of [USERS.student, USERS.otherStudent]) {
        expect(
          rows
            .filter((row) => row.applicantId === user.id)
            .map((row) => [row.date, row.room, row.slots]),
        ).toEqual([
          ["2026-11-16", ROOM_FREE_NAME, [1, 2]],
          ["2026-11-17", ROOM_HOME_NAME, [5]],
        ]);
      }
      expect(rows).toHaveLength(4);
    }
  });

  it("T-RSV-035 2 件目の文字の項目に NUL があっても、500 にしない。断ったら、1 件も保存しない", async () => {
    const second = one({ date: "2026-11-17", note: "メモ" });
    const results: [string, number, number][] = [];
    for (const [name, over] of [
      ["roomId", { roomId: `${ID.roomFree}\u0000` }],
      ["date", { date: "2026-11-17\u0000" }],
      ["purpose", { purpose: "自\u0000習" }],
      ["note", { note: "メ\u0000モ" }],
    ] as [string, Partial<Entry>][]) {
      await testDb().reservation.deleteMany();
      const { status } = await applyAll([one(), { ...second, ...over }]);
      results.push([name, status, await count()]);
    }
    for (const [name, status, rows] of results) {
      expect([name, status < 500]).toEqual([name, true]);
      expect([name, rows]).toEqual([name, status === 200 ? 2 : 0]);
    }
  });
});

describe("まとめて代理入力(R4-9)", () => {
  beforeEach(async () => {
    // 11 月は、全クラスの時間割が入力済み(承認の条件 R4-7)。12 月は、未入力
    await enterMonth("202611", "2026-11-30");
    session.user = USERS.teacher;
  });

  it("T-PRX-014 教室が違う 2 件が、その場で承認済みになる(MI205)。選んだ生徒の「自分の予約」に、どちらも「代理」で出る", async () => {
    const response = await proxyAll(
      [
        one({ slots: [1, 2] }),
        one({ roomId: ID.roomHome, date: "2026-11-17", slots: [5] }),
      ],
      { requesterId: USERS.student.id, requesterName: "" },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ notice: "MI205" });
    const rows = await saved();
    expect(rows.map((row) => [row.date, row.room, row.slots])).toEqual([
      ["2026-11-16", ROOM_FREE_NAME, [1, 2]],
      ["2026-11-17", ROOM_HOME_NAME, [5]],
    ]);
    for (const row of rows) {
      expect(row).toMatchObject({
        status: "APPROVED",
        proxy: true,
        applicantId: USERS.student.id,
        requesterName: null,
        handledById: USERS.teacher.id,
      });
    }
    const mine = await listMyReservations(
      USERS.student.id,
      "2026-11-10",
      NOW,
      1,
    );
    expect(mine.rows.map((row) => [row.status, row.proxy])).toEqual([
      ["approved", true],
      ["approved", true],
    ]);
  });

  it("T-PRX-015 名前を文字で入れた依頼者は、全部の件に残る。依頼者がなければ ME501 で、1 件も保存しない", async () => {
    const entries = [one(), one({ date: "2026-11-17" })];
    const without = await issuesOf(
      await proxyAll(entries, { requesterName: "" }),
    );
    expect(without.map((issue) => issue.code)).toEqual(["ME501"]);
    expect(await count()).toBe(0);

    const response = await proxyAll(entries, { requesterName: "佐藤" });
    expect(response.status).toBe(200);
    expect(
      (await saved()).map((row) => [row.requesterName, row.applicantId]),
    ).toEqual([
      ["佐藤", USERS.teacher.id],
      ["佐藤", USERS.teacher.id],
    ]);
  });

  it("T-PRX-016 時間割が未定のクラスがある日が 1 件でも混じると、その件の ME201 で、全部断る", async () => {
    const entries = [one(), one({ date: "2026-12-01" })];
    const issues = await issuesOf(await proxyAll(entries));
    expect(issues.map((issue) => issue.code)).toEqual(["ME201"]);
    expect(issues[0].message).toMatch(/^2件目\(/);
    expect(issues[0].message).toContain("システム専攻1年");
    expect(await count()).toBe(0);
    // 比較: 12 月も入力済みになれば、2 件とも入る
    await enterMonth("202612", "2026-12-31");
    expect((await proxyAll(entries)).status).toBe(200);
    expect(await count()).toBe(2);
  });

  it("T-PRX-017 承認済みと重なる件が 2 件あっても、確認(MC201)は 1 回。確認の前は保存せず、確認したら全部入る", async () => {
    await approved("2026-11-17", 1);
    await approved("2026-11-18", 1);
    const entries = [
      one(),
      one({ date: "2026-11-17" }),
      one({ date: "2026-11-18" }),
    ];
    // 重なる件が、最後にあっても、先頭にあっても(最後は重ならない件)、確認が出る
    for (const order of [entries, [...entries].reverse()]) {
      const asked = await proxyAll(order);
      expect(asked.status).toBe(409);
      expect(await asked.json()).toEqual({
        confirm: true,
        message: MESSAGES.MC201,
      });
      expect(await count()).toBe(2); // 元からある 2 件だけ
    }

    const response = await proxyAll(entries, { confirmed: true });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ notice: "MI205" });
    expect(await count()).toBe(5);
  });

  it("T-PRX-018 確認済み(confirmed)で送っても、通らない件があれば、全部断る", async () => {
    await lesson(ID.roomFree, ROOM_FREE_NAME, "2026-11-17");
    const issues = await issuesOf(
      await proxyAll([one(), one({ date: "2026-11-17" })], {
        confirmed: true,
      }),
    );
    expect(issues.map((issue) => issue.code)).toEqual(["ME105"]);
    expect(await count()).toBe(0);
  });

  it("T-PRX-019 10 件は全部入る。11 件は断り、1 件も保存しない", async () => {
    const dates = [16, 17, 18, 19, 20].map((day) => `2026-11-${day}`);
    const ten = [ID.roomFree, ID.roomHome].flatMap((roomId) =>
      dates.map((date) => one({ roomId, date })),
    );
    expect((await proxyAll([...ten, one({ date: "2026-11-24" })])).status).toBe(
      400,
    );
    expect(await count()).toBe(0);
    expect((await proxyAll(ten)).status).toBe(200);
    expect(await count()).toBe(10);
  });

  it("T-PRX-022 書き込みの途中で DB が断ったら、前の件も残らない。500 と一般の文言だけ", async () => {
    await whileDbRefuses(async () => {
      const entries = [one(), one({ date: "2026-11-17", note: REFUSED_NOTE })];
      const response = await proxyAll(entries);
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ message: SYSTEM_ERROR_MESSAGE });
      await settle();
      expect(await count()).toBe(0);
      expect(await testDb().reservationSlot.count()).toBe(0);
      // 比較: 断られる備考がなければ、同じ 2 件が入る
      entries[1].note = "";
      expect((await proxyAll(entries)).status).toBe(200);
      expect(await count()).toBe(2);
    });
  });

  it("T-PRX-023 学生は、まとめて代理入力できない(403)。1 件も保存しない", async () => {
    session.user = USERS.student;
    const response = await proxyAll([one(), one({ date: "2026-11-17" })]);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ message: MESSAGES.ME004 });
    expect(await count()).toBe(0);
  });
});
