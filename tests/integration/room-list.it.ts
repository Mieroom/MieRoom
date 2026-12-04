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
import { textToDateColumn } from "@/lib/domain/school-date";
import { testDb, closeDatabase, resetDatabase } from "./support/db";
import {
  ID,
  PERIOD,
  ROOM_FREE_NAME,
  USERS,
  seedBase,
} from "./support/fixtures";
import type { TestRole } from "./support/fixtures";

// 空き教室(S04)の枠の状態の優先順位(T-RMS-001〜005。R4-1)と、
// 空き教室(S04)・予約の申請(S06)・代理入力(S12)の教室の一覧(T-RMS-007〜009)。
// 2026-12-01 の決定(外部設計書 14-20): 画面から外すのは、「ホームルーム」という表示(教室の下の副題)と、
// 「分類」「フロア」の絞り込みだけ。教室そのものは、ホームルーム教室も、ほかの教室と同じように出す。
// 基準の「いま」は 2026-11-10(火)10:00 JST。期待値は、決めた内容(06-1 S04・S06、07 R4-1)から書いた。

vi.mock("server-only", () => ({}));
type TestUser = { id: string; name: string; role: TestRole };
const session = vi.hoisted(() => ({ user: null as null | TestUser }));
vi.mock("@/lib/server/session", async () => {
  const { hasRole } = await import("./support/session");
  return { getCurrentUser: async () => session.user, hasRole };
});
vi.mock("@/lib/server/db", async () => {
  const { testDb } = await import("./support/db");
  return { getDb: () => testDb() };
});

import { POST as apply } from "@/app/(main)/reservations/apply/route";
import { loadRoomRows } from "@/lib/server/queries/lessons";

const HOST = "mieroom.example";
const DATE = "2026-11-16"; // 月曜(今日から 6 日後)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-10T10:00:00+09:00"));
  await resetDatabase();
  await seedBase(); // 展示室(空き教室)、101(ホームルーム)
  session.user = USERS.student;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await closeDatabase();
});

const loadRooms = async (now?: Date) =>
  (await loadRoomRows(DATE, 2026, now)).rooms;

const FREE_SLOT = { kind: "free" };

async function lesson(startMinutes: number, endMinutes: number) {
  await testDb().lesson.create({
    data: {
      classId: ID.classA,
      date: textToDateColumn(DATE),
      startMinutes,
      endMinutes,
      subjectName: "プログラミング",
      roomId: ID.roomFree,
      roomName: ROOM_FREE_NAME,
      kind: "FIXED",
    },
  });
}

async function reservation(status: "PENDING" | "APPROVED", slots: number[]) {
  await testDb().reservation.create({
    data: {
      roomId: ID.roomFree,
      date: textToDateColumn(DATE),
      purpose: "自習",
      status,
      applicantId: USERS.student.id,
      applicantName: USERS.student.name,
      slots: { create: slots.map((slot) => ({ slot })) },
    },
  });
}

async function block(period: number) {
  await testDb().roomBlock.create({
    data: {
      roomId: ID.roomFree,
      startDate: textToDateColumn(DATE),
      startPeriod: period,
      endDate: textToDateColumn(DATE),
      endPeriod: period,
      setByName: USERS.teacher.name,
    },
  });
}

/** 展示室の、枠 1〜8 の状態。 */
const slotsOfFreeRoom = async (now?: Date) => {
  const room = (await loadRooms(now)).find((r) => r.name === ROOM_FREE_NAME);
  return [1, 2, 3, 4, 5, 6, 7, 8].map((n) => room?.slots[n as 1]);
};

describe("枠の状態と優先順位(S04。R4-1)", () => {
  it("T-RMS-001 区分「固定」の授業がある枠は「授業」(クラス名つき)。授業のない枠は空き", async () => {
    await lesson(PERIOD.p1.start, PERIOD.p1.end);
    const lessonSlot = { kind: "lesson", className: "システム専攻1年" };
    expect(await slotsOfFreeRoom()).toEqual([
      lessonSlot,
      lessonSlot,
      FREE_SLOT,
      FREE_SLOT,
      FREE_SLOT,
      FREE_SLOT,
      FREE_SLOT,
      FREE_SLOT,
    ]);
  });

  it("T-RMS-002 承認済みの予約がある枠は「予約済み」。ほかの枠は空き", async () => {
    await reservation("APPROVED", [3, 4]);
    expect(await slotsOfFreeRoom()).toEqual([
      FREE_SLOT,
      FREE_SLOT,
      { kind: "reserved" },
      { kind: "reserved" },
      FREE_SLOT,
      FREE_SLOT,
      FREE_SLOT,
      FREE_SLOT,
    ]);
  });

  it("T-RMS-003 承認待ちの予約がある枠は「仮予約あり」。最初の枠が始まったあと(期限切れ)は空き", async () => {
    await reservation("PENDING", [5, 6]); // 3限(13:30〜)
    const pending = { kind: "pending" };
    // 最初の枠が始まる 1 分前までは、仮予約あり
    expect(
      (await slotsOfFreeRoom(new Date("2026-11-16T13:29:00+09:00"))).slice(
        4,
        6,
      ),
    ).toEqual([pending, pending]);
    // 最初の枠が始まったら、期限切れ(保存はしない)。空きに戻る
    expect(
      (await slotsOfFreeRoom(new Date("2026-11-16T13:30:00+09:00"))).slice(
        4,
        6,
      ),
    ).toEqual([FREE_SLOT, FREE_SLOT]);
  });

  it("T-RMS-004 優先順位は、使用止め > 授業 > 予約済み > 仮予約あり > 空き", async () => {
    // 1限(枠 1・2): 使用止め + 授業 + 予約済み
    await block(1);
    await lesson(PERIOD.p1.start, PERIOD.p1.end);
    await reservation("APPROVED", [1, 2]);
    // 2限(枠 3・4): 授業 + 予約済み
    await lesson(PERIOD.p2.start, PERIOD.p2.end);
    await reservation("APPROVED", [3, 4]);
    // 3限(枠 5・6): 予約済み + 仮予約あり
    await reservation("APPROVED", [5, 6]);
    await reservation("PENDING", [5, 6]);
    // 4限の前半(枠 7): 仮予約あり。後半(枠 8): なし
    await reservation("PENDING", [7]);
    const lessonSlot = { kind: "lesson", className: "システム専攻1年" };
    expect(await slotsOfFreeRoom()).toEqual([
      { kind: "blocked" },
      { kind: "blocked" },
      lessonSlot,
      lessonSlot,
      { kind: "reserved" },
      { kind: "reserved" },
      { kind: "pending" },
      FREE_SLOT,
    ]);
  });

  it("T-RMS-005 教室未定の授業は、どの教室の授業としても数えない(空きのまま)", async () => {
    await testDb().lesson.create({
      data: {
        classId: ID.classA,
        date: textToDateColumn(DATE),
        startMinutes: PERIOD.p1.start,
        endMinutes: PERIOD.p1.end,
        subjectName: "習熟別",
        roomId: null,
        roomName: null,
        kind: "ROOM_TBD",
      },
    });
    const all = await loadRooms();
    for (const room of all) {
      expect(room.slots[1]).toEqual(FREE_SLOT);
      expect(room.slots[2]).toEqual(FREE_SLOT);
    }
  });
});

describe("時間割が未定のクラスがある日(MW001。R3-7)", () => {
  const undecided = async () =>
    (await loadRoomRows(DATE, 2026)).undecidedClasses;

  it("T-DSP-007 その日の時間割が未入力の有効なクラスの名前を返す。入力済みになれば出ない。今年度に存在しないクラスは数えない", async () => {
    // 旧クラス(2025 年度で終了)は、今年度には存在しないので、数えない
    await testDb().schoolClass.create({
      data: {
        id: "00000000-0000-4000-8000-000000000012",
        name: "旧クラス",
        homeRoomId: ID.roomFree,
        startYear: 2022,
        endYear: 2025,
      },
    });
    // 11/16 の月(11 月)の時間割が、まだ取り込まれていない → 未定
    expect(await undecided()).toEqual(["システム専攻1年"]);
    // 11 月の時間割を取り込み済みにする(最終入力日は月末) → 入力済み
    await testDb().monthStatus.create({
      data: {
        classId: ID.classA,
        month: "202611",
        importedAt: new Date("2026-11-10T10:00:00+09:00"),
        lastInputDate: textToDateColumn("2026-11-30"),
      },
    });
    expect(await undecided()).toEqual([]);
  });
});

describe("教室の一覧(S04・S06・S12)は、ホームルーム教室も出す", () => {
  it("T-RMS-007 有効な教室は、ホームルーム教室も含めて、すべて一覧に出る。無効な教室は、これまでどおり出ない", async () => {
    await testDb().room.createMany({
      data: [
        { name: "予備室", kind: "FREE", building: "3階" },
        { name: "旧教室", kind: "FREE", active: false },
        { name: "102", kind: "HOMEROOM", building: "1階" },
      ],
    });
    const rooms = await loadRooms();
    // 展示室・予備室(空き教室)と、101・102(ホームルーム)。無効な旧教室は出ない
    expect(rooms.map((room) => room.name).sort()).toEqual(
      ["101", "102", "予備室", ROOM_FREE_NAME].sort(),
    );
    // どの教室にも、全枠の状態が付く
    for (const room of rooms) {
      expect(Object.keys(room.slots)).toHaveLength(8);
    }
  });

  it("T-RMS-008 ホームルーム教室の授業は、ほかの教室と同じように「授業(クラス名)」と出る。ほかの教室は空きのまま", async () => {
    await testDb().lesson.create({
      data: {
        classId: ID.classA,
        date: textToDateColumn(DATE),
        startMinutes: 9 * 60 + 15,
        endMinutes: 10 * 60 + 45,
        subjectName: "プログラミング",
        roomId: ID.roomHome,
        roomName: "101",
        kind: "FIXED",
      },
    });
    const rooms = await loadRooms();
    const home = rooms.find((room) => room.name === "101");
    const free = rooms.find((room) => room.name === ROOM_FREE_NAME);
    const lesson = { kind: "lesson", className: "システム専攻1年" };
    expect([home?.slots[1], home?.slots[2]]).toEqual([lesson, lesson]);
    expect(home?.slots[3]).toEqual({ kind: "free" });
    expect(free?.slots[1]).toEqual({ kind: "free" });
    // 分類は、保存したまま(マスタの値は変わらない)
    expect(home?.kind).toBe("HOMEROOM");
  });

  it("T-RMS-009 ホームルーム教室にも、申請できる(MI101)。画面の選択肢にあるので、API も受け付ける", async () => {
    const response = await apply(
      new NextRequest(`https://${HOST}/reservations/apply`, {
        method: "POST",
        headers: {
          host: HOST,
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          roomId: ID.roomHome,
          date: DATE,
          slots: [1, 2],
          purpose: "自習",
          note: "",
        }),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ notice: "MI101" });
    expect(
      await testDb().reservation.count({ where: { roomId: ID.roomHome } }),
    ).toBe(1);
  });
});
