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
import { ID, ROOM_FREE_NAME, USERS, seedBase } from "./support/fixtures";
import type { TestRole } from "./support/fixtures";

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

const loadRooms = async () => (await loadRoomRows(DATE, 2026)).rooms;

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
