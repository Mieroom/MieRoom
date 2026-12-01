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

// 空き教室(S04)・予約の申請(S06)・代理入力(S12)の教室の一覧と、ホームルーム教室(T-RMS-007〜009)。
// 2026-12-01 の決定(外部設計書 14-20): ホームルーム教室は、画面に出さない。判定・マスタ・API は、変えない。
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
import { loadRoomList } from "@/lib/server/queries/common";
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

const names = async () =>
  (await loadRoomRows(DATE, 2026)).rooms.map((room) => room.name);

describe("教室の一覧(S04・S06・S12)に、ホームルーム教室を出さない", () => {
  it("T-RMS-007 ホームルーム教室は一覧に出ない。空き教室は出る。無効な教室は、これまでどおり出ない", async () => {
    await testDb().room.createMany({
      data: [
        { name: "予備室", kind: "FREE", building: "3階" },
        { name: "旧教室", kind: "FREE", active: false },
        { name: "102", kind: "HOMEROOM", building: "1階" },
      ],
    });
    // 展示室と予備室だけ(ホームルーム 101・102 と、無効な旧教室は出ない)。並びは教室名の順
    expect((await names()).sort()).toEqual(["予備室", ROOM_FREE_NAME].sort());
    // どちらの教室にも、全枠の状態が付く
    const rooms = (await loadRoomRows(DATE, 2026)).rooms;
    expect(rooms.map((room) => room.kind)).toEqual(["FREE", "FREE"]);
    expect(Object.keys(rooms[0].slots)).toHaveLength(8);
  });

  it("T-RMS-008 ホームルーム教室にある授業・予約があっても、一覧には出ない。マスタなど、ほかの一覧には出る", async () => {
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
    expect(await names()).toEqual([ROOM_FREE_NAME]);
    // 教室を選ぶほかの画面(使用止め S13、予約の一覧 S11 の絞り込み、マスタ S21、機器 S25)は、変えない
    expect((await loadRoomList()).map((room) => room.name).sort()).toEqual(
      ["101", ROOM_FREE_NAME].sort(),
    );
    // 分類も、保存したまま(マスタの値は変わらない)
    expect(
      (await testDb().room.findUniqueOrThrow({ where: { id: ID.roomHome } }))
        .kind,
    ).toBe("HOMEROOM");
  });

  it("T-RMS-009 画面に出なくても、ホームルーム教室への申請の API は、これまでどおり受け付ける(MI101)", async () => {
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
