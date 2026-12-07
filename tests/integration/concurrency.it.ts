import { NextRequest } from "next/server";
import { Client } from "pg";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { MESSAGES } from "@/lib/messages";
import { testDb, closeDatabase, resetDatabase } from "./support/db";
import { ID, USERS, seedBase, type TestRole } from "./support/fixtures";
import { testDatabaseUrl } from "./support/guard";

// 同じ内容を、2 人が同時に操作する場合 (段階 B の「同時の操作」の補い。2026-12-07)。
// 画面の入り口 (route) を 2 本、同時に呼ぶ。毎回うまく重なるとは限らないので、何回か繰り返す。
// 取り込みの「別の人の書き込みが先に入る」場面 (T-IMP-035b・c) は、タイミングに頼らず、別の接続で
// 書き込みを途中まで進めて止め、毎回同じ状況を作る。
// 期待値は、外部設計書から書いた:
//  - 取り込みは「全部成功か全部なし」(R3-2)。同時でも、授業が二重になったり、欠けたりしない。
//  - 同じ組み合わせの紐づけ・同じ名前のマスタは、DB の一意の制約でも断る (ME506・ME502。詳細設計書 8-3)。
// 基準の「いま」は 2026-11-10(火)10:00 JST。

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

import { POST as apply } from "@/app/(main)/admin/import/apply/route";
import { POST as linkAdd } from "@/app/(main)/admin/links/add/route";
import { POST as masterSave } from "@/app/(main)/admin/masters/save/route";
import {
  CLOSURES,
  counts,
  csvFile,
  monthRows,
  upload,
} from "./support/timetable-csv";

const ROUNDS = 5;
const HOST = "mieroom.example";
const SUBJECT = "00000000-0000-4000-8000-000000000101";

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

const answer = async (response: Response) => ({
  status: response.status,
  text: await response.text(),
});

async function prepare() {
  await resetDatabase();
  await seedBase();
  await testDb().subject.create({
    data: { id: SUBJECT, name: "プログラミング" },
  });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-10T10:00:00+09:00"));
  session.user = USERS.admin;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await closeDatabase();
});

describe("同時の操作", () => {
  const file = () => csvFile("nov.csv", monthRows({ closures: CLOSURES }));

  const day = (text: string) => new Date(`${text}T00:00:00Z`);

  /** 前に取り込んだ内容。今回の取り込みが成功すれば、置き換わって消える。 */
  async function seedPreviousImport() {
    await testDb().lesson.create({
      data: {
        classId: ID.classA,
        date: day("2026-11-04"),
        startMinutes: 555,
        endMinutes: 645,
        subjectName: "前からある授業",
        kind: "FIXED",
      },
    });
    await testDb().closure.create({
      data: {
        startDate: day("2026-11-05"),
        name: "前からある休み",
        classId: ID.classA,
        source: "TOOL",
        targetMonth: "202611",
      },
    });
    await testDb().monthStatus.create({
      data: {
        classId: ID.classA,
        month: "202611",
        lastInputDate: day("2026-11-27"),
        importedAt: new Date("2026-11-01T00:00:00Z"),
      },
    });
  }

  /**
   * 別の人の取り込みが、同じ授業を先に書いている最中(まだ確定していない)に、取り込む。
   * 後から書く側は、一意の制約で待たされ、先の側が確定した瞬間に、ぶつかる。
   */
  async function importWhileAnotherWrites() {
    await prepare();
    await seedPreviousImport();
    const other = new Client({ connectionString: testDatabaseUrl() });
    await other.connect();
    try {
      await other.query("BEGIN");
      await other.query(
        `INSERT INTO lessons (id, "classId", date, "startMinutes", "endMinutes", "subjectName", kind)
         VALUES (gen_random_uuid(), $1, '2026-11-02', 555, 645, '先に書いた授業', 'FIXED')`,
        [ID.classA],
      );
      const pending = apply(await upload("/admin/import/apply", [file()])).then(
        answer,
      );
      // 取り込みが、鍵の待ちに入るまで待つ
      let waited = false;
      for (let i = 0; i < 200 && !waited; i++) {
        const { rows } = await other.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        waited = rows[0].n > 0;
        if (!waited) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await other.query("COMMIT");
      return { result: await pending, waited };
    } finally {
      await other.end();
    }
  }

  it("T-IMP-035a 同じファイルを 2 人が同時に取り込んでも、授業は 1 回分だけ(二重にならず、欠けない)", async () => {
    // 1 回だけ取り込んだときの件数(基準)
    await prepare();
    const once = await apply(await upload("/admin/import/apply", [file()]));
    expect(once.status).toBe(200);
    const single = await counts();
    expect(single.lessons).toBeGreaterThan(0);

    for (let round = 0; round < ROUNDS; round++) {
      await prepare();
      const [first, second] = await Promise.all([
        upload("/admin/import/apply", [file()]),
        upload("/admin/import/apply", [file()]),
      ]);
      const results = await Promise.all(
        [first, second].map(async (request) => answer(await apply(request))),
      );
      // どちらかは必ず成功する。DB は、1 回分とまったく同じ
      expect(results.some((r) => r.status === 200)).toBe(true);
      expect(await counts()).toEqual(single);
    }
  });

  it("T-IMP-035b 別の取り込みが先に同じ授業を書いたときは、後の取り込みは成功せず、何も残さない(全部なし)", async () => {
    const { result, waited } = await importWhileAnotherWrites();
    // 状況が作れていること(取り込みが、先の書き込みを待った)
    expect(waited).toBe(true);
    expect(result.status).not.toBe(200);
    // 授業は、先に書いた 1 件と、前からある 1 件だけ(取り込みの授業は、1 件も入らない)
    expect(
      await testDb().lesson.findMany({
        orderBy: { date: "asc" },
        select: { subjectName: true },
      }),
    ).toEqual([
      { subjectName: "先に書いた授業" },
      { subjectName: "前からある授業" },
    ]);
    // 取り込みが書く前に消す分(前の休み・月の状況)も、元に戻っている
    expect(
      await testDb().closure.findMany({
        where: { source: "TOOL" },
        select: { name: true },
      }),
    ).toEqual([{ name: "前からある休み" }]);
    expect(
      await testDb().monthStatus.findMany({
        select: { month: true, importedAt: true },
      }),
    ).toEqual([
      { month: "202611", importedAt: new Date("2026-11-01T00:00:00Z") },
    ]);
  });

  // 状況が作れていることは、T-IMP-035b が確かめる(it.fails は、準備の失敗でも「失敗」になるため)
  it.fails(
    "T-IMP-035c [既知 #95] そのとき、500(システムでエラー)にしない",
    async () => {
      const { result } = await importWhileAnotherWrites();
      expect(result.status).not.toBe(500);
    },
  );

  it("T-LNK-007 同じ紐づけを 2 人が同時に追加すると、1 つだけ成功し、もう 1 つは ME506。行は 1 つ", async () => {
    const seen: string[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      await prepare();
      const body = { tab: "subjects", classId: ID.classA, subjectId: SUBJECT };
      const results = await Promise.all([
        linkAdd(post("/admin/links/add", body)).then(answer),
        linkAdd(post("/admin/links/add", body)).then(answer),
      ]);
      seen.push(results.map((r) => r.status).join("+"));
      const ok = results.filter((r) => r.status === 200);
      const refused = results.filter((r) => r.status !== 200);
      expect(ok).toHaveLength(1);
      expect(refused).toHaveLength(1);
      expect(refused[0].status).toBe(400);
      expect(refused[0].text).toContain(MESSAGES.ME506);
      expect(await testDb().classSubject.count()).toBe(1);
    }
    process.stdout.write(`[T-LNK-007] 応答の組: ${seen.join(" / ")}\n`);
  });

  it("T-MST-017 同じ名前の教室を 2 人が同時に追加すると、1 つだけ成功し、もう 1 つは ME502。教室は 1 つ", async () => {
    const seen: string[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      await prepare();
      const body = {
        kind: "rooms",
        name: "同時の教室",
        building: "",
        roomKind: "FREE",
        note: "",
      };
      const results = await Promise.all([
        masterSave(post("/admin/masters/save", body)).then(answer),
        masterSave(post("/admin/masters/save", body)).then(answer),
      ]);
      seen.push(results.map((r) => r.status).join("+"));
      const ok = results.filter((r) => r.status === 200);
      const refused = results.filter((r) => r.status !== 200);
      expect(ok).toHaveLength(1);
      expect(refused).toHaveLength(1);
      expect(refused[0].status).toBe(400);
      expect(refused[0].text).toContain(MESSAGES.ME502);
      expect(await testDb().room.count({ where: { name: "同時の教室" } })).toBe(
        1,
      );
    }
    process.stdout.write(`[T-MST-017] 応答の組: ${seen.join(" / ")}\n`);
  });
});
