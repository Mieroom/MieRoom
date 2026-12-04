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
import { MESSAGES } from "@/lib/messages";
import { closeDatabase, resetDatabase, testDb } from "./support/db";
import { ID, USERS, seedBase, type TestRole } from "./support/fixtures";

// T-PRX: 代理入力の依頼者 (R4-9)。生徒を選ぶと、申請者がその生徒になり、その生徒の「自分の予約」に出る。
// 名前を文字で入れると、依頼者の名前が残る。先生・管理者・先生本人は、選べない。本物のデータベースで。
// 「いま」は 2026-11-10(火) 10:00。11/16(月)の枠を使う (11/12-13 は学園祭)。

vi.mock("server-only", () => ({}));
const session = vi.hoisted(() => ({
  user: null as null | { id: string; name: string; role: TestRole },
}));
vi.mock("@/lib/server/session", async () => {
  const { hasRole } = await import("./support/session");
  return { getCurrentUser: async () => session.user, hasRole };
});
vi.mock("@/lib/server/db", async () => {
  const { testDb } = await import("./support/db");
  return { getDb: () => testDb() };
});
vi.mock("@/lib/server/env", () => ({
  getEnv: () => ({
    INITIAL_ADMIN_EMAIL: "",
    // 学生の形: テストの「学生」2人だけが生徒 (先生・管理者のメールは、この形に合わない)
    STUDENT_EMAIL_PATTERN: /^(?:u-student|u-other-student)$/,
  }),
}));

import { POST as proxy } from "@/app/(main)/teacher/reservations/proxy/route";
import { POST as search } from "@/app/(main)/teacher/reservations/requesters/route";
import { listMyReservations } from "@/lib/server/queries/reservations";
import { listTeacherRows } from "@/lib/server/queries/review";

const HOST = "mieroom.example";
const NOW = new Date("2026-11-10T10:00:00+09:00");

function post(path: string, body: unknown) {
  return new NextRequest(`https://${HOST}${path}`, {
    method: "POST",
    headers: {
      host: HOST,
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

const entry = (extra: Record<string, unknown>) =>
  proxy(
    post("/teacher/reservations/proxy", {
      roomId: ID.roomFree,
      date: "2026-11-16",
      slots: [5, 6],
      purpose: "就活",
      note: "",
      ...extra,
    }),
  );

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetDatabase();
  await seedBase();
  // 全クラスの 11 月の時間割が入力済みであること (承認の条件 R4-7)
  await testDb().monthStatus.create({
    data: {
      classId: ID.classA,
      month: "202611",
      importedAt: NOW,
      lastInputDate: textToDateColumn("2026-11-30"),
    },
  });
  session.user = USERS.teacher;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await closeDatabase();
});

describe("依頼者を文字で入れる", () => {
  it("T-PRX-001 名前が残る。申請者・対応した先生は、入れた先生", async () => {
    const response = await entry({ requesterName: " 大学併修2年 山田 " });
    expect(response.status).toBe(200);
    const row = await testDb().reservation.findFirstOrThrow();
    expect(row).toMatchObject({
      status: "APPROVED",
      proxy: true,
      requesterName: "大学併修2年 山田",
      applicantId: USERS.teacher.id,
      handledById: USERS.teacher.id,
    });
  });

  it("T-PRX-003 代理入力でも、用途が「その他」で備考がなければ ME111(項目は備考)。何も保存しない", async () => {
    const response = await entry({
      requesterName: "山田",
      purpose: "その他",
      note: "",
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as {
      issues: { code: string; field: string }[];
    };
    expect(body.issues).toMatchObject([{ code: "ME111", field: "note" }]);
    expect(await testDb().reservation.count()).toBe(0);
    // 備考を入れれば、申請できる
    const ok = await entry({
      requesterName: "山田",
      purpose: "その他",
      note: "ゼミの準備",
    });
    expect(ok.status).toBe(200);
  });

  it("T-PRX-002 空は ME501、21 文字は ME504。何も保存しない", async () => {
    for (const [value, code] of [
      ["  ", "ME501"],
      ["あ".repeat(21), "ME504"],
    ] as const) {
      const response = await entry({ requesterName: value });
      expect(response.status).toBe(400);
      const body = (await response.json()) as {
        issues: { code: string; field: string }[];
      };
      expect(body.issues).toMatchObject([{ code, field: "requester" }]);
    }
    expect(await testDb().reservation.count()).toBe(0);
  });
});

describe("登録済みの生徒を選ぶ", () => {
  it("T-PRX-010 申請者がその生徒になり、生徒の「自分の予約」に出る。名前の文字は残らない", async () => {
    const response = await entry({
      requesterId: USERS.student.id,
      requesterName: "別の人",
    });
    expect(response.status).toBe(200);
    const row = await testDb().reservation.findFirstOrThrow();
    expect(row).toMatchObject({
      applicantId: USERS.student.id,
      applicantName: USERS.student.name,
      requesterName: null,
      handledById: USERS.teacher.id,
      proxy: true,
    });
    const mine = await listMyReservations(
      USERS.student.id,
      "2026-11-10",
      NOW,
      1,
    );
    expect(mine.rows).toHaveLength(1);
    expect(mine.rows[0].applicant).toBe(
      `${USERS.student.name}(代理入力: ${USERS.teacher.name})`,
    );
    expect(mine.rows[0].proxy).toBe(true);
    // 入れた先生の「自分の予約」には、出ない (申請者ではないため)
    const teachers = await listMyReservations(
      USERS.teacher.id,
      "2026-11-10",
      NOW,
      1,
    );
    expect(teachers.rows).toHaveLength(0);
  });

  it("T-PRX-011 先生の一覧 (S11) には、依頼者と、入れた先生が出る", async () => {
    await entry({ requesterName: "大学併修2年 山田" });
    const { rows } = await listTeacherRows(
      {
        start: "2026-11-01",
        end: "2026-11-30",
        roomId: null,
        status: null,
        block: null,
      },
      "2026-11-10",
      NOW,
      1,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].applicant).toBe(
      `大学併修2年 山田(代理入力: ${USERS.teacher.name})`,
    );
  });

  it("T-PRX-012 先生・管理者・先生本人・いない人は選べない (ME521)。何も保存しない", async () => {
    const db = testDb();
    // 学生の形に合わないメールの人は、先生 (先生の判定)
    await db.user.update({
      where: { id: USERS.otherStudent.id },
      data: { email: "tanaka@school.example" },
    });
    await db.adminEmail.create({
      data: { email: `${USERS.admin.id}@school.example` },
    });
    for (const id of [
      USERS.otherStudent.id, // 学生の形に合わないメール = 先生
      USERS.admin.id, // 管理者
      USERS.teacher.id, // 先生本人
      "nobody",
    ]) {
      const response = await entry({ requesterId: id });
      expect(response.status, id).toBe(400);
      const body = (await response.json()) as {
        issues: { code: string; message: string }[];
      };
      expect(body.issues[0], id).toMatchObject({
        code: "ME521",
        message: MESSAGES.ME521,
      });
    }
    expect(await db.reservation.count()).toBe(0);
  });
});

describe("先生として登録したメール (teacher_emails)", () => {
  it("T-PRX-013 学生の形でも、登録していれば先生。選べない (ME521)。検索にも出ない", async () => {
    const db = testDb();
    await db.teacherEmail.create({
      data: { email: `${USERS.otherStudent.id}@school.example` },
    });
    const response = await entry({ requesterId: USERS.otherStudent.id });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { issues: { code: string }[] };
    expect(body.issues[0]).toMatchObject({ code: "ME521" });

    const found = (await (
      await search(post("/teacher/reservations/requesters", { q: "学生" }))
    ).json()) as { people: { id: string }[] };
    expect(found.people.map((person) => person.id)).toEqual([USERS.student.id]);
    expect(await db.reservation.count()).toBe(0);
  });
});

describe("依頼者の検索", () => {
  it("T-PRX-020 名前に含む生徒だけが、ID と名前で出る。先生・管理者は出ない。メールは出ない", async () => {
    const db = testDb();
    await db.user.update({
      where: { id: USERS.otherStudent.id },
      data: { email: "tanaka@school.example" },
    });
    const response = await search(
      post("/teacher/reservations/requesters", { q: "学生" }),
    );
    expect(response.status).toBe(200);
    const text = await response.text();
    const body = JSON.parse(text) as { people: { id: string; name: string }[] };
    // 「学生 一郎」(生徒)。「学生 二郎」は学生の形に合わないメール = 先生
    expect(body.people).toEqual([
      { id: USERS.student.id, name: USERS.student.name },
    ]);
    expect(text).not.toContain("@");
  });

  it("T-PRX-021 学生は使えない (403)。1 文字は空の一覧", async () => {
    session.user = USERS.student;
    expect(
      (await search(post("/teacher/reservations/requesters", { q: "学生" })))
        .status,
    ).toBe(403);
    session.user = USERS.teacher;
    const short = await search(
      post("/teacher/reservations/requesters", { q: "学" }),
    );
    expect(await short.json()).toEqual({ people: [] });
  });
});

describe("代理入力の承認済みと締め切り(R4-9)", () => {
  it("T-APR-016 代理入力は、その場で承認済みになる(MI204)。申請者は入れた先生で、その先生の「自分の予約」に「代理」と出る", async () => {
    const response = await entry({ requesterName: "山田" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ notice: "MI204" });
    const row = await testDb().reservation.findFirstOrThrow();
    expect(row).toMatchObject({
      status: "APPROVED",
      proxy: true,
      applicantId: USERS.teacher.id,
      handledById: USERS.teacher.id,
    });
    const mine = await listMyReservations(
      USERS.teacher.id,
      "2026-11-10",
      NOW,
      1,
    );
    expect(mine.rows).toHaveLength(1);
    expect(mine.rows[0]).toMatchObject({ status: "approved", proxy: true });
  });

  it("T-APR-017 代理入力でも、申請の締め切りを過ぎていれば ME101。何も保存しない", async () => {
    // 11/16(月)の枠の締め切りは、前の営業日 11/11(水)の 12:00(11/12・13 は学園祭)
    vi.setSystemTime(new Date("2026-11-11T11:59:00+09:00"));
    expect((await entry({ requesterName: "山田" })).status).toBe(200);
    vi.setSystemTime(new Date("2026-11-11T12:00:00+09:00"));
    const late = await entry({ requesterName: "山田", slots: [7, 8] });
    expect(late.status).toBe(400);
    const body = (await late.json()) as { issues: { code: string }[] };
    expect(body.issues.map((issue) => issue.code)).toEqual(["ME101"]);
    expect(await testDb().reservation.count()).toBe(1);
  });
});
