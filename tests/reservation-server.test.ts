import { beforeEach, describe, expect, it, vi } from "vitest";
import { MESSAGES } from "@/lib/messages";

// 予約を書く処理 (createReservation, withdrawReservation). The database is replaced by a
// small stand-in so that what is written, and what is not, can be seen.

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({
  room: { findMany: vi.fn() },
  lesson: { findMany: vi.fn() },
  reservation: { create: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
  // まとめて作る処理。本物は、全部を 1 回の処理で作る(1 つでも失敗したら、全部なし)。
  $transaction: vi.fn(async (operations: Promise<unknown>[]) =>
    Promise.all(operations),
  ),
}));
vi.mock("@/lib/server/db", () => ({ getDb: () => db }));
vi.mock("@/lib/server/queries/common", () => ({
  listSchoolClosures: vi.fn().mockResolvedValue([]),
}));
const overlays = vi.hoisted(() => ({
  loadDayOverlays: vi.fn(),
}));
vi.mock("@/lib/server/queries/reservations", () => ({
  loadDayOverlays: overlays.loadDayOverlays,
  toStored: (status: string) => status.toLowerCase(),
}));

import {
  createReservation,
  withdrawReservation,
} from "@/lib/server/reservations";

const ROOM = "5b0f2f3a-8a4e-4a39-8a5c-1e6a0a1d3b11";
const RESERVATION = "9c1d7e22-0d0e-4a7e-9a55-0f7b1d2a8c33";
const USER = { id: "user-1", name: "山田 太郎", role: "student" as const };
const NOW = new Date("2026-11-10T00:00:00Z"); // 11/10 9:00 (Japan)
const valid = {
  roomId: ROOM,
  date: "2026-11-16", // Monday
  slots: ["5", "6"],
  purpose: "自習",
  note: "",
};

beforeEach(() => {
  vi.clearAllMocks();
  db.room.findMany.mockResolvedValue([{ id: ROOM, name: "101" }]);
  db.lesson.findMany.mockResolvedValue([]);
  db.reservation.create.mockResolvedValue({ id: "new-id" });
  overlays.loadDayOverlays.mockResolvedValue({
    reservations: new Map(),
    blockedPeriods: new Map(),
  });
});

describe("createReservation", () => {
  it("申請者はログイン中の人。承認待ちで、代理ではなく、氏名をコピーして持つ", async () => {
    const result = await createReservation(USER, valid, NOW);
    expect(result).toEqual({
      kind: "created",
      id: "new-id",
      ids: ["new-id"],
    });
    expect(db.reservation.create).toHaveBeenCalledTimes(1);
    const data = db.reservation.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      roomId: ROOM,
      purpose: "自習",
      note: "",
      status: "PENDING",
      proxy: false,
      applicantId: "user-1",
      applicantName: "山田 太郎",
      slots: { create: [{ slot: 5 }, { slot: 6 }] },
    });
    expect(data.date.toISOString()).toBe("2026-11-16T00:00:00.000Z");
  });

  it("本文に申請者・状態・代理の印があっても、使わない", async () => {
    await createReservation(
      USER,
      {
        ...valid,
        applicantId: "someone-else",
        applicantName: "別の人",
        status: "APPROVED",
        proxy: true,
        handledById: "x",
      },
      NOW,
    );
    const data = db.reservation.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      applicantId: "user-1",
      applicantName: "山田 太郎",
      status: "PENDING",
      proxy: false,
    });
    expect(data).not.toHaveProperty("handledById");
  });

  it("確認に通らなければ、何も書かずに、項目ごとの文言を返す", async () => {
    const result = await createReservation(
      USER,
      { ...valid, slots: ["1", "3"], purpose: "", note: "あ".repeat(101) },
      NOW,
    );
    expect(db.reservation.create).not.toHaveBeenCalled();
    expect(result).toMatchObject({ kind: "invalid" });
    if (result.kind !== "invalid") return;
    expect(result.issues.map((i) => [i.code, i.field])).toEqual([
      ["ME104", "slots"],
      ["ME107", "purpose"],
      ["ME108", "note"],
    ]);
    expect(result.issues[1].message).toBe(MESSAGES.ME107);
  });

  it("用途が「その他」で備考がなければ、何も書かずに、備考の項目に ME111 を返す", async () => {
    const result = await createReservation(
      USER,
      { ...valid, purpose: "その他", note: " " },
      NOW,
    );
    expect(db.reservation.create).not.toHaveBeenCalled();
    expect(result).toMatchObject({ kind: "invalid" });
    if (result.kind !== "invalid") return;
    expect(result.issues.map((i) => [i.code, i.field])).toEqual([
      ["ME111", "note"],
    ]);
    expect(result.issues[0].message).toBe(MESSAGES.ME111);
  });

  it("締め切り・30日・過去を、サーバーの時刻で確かめる", async () => {
    const late = await createReservation(
      USER,
      valid,
      new Date("2026-11-13T03:00:00Z"), // 金曜 12:00(日本)
    );
    expect(late).toMatchObject({
      kind: "invalid",
      issues: [{ code: "ME101", field: "date" }],
    });
    const far = await createReservation(
      USER,
      { ...valid, date: "2026-12-14" },
      NOW,
    );
    expect(far).toMatchObject({ issues: [{ code: "ME102" }] });
    const past = await createReservation(
      USER,
      { ...valid, date: "2026-11-09" },
      NOW,
    );
    expect(past).toMatchObject({ issues: [{ code: "ME103" }] });
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  it("授業のある枠は ME105、使用止めの時限は ME106", async () => {
    db.lesson.findMany.mockResolvedValue([
      {
        roomId: ROOM,
        startMinutes: 13 * 60 + 30,
        endMinutes: 15 * 60,
        cancelled: false,
        class: { name: "A組" },
      },
    ]);
    const lesson = await createReservation(USER, valid, NOW);
    expect(lesson).toMatchObject({ issues: [{ code: "ME105" }] });

    db.lesson.findMany.mockResolvedValue([]);
    overlays.loadDayOverlays.mockResolvedValue({
      reservations: new Map(),
      blockedPeriods: new Map([[ROOM, new Set([3])]]),
    });
    const blocked = await createReservation(USER, valid, NOW);
    expect(blocked).toMatchObject({ issues: [{ code: "ME106" }] });
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  it("ほかの申請や承認済みがある枠にも、申請はできる(MW101、MW102)", async () => {
    overlays.loadDayOverlays.mockResolvedValue({
      reservations: new Map([
        [
          ROOM,
          [
            { status: "approved", date: "2026-11-16", slots: [5] },
            { status: "pending", date: "2026-11-16", slots: [6] },
          ],
        ],
      ]),
      blockedPeriods: new Map(),
    });
    expect(await createReservation(USER, valid, NOW)).toEqual({
      kind: "created",
      id: "new-id",
      ids: ["new-id"],
    });
  });

  it("無効な教室・存在しない教室・教室IDの形が違うものは ME109(DBを引かない)", async () => {
    db.room.findMany.mockResolvedValue([]);
    const none = await createReservation(USER, valid, NOW);
    expect(none).toMatchObject({ issues: [{ code: "ME109", field: "room" }] });

    db.room.findMany.mockClear();
    const bad = await createReservation(
      USER,
      { ...valid, roomId: "x'; DROP TABLE rooms;--" },
      NOW,
    );
    expect(bad).toMatchObject({ issues: [{ code: "ME109" }] });
    expect(db.room.findMany).not.toHaveBeenCalled();
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  it("形が違う入力は bad_request(DBに触らない)", async () => {
    for (const raw of [
      null,
      "x",
      {},
      { ...valid, date: "2026-02-30" },
      { ...valid, slots: ["9"] },
      { ...valid, slots: "5" },
      { ...valid, purpose: 1 },
    ]) {
      expect(await createReservation(USER, raw, NOW)).toEqual({
        kind: "bad_request",
      });
    }
    expect(db.room.findMany).not.toHaveBeenCalled();
  });

  it("枠は重ねず、並べて保存する。備考の前後の空白は取る", async () => {
    await createReservation(
      USER,
      { ...valid, slots: ["6", "5", "5"], note: "  メモ  " },
      NOW,
    );
    const data = db.reservation.create.mock.calls[0][0].data;
    expect(data.slots.create).toEqual([{ slot: 5 }, { slot: 6 }]);
    expect(data.note).toBe("メモ");
  });
});

describe("withdrawReservation", () => {
  const found = (status: string, date = "2026-11-16", slots = [5, 6]) =>
    db.reservation.findFirst.mockResolvedValue({
      date: new Date(`${date}T00:00:00Z`),
      status,
      slots: slots.map((slot) => ({ slot })),
    });

  it("自分の承認待ちを、開始前なら取り下げられる", async () => {
    found("PENDING");
    db.reservation.updateMany.mockResolvedValue({ count: 1 });
    expect(await withdrawReservation(USER, RESERVATION, NOW)).toEqual({
      kind: "withdrawn",
    });
    // 自分の予約・承認待ちのときだけ書き換える条件
    expect(db.reservation.updateMany).toHaveBeenCalledWith({
      where: { id: RESERVATION, applicantId: "user-1", status: "PENDING" },
      data: { status: "WITHDRAWN" },
    });
    expect(db.reservation.findFirst.mock.calls[0][0].where).toEqual({
      id: RESERVATION,
      applicantId: "user-1",
    });
  });

  it("人の予約や存在しない予約は not_found(書かない)", async () => {
    db.reservation.findFirst.mockResolvedValue(null);
    expect(await withdrawReservation(USER, RESERVATION, NOW)).toEqual({
      kind: "not_found",
    });
    for (const id of [
      undefined,
      null,
      5,
      {},
      "../etc",
      "x'; DROP TABLE y;--",
    ]) {
      expect(await withdrawReservation(USER, id, NOW)).toEqual({
        kind: "not_found",
      });
    }
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  it("対応済み・始まったあとは ME110(書かない)", async () => {
    for (const status of ["APPROVED", "REJECTED", "CANCELLED", "WITHDRAWN"]) {
      found(status);
      expect(await withdrawReservation(USER, RESERVATION, NOW)).toEqual({
        kind: "refused",
        message: MESSAGES.ME110,
      });
    }
    found("PENDING");
    expect(
      await withdrawReservation(
        USER,
        RESERVATION,
        new Date("2026-11-16T04:30:00Z"), // 13:30 ちょうど = 3限が始まる
      ),
    ).toEqual({ kind: "refused", message: MESSAGES.ME110 });
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  it("確認のあとに先生が先に対応していたら、書き換わらず ME110", async () => {
    found("PENDING");
    db.reservation.updateMany.mockResolvedValue({ count: 0 });
    expect(await withdrawReservation(USER, RESERVATION, NOW)).toEqual({
      kind: "refused",
      message: MESSAGES.ME110,
    });
  });
});

describe("createReservation: まとめて申請 (entries。2026-12-10)", () => {
  const entry = (over: Record<string, unknown> = {}) => ({
    date: "2026-11-16", // Monday
    slots: ["5", "6"],
    purpose: "自習",
    note: "",
    ...over,
  });
  const batch = (...entries: Record<string, unknown>[]) => ({
    roomId: ROOM,
    entries,
  });

  it("全部通れば、件の並びのまま、全部を 1 回の処理で作る。申請者・状態は、どの件も同じ", async () => {
    let n = 0;
    db.reservation.create.mockImplementation(async () => ({ id: `id-${++n}` }));
    const result = await createReservation(
      USER,
      batch(
        entry({ date: "2026-11-16", slots: ["1"], purpose: "就活" }),
        entry({ date: "2026-11-16", slots: ["4"], purpose: "自習" }),
        entry({ date: "2026-11-17", slots: ["4"], purpose: "自習" }),
        entry({
          date: "2026-11-18",
          slots: ["2", "4"].slice(0, 1),
          purpose: "就活",
        }),
      ),
      NOW,
    );
    expect(result).toEqual({
      kind: "created",
      id: "id-1",
      ids: ["id-1", "id-2", "id-3", "id-4"],
    });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.reservation.create).toHaveBeenCalledTimes(4);
    const written = db.reservation.create.mock.calls.map((c) => c[0].data);
    expect(
      written.map((d) => [d.date.toISOString().slice(0, 10), d.purpose]),
    ).toEqual([
      ["2026-11-16", "就活"],
      ["2026-11-16", "自習"],
      ["2026-11-17", "自習"],
      ["2026-11-18", "就活"],
    ]);
    for (const data of written) {
      expect(data).toMatchObject({
        roomId: ROOM,
        status: "PENDING",
        proxy: false,
        applicantId: "user-1",
        applicantName: "山田 太郎",
      });
    }
  });

  it("1 件でも確認に通らなければ、全部断る(何も作らない)。どの件かを、日付つきで出す", async () => {
    const result = await createReservation(
      USER,
      batch(
        entry({ date: "2026-11-16" }),
        entry({ date: "2026-11-16", slots: ["1", "3"] }), // 続いていない (ME104)
        entry({ date: "2026-11-17", purpose: "" }), // 用途なし (ME107)
      ),
      NOW,
    );
    expect(result.kind).toBe("invalid");
    if (result.kind !== "invalid") return;
    expect(result.issues.map((i) => [i.code, i.entry])).toEqual([
      ["ME104", 1],
      ["ME107", 2],
    ]);
    expect(result.issues[0].message).toMatch(/^2件目\(11\/16\(月\)\): /);
    expect(result.issues[1].message).toMatch(/^3件目\(11\/17\(火\)\): /);
    expect(db.reservation.create).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("日ごとの規則を、件の日付ごとに確かめる(過ぎた日・30 日より先の日が混じると、全部断る)", async () => {
    const result = await createReservation(
      USER,
      batch(
        entry({ date: "2026-11-16" }),
        entry({ date: "2026-11-09" }), // 過ぎた日 (ME103)
        entry({ date: "2027-02-01" }), // 30 日より先 (ME102)
      ),
      NOW,
    );
    expect(result.kind).toBe("invalid");
    if (result.kind !== "invalid") return;
    expect(result.issues.map((i) => [i.code, i.entry])).toEqual([
      ["ME103", 1],
      ["ME102", 2],
    ]);
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  it("同じ日で枠が重なる 2 件は、断る (ME112)。同じ日の別の枠は、よい", async () => {
    const overlap = await createReservation(
      USER,
      batch(entry({ slots: ["1", "2"] }), entry({ slots: ["2", "3"] })),
      NOW,
    );
    expect(overlap).toMatchObject({ kind: "invalid" });
    if (overlap.kind === "invalid") {
      expect(overlap.issues).toEqual([
        expect.objectContaining({ code: "ME112", entry: 1, field: "slots" }),
      ]);
      expect(overlap.issues[0].message).toContain("1件目と2件目");
    }
    expect(db.reservation.create).not.toHaveBeenCalled();
    const apart = await createReservation(
      USER,
      batch(entry({ slots: ["1"] }), entry({ slots: ["4"] })),
      NOW,
    );
    expect(apart.kind).toBe("created");
  });

  it("教室が使えないことは、1 回だけ出す(件の数だけ出さない)。DB の教室の確認も 1 回", async () => {
    db.room.findMany.mockResolvedValue([]);
    const result = await createReservation(
      USER,
      batch(
        entry(),
        entry({ date: "2026-11-17" }),
        entry({ date: "2026-11-18" }),
      ),
      NOW,
    );
    expect(result.kind).toBe("invalid");
    if (result.kind !== "invalid") return;
    expect(result.issues.filter((i) => i.code === "ME109")).toHaveLength(1);
    expect(db.room.findMany).toHaveBeenCalledTimes(1);
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  it("授業・使用止めは、件の日付で確かめる(ある日の授業で、その日の件だけ ME105)", async () => {
    db.lesson.findMany.mockImplementation(async ({ where }) =>
      where.date.toISOString().startsWith("2026-11-17")
        ? [
            {
              roomId: ROOM,
              startMinutes: 13 * 60 + 30,
              endMinutes: 15 * 60,
              cancelled: false,
              class: { name: "A" },
            },
          ]
        : [],
    );
    const result = await createReservation(
      USER,
      batch(
        entry({ date: "2026-11-16", slots: ["5", "6"] }),
        entry({ date: "2026-11-17", slots: ["5", "6"] }),
      ),
      NOW,
    );
    expect(result.kind).toBe("invalid");
    if (result.kind !== "invalid") return;
    expect(result.issues.map((i) => [i.code, i.entry])).toEqual([["ME105", 1]]);
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  it("授業の確認は、違う日ごとに 1 回ずつ(同じ日の件は、まとめて 1 回)", async () => {
    await createReservation(
      USER,
      batch(
        entry({ date: "2026-11-16", slots: ["1"] }),
        entry({ date: "2026-11-16", slots: ["4"] }),
        entry({ date: "2026-11-17", slots: ["1"] }),
      ),
      NOW,
    );
    expect(db.lesson.findMany).toHaveBeenCalledTimes(2);
  });

  it("上限(10 件)を超えたら、DB を引かずに断る。10 件ちょうどは通る。0 件は断る", async () => {
    const same = (n: number) =>
      batch(
        ...Array.from({ length: n }, (_, i) =>
          entry({
            date: `2026-11-${16 + (i % 7)}`,
            slots: [String((i % 8) + 1)],
          }),
        ),
      );
    expect(await createReservation(USER, same(11), NOW)).toEqual({
      kind: "bad_request",
    });
    expect(await createReservation(USER, batch(), NOW)).toEqual({
      kind: "bad_request",
    });
    expect(db.room.findMany).not.toHaveBeenCalled();
    expect((await createReservation(USER, same(10), NOW)).kind).not.toBe(
      "bad_request",
    );
  });

  it("本文に、申請者・状態・代理の印を付けた件があっても、使わない", async () => {
    await createReservation(
      USER,
      batch({
        ...entry(),
        applicantId: "someone-else",
        status: "APPROVED",
        proxy: true,
      }),
      NOW,
    );
    expect(db.reservation.create.mock.calls[0][0].data).toMatchObject({
      status: "PENDING",
      proxy: false,
      applicantId: "user-1",
    });
  });

  it("途中で作るのに失敗したら、全部なし(1 回の処理の失敗が、そのまま出る)", async () => {
    db.$transaction.mockRejectedValueOnce(new Error("db down"));
    await expect(
      createReservation(
        USER,
        batch(entry(), entry({ date: "2026-11-17" })),
        NOW,
      ),
    ).rejects.toThrow("db down");
  });
});

describe("createReservation: 件ごとの教室 (2026-12-11)", () => {
  const ROOM2 = "7c1a3b4d-9b5f-4b4a-9b6d-2f7b1b2e4c22";
  const entry = (roomId: string, over: Record<string, unknown> = {}) => ({
    roomId,
    date: "2026-11-16", // Monday
    slots: ["5", "6"],
    purpose: "自習",
    note: "",
    ...over,
  });
  const twoRooms = () =>
    db.room.findMany.mockResolvedValue([
      { id: ROOM, name: "101" },
      { id: ROOM2, name: "302" },
    ]);

  it("教室が違う件を、1 回の処理でまとめて作る。件ごとの教室で保存し、教室の確認は 1 回で読む", async () => {
    twoRooms();
    let n = 0;
    db.reservation.create.mockImplementation(async () => ({ id: `id-${++n}` }));
    const result = await createReservation(
      USER,
      {
        entries: [
          entry(ROOM),
          entry(ROOM2, { date: "2026-11-17", slots: ["1"] }),
          entry(ROOM2, { date: "2026-11-17", slots: ["4"] }),
        ],
      },
      NOW,
    );
    expect(result).toEqual({
      kind: "created",
      id: "id-1",
      ids: ["id-1", "id-2", "id-3"],
    });
    expect(db.room.findMany).toHaveBeenCalledTimes(1);
    expect(
      db.room.findMany.mock.calls[0][0].where.id.in.slice().sort(),
    ).toEqual([ROOM, ROOM2].sort());
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(
      db.reservation.create.mock.calls.map((c) => c[0].data.roomId),
    ).toEqual([ROOM, ROOM2, ROOM2]);
  });

  it("別の教室なら、同じ日・同じ枠でも、断らない。同じ教室なら、断る (ME112)", async () => {
    twoRooms();
    const apart = await createReservation(
      USER,
      { entries: [entry(ROOM), entry(ROOM2)] },
      NOW,
    );
    expect(apart.kind).toBe("created");
    const same = await createReservation(
      USER,
      { entries: [entry(ROOM), entry(ROOM2), entry(ROOM)] },
      NOW,
    );
    expect(same.kind).toBe("invalid");
    if (same.kind === "invalid") {
      expect(same.issues).toEqual([
        expect.objectContaining({ code: "ME112", entry: 2 }),
      ]);
    }
  });

  it("授業・使用止めは、教室×日付ごとに確かめる(教室ごとに別の読み込み)。理由に教室名が付く", async () => {
    twoRooms();
    db.lesson.findMany.mockImplementation(async ({ where }) =>
      where.roomId === ROOM2
        ? [
            {
              roomId: ROOM2,
              startMinutes: 13 * 60 + 30,
              endMinutes: 15 * 60,
              cancelled: false,
              class: { name: "A" },
            },
          ]
        : [],
    );
    const result = await createReservation(
      USER,
      {
        entries: [
          entry(ROOM, { slots: ["5"] }),
          entry(ROOM2, { slots: ["5"] }),
        ],
      },
      NOW,
    );
    expect(result.kind).toBe("invalid");
    if (result.kind !== "invalid") return;
    expect(result.issues.map((i) => [i.code, i.entry])).toEqual([["ME105", 1]]);
    expect(result.issues[0].message).toMatch(/^2件目\(302 11\/16\(月\)\): /);
    expect(db.lesson.findMany).toHaveBeenCalledTimes(2);
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  it("使えない教室が混じると、その教室の件だけ ME109(教室ごとに 1 回)。全部断る", async () => {
    // ROOM2 は、DB にない・無効
    const result = await createReservation(
      USER,
      {
        entries: [
          entry(ROOM),
          entry(ROOM2),
          entry(ROOM2, { date: "2026-11-17" }),
        ],
      },
      NOW,
    );
    expect(result.kind).toBe("invalid");
    if (result.kind !== "invalid") return;
    expect(result.issues.map((i) => [i.code, i.entry])).toEqual([["ME109", 1]]);
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  it("教室の ID の形が違う件は、DB の教室の確認に出さず、ME109。ほかの教室の件は、そのまま確かめる", async () => {
    const result = await createReservation(
      USER,
      { entries: [entry(ROOM), entry("not-a-uuid")] },
      NOW,
    );
    expect(result.kind).toBe("invalid");
    expect(db.room.findMany.mock.calls[0][0].where.id.in).toEqual([ROOM]);
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  it("教室は、有効なものだけを引く(無効な教室は、DB の条件で外す)", async () => {
    await createReservation(USER, { entries: [entry(ROOM)] }, NOW);
    expect(db.room.findMany.mock.calls[0][0].where).toEqual({
      id: { in: [ROOM] },
      active: true,
    });
  });

  it("全部の件に教室がなく、全体の roomId もなければ、bad_request", async () => {
    expect(
      await createReservation(
        USER,
        {
          entries: [
            { date: "2026-11-16", slots: ["1"], purpose: "自習", note: "" },
          ],
        },
        NOW,
      ),
    ).toEqual({ kind: "bad_request" });
    expect(db.room.findMany).not.toHaveBeenCalled();
  });
});
