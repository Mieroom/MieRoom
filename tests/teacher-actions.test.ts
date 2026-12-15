import { beforeEach, describe, expect, it, vi } from "vitest";
import { MESSAGES } from "@/lib/messages";

// 先生の操作 (承認・却下・取消・代理入力・使用止め). The database is replaced by a small
// stand-in so that what is written, and what is not, can be seen.

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({
  room: { findFirst: vi.fn(), findMany: vi.fn() },
  lesson: { findMany: vi.fn() },
  reservation: {
    findUnique: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
    findMany: vi.fn(),
  },
  roomBlock: { create: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
  $transaction: vi.fn(async (operations: Promise<unknown>[]) =>
    Promise.all(operations),
  ),
}));
vi.mock("@/lib/server/db", () => ({ getDb: () => db }));
vi.mock("@/lib/server/queries/common", () => ({
  listSchoolClosures: vi.fn().mockResolvedValue([]),
}));
const students = vi.hoisted(() => ({ findSelectableStudent: vi.fn() }));
vi.mock("@/lib/server/requesters", () => ({
  findSelectableStudent: students.findSelectableStudent,
}));
const facts = vi.hoisted(() => ({ loadApprovalFacts: vi.fn() }));
vi.mock("@/lib/server/queries/review", () => ({
  loadApprovalFacts: facts.loadApprovalFacts,
}));
const overlays = vi.hoisted(() => ({ loadDayOverlays: vi.fn() }));
vi.mock("@/lib/server/queries/reservations", () => ({
  loadDayOverlays: overlays.loadDayOverlays,
  toStored: (status: string) => status.toLowerCase(),
}));

import { ALL_FREE } from "@/lib/domain/room-status";
import {
  approveReservation,
  cancelReservation,
  createBlock,
  createProxyReservation,
  rejectReservation,
  releaseBlock,
} from "@/lib/server/teacher-actions";

const ROOM = "5b0f2f3a-8a4e-4a39-8a5c-1e6a0a1d3b11";
const ID = "9c1d7e22-0d0e-4a7e-9a55-0f7b1d2a8c33";
const TEACHER = {
  id: "teacher-1",
  name: "田村 先生",
  role: "teacher" as const,
};
const NOW = new Date("2026-11-10T00:00:00Z"); // 11/10 9:00 (Japan)

const found = (status: string, date = "2026-11-16", slots = [5, 6]) =>
  db.reservation.findUnique.mockResolvedValue({
    id: ID,
    roomId: ROOM,
    status,
    date: new Date(`${date}T00:00:00Z`),
    slots: slots.map((slot) => ({ slot })),
  });

const clean = {
  fixedSlotStatuses: { ...ALL_FREE },
  undecidedClasses: [] as string[],
  otherPending: 0,
  otherApproved: false,
  homeroomClassesWithUndecidedLesson: [] as string[],
};
const withFacts = (override: Partial<typeof clean> = {}) =>
  facts.loadApprovalFacts.mockResolvedValue(
    new Map([
      ["r", { ...clean, ...override }],
      ["p0", { ...clean, ...override }],
      ["p1", { ...clean, ...override }],
      ["p2", { ...clean, ...override }],
    ]),
  );

beforeEach(() => {
  vi.clearAllMocks();
  withFacts();
  db.reservation.updateMany.mockResolvedValue({ count: 1 });
  db.reservation.create.mockResolvedValue({ id: "new-id" });
  db.room.findFirst.mockResolvedValue({ id: ROOM });
  db.room.findMany.mockResolvedValue([{ id: ROOM, name: "101" }]);
  db.lesson.findMany.mockResolvedValue([]);
  db.roomBlock.findMany.mockResolvedValue([]);
  db.reservation.findMany.mockResolvedValue([]);
  overlays.loadDayOverlays.mockResolvedValue({
    reservations: new Map(),
    blockedPeriods: new Map(),
  });
});

describe("approveReservation", () => {
  it("条件を満たせば承認する。対応した先生は、ログイン中の先生と今の時刻", async () => {
    found("PENDING");
    expect(await approveReservation(TEACHER, ID, false, NOW)).toEqual({
      kind: "done",
      notice: "MI201",
    });
    expect(db.reservation.updateMany).toHaveBeenCalledWith({
      where: { id: ID, status: "PENDING" },
      data: {
        status: "APPROVED",
        handledById: "teacher-1",
        handledByName: "田村 先生",
        handledAt: NOW,
      },
    });
  });

  it("未入力のクラスがあれば、承認しない(ME201、クラス名つき)", async () => {
    found("PENDING");
    withFacts({ undecidedClasses: ["A組", "B組"] });
    expect(await approveReservation(TEACHER, ID, false, NOW)).toEqual({
      kind: "refused",
      message: MESSAGES.ME201("A組、B組"),
    });
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  it("あとから授業・使用止めが入っていれば、承認しない(ME202、ME203)", async () => {
    found("PENDING");
    withFacts({
      fixedSlotStatuses: {
        ...ALL_FREE,
        5: { kind: "lesson", className: "A組" },
      },
    });
    expect(await approveReservation(TEACHER, ID, false, NOW)).toMatchObject({
      kind: "refused",
      message: MESSAGES.ME202,
    });
    withFacts({ fixedSlotStatuses: { ...ALL_FREE, 6: { kind: "blocked" } } });
    expect(await approveReservation(TEACHER, ID, false, NOW)).toMatchObject({
      kind: "refused",
      message: MESSAGES.ME203,
    });
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  it("最初の枠が始まっていたら、承認しない(ME204)", async () => {
    found("PENDING");
    expect(
      await approveReservation(
        TEACHER,
        ID,
        false,
        new Date("2026-11-16T04:30:00Z"),
      ),
    ).toEqual({ kind: "refused", message: MESSAGES.ME204 });
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  it("同じ枠に承認済みがあれば、確認(MC201)が要る。確認したあとは承認できる", async () => {
    found("PENDING");
    withFacts({ otherApproved: true });
    expect(await approveReservation(TEACHER, ID, false, NOW)).toEqual({
      kind: "confirm",
      message: MESSAGES.MC201,
    });
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
    expect(await approveReservation(TEACHER, ID, true, NOW)).toEqual({
      kind: "done",
      notice: "MI201",
    });
  });

  it("ほかの先生が先に対応していたら ME902(書かない / 書き込みが0件でも ME902)", async () => {
    found("REJECTED");
    expect(await approveReservation(TEACHER, ID, false, NOW)).toEqual({
      kind: "refused",
      message: MESSAGES.ME902,
    });
    expect(db.reservation.updateMany).not.toHaveBeenCalled();

    found("PENDING");
    db.reservation.updateMany.mockResolvedValue({ count: 0 });
    expect(await approveReservation(TEACHER, ID, false, NOW)).toEqual({
      kind: "refused",
      message: MESSAGES.ME902,
    });
  });

  it("存在しない・形が違う ID は not_found(DBに触らない)", async () => {
    db.reservation.findUnique.mockResolvedValue(null);
    expect(await approveReservation(TEACHER, ID, false, NOW)).toEqual({
      kind: "not_found",
    });
    db.reservation.findUnique.mockClear();
    for (const id of [undefined, null, 1, {}, "x'; DROP TABLE y;--"]) {
      expect(await approveReservation(TEACHER, id, false, NOW)).toEqual({
        kind: "not_found",
      });
    }
    expect(db.reservation.findUnique).not.toHaveBeenCalled();
  });
});

describe("rejectReservation / cancelReservation", () => {
  it("却下: 承認待ちで開始前なら却下する。条件つきの書き込み", async () => {
    found("PENDING");
    expect(await rejectReservation(TEACHER, ID, NOW)).toEqual({
      kind: "done",
      notice: "MI202",
    });
    expect(db.reservation.updateMany).toHaveBeenCalledWith({
      where: { id: ID, status: "PENDING" },
      data: expect.objectContaining({
        status: "REJECTED",
        handledById: "teacher-1",
      }),
    });
  });

  it("却下: 始まったら ME204、対応済みなら ME902", async () => {
    found("PENDING");
    expect(
      await rejectReservation(TEACHER, ID, new Date("2026-11-16T04:30:00Z")),
    ).toEqual({ kind: "refused", message: MESSAGES.ME204 });
    found("APPROVED");
    expect(await rejectReservation(TEACHER, ID, NOW)).toEqual({
      kind: "refused",
      message: MESSAGES.ME902,
    });
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  it("取消: 承認済みを、開始前に取り消す", async () => {
    found("APPROVED");
    expect(await cancelReservation(TEACHER, ID, NOW)).toEqual({
      kind: "done",
      notice: "MI203",
    });
    expect(db.reservation.updateMany).toHaveBeenCalledWith({
      where: { id: ID, status: "APPROVED" },
      data: expect.objectContaining({ status: "CANCELLED" }),
    });
  });

  it("取消: 始まったら ME205(遅れて始めることがあるため)、承認済みでなければ ME902", async () => {
    found("APPROVED");
    expect(
      await cancelReservation(TEACHER, ID, new Date("2026-11-16T04:30:00Z")),
    ).toEqual({ kind: "refused", message: MESSAGES.ME205 });
    found("PENDING");
    expect(await cancelReservation(TEACHER, ID, NOW)).toEqual({
      kind: "refused",
      message: MESSAGES.ME902,
    });
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });
});

describe("createProxyReservation (代理入力)", () => {
  const input = {
    roomId: ROOM,
    date: "2026-11-16",
    slots: ["5", "6"],
    purpose: "就活",
    note: "",
    requesterName: "山田",
  };

  it("その場で承認済み。申請者も対応者も、ログイン中の先生。代理の印が付く", async () => {
    expect(await createProxyReservation(TEACHER, input, false, NOW)).toEqual({
      kind: "created",
      id: "new-id",
      ids: ["new-id"],
    });
    const data = db.reservation.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      status: "APPROVED",
      proxy: true,
      applicantId: "teacher-1",
      applicantName: "田村 先生",
      requesterName: "山田",
      handledById: "teacher-1",
      handledByName: "田村 先生",
      handledAt: NOW,
    });
  });

  describe("依頼者 (R4-9)", () => {
    beforeEach(() => students.findSelectableStudent.mockReset());

    it("生徒を選ぶと、申請者がその生徒になる。対応した先生は、入れた先生のまま", async () => {
      students.findSelectableStudent.mockResolvedValue({
        id: "stu-1",
        name: "山田 太郎",
      });
      const { requesterName: _ignored, ...base } = input;
      void _ignored;
      expect(
        await createProxyReservation(
          TEACHER,
          { ...base, requesterId: "stu-1" },
          false,
          NOW,
        ),
      ).toEqual({ kind: "created", id: "new-id", ids: ["new-id"] });
      expect(students.findSelectableStudent).toHaveBeenCalledWith(
        "stu-1",
        "teacher-1",
      );
      expect(db.reservation.create.mock.calls[0][0].data).toMatchObject({
        status: "APPROVED",
        proxy: true,
        applicantId: "stu-1",
        applicantName: "山田 太郎",
        requesterName: null,
        handledById: "teacher-1",
        handledByName: "田村 先生",
      });
    });

    it("選べない人 (生徒でない・いない・先生本人) は ME521。何も書かない", async () => {
      students.findSelectableStudent.mockResolvedValue(null);
      const { requesterName: _ignored, ...base } = input;
      void _ignored;
      expect(
        await createProxyReservation(
          TEACHER,
          { ...base, requesterId: "someone" },
          false,
          NOW,
        ),
      ).toMatchObject({
        kind: "invalid",
        issues: [
          { code: "ME521", field: "requester", message: MESSAGES.ME521 },
        ],
      });
      expect(db.reservation.create).not.toHaveBeenCalled();
    });

    it("ID の NUL は取ってから、生徒を探す (NUL のまま DB に渡すと 500 になっていた)", async () => {
      students.findSelectableStudent.mockResolvedValue(null);
      const { requesterName: _ignored, ...base } = input;
      void _ignored;
      await createProxyReservation(
        TEACHER,
        { ...base, requesterId: "stu\u0000-1" },
        false,
        NOW,
      );
      expect(students.findSelectableStudent).toHaveBeenCalledWith(
        "stu-1",
        "teacher-1",
      );
    });

    it("生徒を選んだら、文字の名前は使わない (選んだ生徒が優先)", async () => {
      students.findSelectableStudent.mockResolvedValue({
        id: "stu-1",
        name: "山田 太郎",
      });
      await createProxyReservation(
        TEACHER,
        { ...input, requesterId: "stu-1", requesterName: "別の人" },
        false,
        NOW,
      );
      expect(db.reservation.create.mock.calls[0][0].data).toMatchObject({
        applicantId: "stu-1",
        requesterName: null,
      });
    });

    it("選ばず、名前も空なら ME501 (必須)", async () => {
      const { requesterName: _ignored, ...base } = input;
      void _ignored;
      for (const value of [undefined, "", "   ", "\u0000\n"]) {
        const result = await createProxyReservation(
          TEACHER,
          { ...base, requesterName: value },
          false,
          NOW,
        );
        expect(result, String(value)).toMatchObject({
          kind: "invalid",
          issues: [
            { code: "ME501", field: "requester", message: MESSAGES.ME501 },
          ],
        });
      }
      expect(db.reservation.create).not.toHaveBeenCalled();
    });

    it("名前は 20 文字まで (ME504)。前後の空白と制御文字は取る", async () => {
      const long = await createProxyReservation(
        TEACHER,
        { ...input, requesterName: "あ".repeat(21) },
        false,
        NOW,
      );
      expect(long).toMatchObject({
        kind: "invalid",
        issues: [{ code: "ME504", message: MESSAGES.ME504(20) }],
      });
      expect(db.reservation.create).not.toHaveBeenCalled();
      await createProxyReservation(
        TEACHER,
        { ...input, requesterName: "  \u0007" + "い".repeat(20) + " " },
        false,
        NOW,
      );
      expect(db.reservation.create.mock.calls[0][0].data.requesterName).toBe(
        "い".repeat(20),
      );
    });
  });

  it("本文で申請者・状態を指定しても、使わない", async () => {
    await createProxyReservation(
      TEACHER,
      {
        ...input,
        applicantId: "x",
        status: "PENDING",
        proxy: false,
        handledById: "y",
      },
      false,
      NOW,
    );
    expect(db.reservation.create.mock.calls[0][0].data).toMatchObject({
      status: "APPROVED",
      proxy: true,
      applicantId: "teacher-1",
      handledById: "teacher-1",
    });
  });

  it("申請と同じ確認(締め切り・授業・使用止め)をする。通らなければ書かない", async () => {
    const late = await createProxyReservation(
      TEACHER,
      input,
      false,
      new Date("2026-11-13T03:00:00Z"), // 金曜 12:00
    );
    expect(late).toMatchObject({
      kind: "invalid",
      issues: [{ code: "ME101" }],
    });
    db.lesson.findMany.mockResolvedValue([
      {
        roomId: ROOM,
        startMinutes: 13 * 60 + 30,
        endMinutes: 15 * 60,
        cancelled: false,
        class: { name: "A組" },
      },
    ]);
    expect(
      await createProxyReservation(TEACHER, input, false, NOW),
    ).toMatchObject({
      issues: [{ code: "ME105" }],
    });
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  it("時間割が未定の日はできない(ME201)", async () => {
    withFacts({ undecidedClasses: ["A組"] });
    expect(
      await createProxyReservation(TEACHER, input, false, NOW),
    ).toMatchObject({
      kind: "invalid",
      issues: [{ code: "ME201", message: MESSAGES.ME201("A組") }],
    });
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  it("同じ枠に承認済みがあれば、確認(MC201)のあとに保存する", async () => {
    withFacts({ otherApproved: true });
    expect(await createProxyReservation(TEACHER, input, false, NOW)).toEqual({
      kind: "confirm",
      message: MESSAGES.MC201,
    });
    expect(db.reservation.create).not.toHaveBeenCalled();
    expect(await createProxyReservation(TEACHER, input, true, NOW)).toEqual({
      kind: "created",
      id: "new-id",
      ids: ["new-id"],
    });
  });
});

describe("使用止め", () => {
  const input = {
    roomId: ROOM,
    startDate: "2026-11-20",
    startPeriod: "3",
    endDate: "2026-11-21",
    endPeriod: "2",
  };

  it("設定できる。設定した先生の氏名をコピーして持ち、重なる数を返す(止めない)", async () => {
    db.reservation.findMany.mockResolvedValue([
      { date: new Date("2026-11-20T00:00:00Z"), slots: [{ slot: 5 }] },
      { date: new Date("2026-11-22T00:00:00Z"), slots: [{ slot: 5 }] },
    ]);
    db.lesson.findMany.mockResolvedValue([
      {
        date: new Date("2026-11-21T00:00:00Z"),
        startMinutes: 11 * 60,
        endMinutes: 12 * 60 + 30,
      },
    ]);
    expect(await createBlock(TEACHER, input, NOW)).toEqual({
      kind: "created",
      reservations: 1,
      lessons: 1,
    });
    expect(db.roomBlock.create.mock.calls[0][0].data).toMatchObject({
      roomId: ROOM,
      startPeriod: 3,
      endPeriod: 2,
      setById: "teacher-1",
      setByName: "田村 先生",
    });
    // 承認済みの予約は、自動では取り消さない
    expect(db.reservation.updateMany).not.toHaveBeenCalled();
  });

  it("終了が開始より前(ME301)、始まった時限(ME302)は設定できない", async () => {
    expect(
      await createBlock(TEACHER, { ...input, endDate: "2026-11-19" }, NOW),
    ).toEqual({ kind: "invalid", message: MESSAGES.ME301 });
    expect(
      await createBlock(
        TEACHER,
        {
          ...input,
          startDate: "2026-11-10",
          startPeriod: "1",
          endDate: "2026-11-10",
        },
        NOW, // 11/10 9:00 → 1限は 9:15 開始なので、まだ指定できる
      ),
    ).toMatchObject({ kind: "created" });
    db.roomBlock.create.mockClear();
    expect(
      await createBlock(
        TEACHER,
        {
          ...input,
          startDate: "2026-11-10",
          startPeriod: "1",
          endDate: "2026-11-10",
        },
        new Date("2026-11-10T00:15:00Z"), // 9:15 ちょうど = 始まった
      ),
    ).toEqual({ kind: "invalid", message: MESSAGES.ME302 });
    expect(db.roomBlock.create).not.toHaveBeenCalled();
  });

  it("無効・存在しない教室は ME109。形が違う入力は bad_request", async () => {
    db.room.findFirst.mockResolvedValue(null);
    expect(await createBlock(TEACHER, input, NOW)).toEqual({
      kind: "invalid",
      message: MESSAGES.ME109,
    });
    for (const raw of [
      null,
      {},
      { ...input, startPeriod: "5" },
      { ...input, startPeriod: "0" },
      { ...input, startDate: "2026-02-30" },
    ]) {
      expect(await createBlock(TEACHER, raw, NOW)).toEqual({
        kind: "bad_request",
      });
    }
    expect(db.roomBlock.create).not.toHaveBeenCalled();
  });

  it("長すぎる期間は ME303(開始から 400 日まで。14-24 #1)。400 日目は通る(教室の確認に進む)", async () => {
    db.room.findFirst.mockResolvedValue(null);
    // 開始は 2026-11-20。400 日後は 2027-12-25、401 日後は 2027-12-26。
    expect(
      await createBlock(TEACHER, { ...input, endDate: "2027-12-25" }, NOW),
    ).toEqual({ kind: "invalid", message: MESSAGES.ME109 });
    expect(
      await createBlock(TEACHER, { ...input, endDate: "2027-12-26" }, NOW),
    ).toEqual({ kind: "invalid", message: MESSAGES.ME303 });
    expect(
      await createBlock(TEACHER, { ...input, endDate: "2028-11-20" }, NOW),
    ).toEqual({ kind: "invalid", message: MESSAGES.ME303 });
    expect(db.roomBlock.create).not.toHaveBeenCalled();
  });

  it("解除: 行があれば消す。なければ not_found。形が違う ID は DB に触らない", async () => {
    db.roomBlock.deleteMany.mockResolvedValue({ count: 1 });
    expect(await releaseBlock(ID)).toBe("released");
    db.roomBlock.deleteMany.mockResolvedValue({ count: 0 });
    expect(await releaseBlock(ID)).toBe("not_found");
    db.roomBlock.deleteMany.mockClear();
    for (const id of [undefined, null, 5, "x' OR 1=1"]) {
      expect(await releaseBlock(id)).toBe("not_found");
    }
    expect(db.roomBlock.deleteMany).not.toHaveBeenCalled();
  });
});

describe("createProxyReservation: まとめて代理入力 (entries。2026-12-10)", () => {
  const entry = (over: Record<string, unknown> = {}) => ({
    date: "2026-11-16",
    slots: ["5"],
    purpose: "就活",
    note: "",
    ...over,
  });
  const batch = (...entries: Record<string, unknown>[]) => ({
    roomId: ROOM,
    requesterName: "山田",
    entries,
  });

  it("全部通れば、全部をその場で承認済みで、1 回の処理で作る。依頼者・対応者は、どの件も同じ", async () => {
    let n = 0;
    db.reservation.create.mockImplementation(async () => ({ id: `id-${++n}` }));
    const result = await createProxyReservation(
      TEACHER,
      batch(
        entry({ date: "2026-11-16", slots: ["1"] }),
        entry({ date: "2026-11-16", slots: ["4"], purpose: "自習" }),
        entry({ date: "2026-11-17", slots: ["2", "3"] }),
      ),
      false,
      NOW,
    );
    expect(result).toEqual({
      kind: "created",
      id: "id-1",
      ids: ["id-1", "id-2", "id-3"],
    });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    const written = db.reservation.create.mock.calls.map((c) => c[0].data);
    expect(written).toHaveLength(3);
    for (const data of written) {
      expect(data).toMatchObject({
        status: "APPROVED",
        proxy: true,
        applicantId: "teacher-1",
        requesterName: "山田",
        handledById: "teacher-1",
      });
    }
    expect(written.map((d) => d.purpose)).toEqual(["就活", "自習", "就活"]);
  });

  it("承認済みと重なる件がいくつあっても、確認 (MC201) は 1 回。確認したあとに、全部を作る", async () => {
    withFacts({ otherApproved: true });
    const input = batch(entry(), entry({ date: "2026-11-17" }));
    expect(await createProxyReservation(TEACHER, input, false, NOW)).toEqual({
      kind: "confirm",
      message: MESSAGES.MC201,
    });
    expect(db.reservation.create).not.toHaveBeenCalled();
    const done = await createProxyReservation(TEACHER, input, true, NOW);
    expect(done).toMatchObject({ kind: "created" });
    expect(db.reservation.create).toHaveBeenCalledTimes(2);
  });

  it("承認済みと重なるのが 2 件目だけでも、確認 (MC201) を出す(どの件でも)", async () => {
    facts.loadApprovalFacts.mockResolvedValue(
      new Map([
        ["p0", { ...clean }],
        ["p1", { ...clean, otherApproved: true }],
      ]),
    );
    const input = batch(entry(), entry({ date: "2026-11-17" }));
    expect(await createProxyReservation(TEACHER, input, false, NOW)).toEqual({
      kind: "confirm",
      message: MESSAGES.MC201,
    });
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  it("時間割が未定のクラスがある日は、その件だけ ME201(件の番号と日付つき)。全部断る", async () => {
    facts.loadApprovalFacts.mockResolvedValue(
      new Map([
        ["p0", { ...clean }],
        ["p1", { ...clean, undecidedClasses: ["医療情報1年", "大学併修2年"] }],
      ]),
    );
    const result = await createProxyReservation(
      TEACHER,
      batch(entry(), entry({ date: "2026-11-17" })),
      false,
      NOW,
    );
    expect(result.kind).toBe("invalid");
    if (result.kind !== "invalid") return;
    expect(result.issues).toEqual([
      expect.objectContaining({ code: "ME201", entry: 1 }),
    ]);
    expect(result.issues[0].message).toMatch(/^2件目\(11\/17\(火\)\): /);
    expect(result.issues[0].message).toContain("医療情報1年、大学併修2年");
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  it("承認の確認に使う事実は、件ごとに、日付と枠で引く(件の数だけ)", async () => {
    await createProxyReservation(
      TEACHER,
      batch(
        entry({ date: "2026-11-16", slots: ["1"] }),
        entry({ date: "2026-11-17", slots: ["2", "3"] }),
      ),
      false,
      NOW,
    );
    const asked = facts.loadApprovalFacts.mock.calls[0][0];
    expect(asked).toEqual([
      { key: "p0", roomId: ROOM, date: "2026-11-16", slots: [1] },
      { key: "p1", roomId: ROOM, date: "2026-11-17", slots: [2, 3] },
    ]);
  });

  it("申請の確認に通らない件があれば、承認の確認(DB)まで進まず、全部断る。依頼者がなくても、全部断る", async () => {
    const bad = await createProxyReservation(
      TEACHER,
      batch(entry(), entry({ slots: ["1", "3"], date: "2026-11-17" })),
      false,
      NOW,
    );
    expect(bad.kind).toBe("invalid");
    expect(facts.loadApprovalFacts).not.toHaveBeenCalled();
    expect(db.reservation.create).not.toHaveBeenCalled();
    const noRequester = await createProxyReservation(
      TEACHER,
      { roomId: ROOM, entries: [entry(), entry({ date: "2026-11-17" })] },
      false,
      NOW,
    );
    expect(noRequester.kind).toBe("invalid");
    if (noRequester.kind === "invalid") {
      expect(noRequester.issues.map((i) => i.code)).toEqual(["ME501"]);
    }
    expect(db.reservation.create).not.toHaveBeenCalled();
  });

  it("11 件以上・0 件は、断る(bad_request)", async () => {
    const many = batch(
      ...Array.from({ length: 11 }, (_, i) =>
        entry({
          date: `2026-11-${16 + (i % 7)}`,
          slots: [String((i % 8) + 1)],
        }),
      ),
    );
    expect(await createProxyReservation(TEACHER, many, false, NOW)).toEqual({
      kind: "bad_request",
    });
    expect(await createProxyReservation(TEACHER, batch(), false, NOW)).toEqual({
      kind: "bad_request",
    });
    expect(db.reservation.create).not.toHaveBeenCalled();
  });
});

describe("createProxyReservation: 件ごとの教室 (2026-12-11)", () => {
  const ROOM2 = "7c1a3b4d-9b5f-4b4a-9b6d-2f7b1b2e4c22";
  const entry = (roomId: string, over: Record<string, unknown> = {}) => ({
    roomId,
    date: "2026-11-16",
    slots: ["5"],
    purpose: "就活",
    note: "",
    ...over,
  });
  const body = (...entries: Record<string, unknown>[]) => ({
    requesterName: "山田",
    entries,
  });
  const twoRooms = () =>
    db.room.findMany.mockResolvedValue([
      { id: ROOM, name: "101" },
      { id: ROOM2, name: "302" },
    ]);

  it("教室が違う件を、全部その場で承認済みで、1 回の処理で作る。承認の確認の事実は、件の教室で引く", async () => {
    twoRooms();
    let n = 0;
    db.reservation.create.mockImplementation(async () => ({ id: `id-${++n}` }));
    const result = await createProxyReservation(
      TEACHER,
      body(
        entry(ROOM),
        entry(ROOM2, { date: "2026-11-17", slots: ["1", "2"] }),
      ),
      false,
      NOW,
    );
    expect(result).toEqual({
      kind: "created",
      id: "id-1",
      ids: ["id-1", "id-2"],
    });
    expect(facts.loadApprovalFacts.mock.calls[0][0]).toEqual([
      { key: "p0", roomId: ROOM, date: "2026-11-16", slots: [5] },
      { key: "p1", roomId: ROOM2, date: "2026-11-17", slots: [1, 2] },
    ]);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(
      db.reservation.create.mock.calls.map((c) => c[0].data.roomId),
    ).toEqual([ROOM, ROOM2]);
    expect(
      db.reservation.create.mock.calls.every(
        (c) => c[0].data.status === "APPROVED" && c[0].data.proxy === true,
      ),
    ).toBe(true);
  });

  it("時間割が未定の日の理由には、教室名が付く(教室が複数のとき)", async () => {
    twoRooms();
    facts.loadApprovalFacts.mockResolvedValue(
      new Map([
        ["p0", { ...clean }],
        ["p1", { ...clean, undecidedClasses: ["医療情報1年"] }],
      ]),
    );
    const result = await createProxyReservation(
      TEACHER,
      body(entry(ROOM), entry(ROOM2, { date: "2026-11-17" })),
      false,
      NOW,
    );
    expect(result.kind).toBe("invalid");
    if (result.kind !== "invalid") return;
    expect(result.issues[0].message).toMatch(/^2件目\(302 11\/17\(火\)\): /);
  });

  it("承認済みと重なる件が、どの教室にあっても、確認 (MC201) は 1 回", async () => {
    twoRooms();
    facts.loadApprovalFacts.mockResolvedValue(
      new Map([
        ["p0", { ...clean, otherApproved: true }],
        ["p1", { ...clean, otherApproved: true }],
      ]),
    );
    const asked = await createProxyReservation(
      TEACHER,
      body(entry(ROOM), entry(ROOM2)),
      false,
      NOW,
    );
    expect(asked).toEqual({ kind: "confirm", message: expect.any(String) });
    expect(db.reservation.create).not.toHaveBeenCalled();
    const done = await createProxyReservation(
      TEACHER,
      body(entry(ROOM), entry(ROOM2)),
      true,
      NOW,
    );
    expect(done.kind).toBe("created");
  });

  it("使えない教室が混じると、全部断る(承認の確認まで進まない)", async () => {
    const result = await createProxyReservation(
      TEACHER,
      body(entry(ROOM), entry(ROOM2)),
      false,
      NOW,
    );
    expect(result.kind).toBe("invalid");
    if (result.kind === "invalid") {
      expect(result.issues.map((i) => [i.code, i.entry])).toEqual([
        ["ME109", 1],
      ]);
    }
    expect(facts.loadApprovalFacts).not.toHaveBeenCalled();
    expect(db.reservation.create).not.toHaveBeenCalled();
  });
});
