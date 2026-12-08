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
import { testDb, closeDatabase, resetDatabase } from "./support/db";
import { ID, USERS, seedBase, type TestRole } from "./support/fixtures";
import {
  CLASS_NAME,
  CLOSURES,
  HOST,
  csvFile,
  monthCells,
  upload,
} from "./support/timetable-csv";

// 入力の NUL 文字(T-INP): 書き込みの入り口、機器向けの API、先生一覧の画面に、NUL を含む値を送る。
// PostgreSQL は、文字の中の NUL を受け付けない(エラー 22021)。期待値は、外部設計書 14-19 #3 から書いた
// (tests/cases/input.cases.ts と同じ内容)。案 A: テストの段階では実装を直さず、it.fails で残す。
// it.fails は、準備の誤りで落ちても「期待どおり」になるので、T-INP-020 で、NUL なしの同じ要求が成功する
// ことを確かめる。基準の「いま」は 2026-11-10(火)10:00 JST。

const KEY = "9f".repeat(32);
const GATEWAY = "school-pc-001";

vi.mock("server-only", () => ({}));
type TestUser = { id: string; name: string; role: TestRole };
const session = vi.hoisted(() => ({ user: null as null | TestUser }));
vi.mock("@/lib/server/session", async () => {
  const { hasRole } = await import("./support/session");
  return {
    getCurrentUser: async () => session.user,
    requireUser: async () => session.user,
    hasRole,
  };
});
vi.mock("@/lib/server/db", async () => {
  const { testDb } = await import("./support/db");
  return { getDb: () => testDb() };
});
vi.mock("@/lib/server/env", () => ({
  getEnv: () => ({
    GATEWAY_API_KEY: "9f".repeat(32),
    ALLOWED_GATEWAY_ID: "school-pc-001",
    INITIAL_ADMIN_EMAIL: "",
    STUDENT_EMAIL_PATTERN: /student/,
  }),
}));

import { POST as closureSave } from "@/app/(main)/admin/closures/save/route";
import { POST as importApply } from "@/app/(main)/admin/import/apply/route";
import { POST as masterSave } from "@/app/(main)/admin/masters/save/route";
import { POST as monitorAdd } from "@/app/(main)/admin/monitors/add/route";
import { POST as apply } from "@/app/(main)/reservations/apply/route";
import { POST as blockCreate } from "@/app/(main)/teacher/blocks/create/route";
import { POST as proxy } from "@/app/(main)/teacher/reservations/proxy/route";
import { POST as requesters } from "@/app/(main)/teacher/reservations/requesters/route";
import TeachersPage from "@/app/(main)/teachers/page";
import { POST as deviceSync } from "@/app/api/gateway/device-sync/route";
import { POST as locationEvent } from "@/app/api/gateway/location-events/route";

const NUL = String.fromCharCode(0);

const post = (path: string, body: unknown, extra: Record<string, string>) =>
  new NextRequest(`https://${HOST}${path}`, {
    method: "POST",
    headers: { host: HOST, "content-type": "application/json", ...extra },
    body: JSON.stringify(body),
  });
const fromScreen = (path: string, body: unknown) =>
  post(path, body, { "sec-fetch-site": "same-origin" });
const fromGateway = (path: string, body: unknown) =>
  post(path, body, {
    authorization: `Bearer ${KEY}`,
    "x-gateway-id": GATEWAY,
  });

const as = (role: keyof typeof USERS) => {
  session.user = USERS[role];
};
const saveMaster = (body: Record<string, unknown>) => {
  as("admin");
  return masterSave(fromScreen("/admin/masters/save", body));
};
const room = (over: Record<string, string>) =>
  saveMaster({
    kind: "rooms",
    name: "追加室",
    building: "",
    note: "",
    roomKind: "FREE",
    ...over,
  });
const schoolClass = (over: Record<string, string>) =>
  saveMaster({
    kind: "classes",
    name: "追加組",
    homeRoomId: ID.roomHome,
    startYear: "2026",
    endYear: "",
    ...over,
  });
const reservation = (over: Record<string, unknown>) => ({
  roomId: ID.roomFree,
  date: "2026-11-17",
  slots: [1, 2],
  purpose: "自習",
  note: "メモ",
  ...over,
});
const applyAs = (over: Record<string, unknown>) => {
  as("student");
  return apply(fromScreen("/reservations/apply", reservation(over)));
};
/** クラスがあると、時間割が未定(ME201)で代理入力できないので、先に消す。 */
const noClass = () => testDb().schoolClass.deleteMany();
/** 依頼者に選べる生徒(メールの形で生徒と判定される)。 */
const addStudent = () =>
  testDb().user.create({
    data: {
      id: "u-student-2",
      name: "生徒 三郎",
      email: "student-2@school.example",
    },
  });
const proxyAs = (over: Record<string, unknown>) => {
  as("teacher");
  return proxy(fromScreen("/teacher/reservations/proxy", reservation(over)));
};

/** 1 つの入力: `x` は、値の途中に入れる文字(NUL か、比較のときは空)。 */
const INPUTS = {
  roomName: (x: string) => room({ name: `追加${x}室` }),
  roomBuilding: (x: string) => room({ building: `A${x}棟` }),
  roomNote: (x: string) => room({ note: `備${x}考` }),
  teacherName: (x: string) =>
    saveMaster({ kind: "teachers", displayName: `佐${x}藤` }),
  subjectName: (x: string) =>
    saveMaster({ kind: "subjects", name: `数${x}学` }),
  className: (x: string) => schoolClass({ name: `追加${x}組` }),
  closureName: (x: string) => {
    as("admin");
    return closureSave(
      fromScreen("/admin/closures/save", {
        startDate: "2026-11-18",
        endDate: "",
        name: `行${x}事`,
        classId: "",
      }),
    );
  },
  monitorName: (x: string) => {
    as("admin");
    return monitorAdd(fromScreen("/admin/monitors/add", { name: `玄${x}関` }));
  },
  applyNote: (x: string) => applyAs({ note: `メ${x}モ` }),
  proxyNote: (x: string) =>
    proxyAs({ note: `メ${x}モ`, requesterName: "佐藤" }),
  proxyRequesterId: (x: string) => proxyAs({ requesterId: `u-student${x}-2` }),
  importClosureName: async (x: string) => {
    as("admin");
    return importApply(
      await upload("/admin/import/apply", [
        csvFile(
          `${CLASS_NAME}_202611_取込用.csv`,
          monthCells({ ...CLOSURES, "2026-11-03": `文化${x}の日` }),
        ),
      ]),
    );
  },
  eventRoomId: (x: string) =>
    locationEvent(
      fromGateway("/api/gateway/location-events", {
        eventId: "00000000-0000-4000-8000-000000000901",
        eventType: "teacher_location_changed",
        gatewayId: GATEWAY,
        minor: 12,
        roomId: `3${x}04`,
        status: "detected",
        occurredAt: "2026-11-10T00:59:30.000Z",
      }),
    ),
  syncRoomId: (x: string) =>
    deviceSync(
      fromGateway("/api/gateway/device-sync", {
        gatewayId: GATEWAY,
        devices: [],
        present: [{ minor: 12, roomId: `3${x}04` }],
      }),
    ),
} satisfies Record<string, (x: string) => Promise<Response>>;

/** 送る前の準備(DB の指紋を取る前に済ませる)。 */
const PREPARE: Partial<Record<keyof typeof INPUTS, () => Promise<unknown>>> = {
  proxyNote: noClass,
  proxyRequesterId: async () => {
    await noClass();
    await addStudent();
  },
};
const send = async (name: keyof typeof INPUTS, x: string) => {
  await PREPARE[name]?.();
  return INPUTS[name](x);
};
const NAMES = Object.keys(INPUTS) as (keyof typeof INPUTS)[];

const searchTeachers = (q: string) => {
  as("student");
  return TeachersPage({
    params: Promise.resolve({}),
    searchParams: Promise.resolve({ q }),
  });
};
const homeRoomNotUuid = () => schoolClass({ homeRoomId: "abc" });

const noServerError = async (run: Promise<Response>) => {
  expect((await run).status).toBeLessThan(500);
};

/** 全部の表の中身の指紋(行の数だけでなく、値の書き換えも分かる)。 */
async function snapshot() {
  const db = testDb();
  const tables = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'
    ORDER BY tablename`;
  const result: Record<string, string> = {};
  for (const { tablename } of tables) {
    const name = `"${tablename.replaceAll('"', '""')}"`;
    const [row] = await db.$queryRawUnsafe<{ hash: string }[]>(
      `SELECT md5(coalesce(string_agg(t::text, ',' ORDER BY t::text), '')) AS hash FROM ${name} AS t`,
    );
    result[tablename] = row.hash;
  }
  return result;
}

async function fresh() {
  await resetDatabase();
  await seedBase();
  await testDb().subject.create({ data: { name: "プログラミング" } });
  await testDb().receiver.create({
    data: { receiverId: "304", roomId: ID.roomFree },
  });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-10T10:00:00+09:00"));
  await fresh();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await closeDatabase();
});

describe("入力の NUL 文字(14-19 #3)", () => {
  it.fails("T-INP-001 [既知 #99] 教室の名前の NUL で 500 にしない", () =>
    noServerError(INPUTS.roomName(NUL)),
  );
  it.fails("T-INP-002 [既知 #99] 教室の棟・階の NUL で 500 にしない", () =>
    noServerError(INPUTS.roomBuilding(NUL)),
  );
  it.fails("T-INP-003 [既知 #99] 教室の備考の NUL で 500 にしない", () =>
    noServerError(INPUTS.roomNote(NUL)),
  );
  it.fails("T-INP-004 [既知 #99] 講師の名前の NUL で 500 にしない", () =>
    noServerError(INPUTS.teacherName(NUL)),
  );
  it.fails("T-INP-005 [既知 #99] 教科の名前の NUL で 500 にしない", () =>
    noServerError(INPUTS.subjectName(NUL)),
  );
  it.fails("T-INP-006 [既知 #99] クラスの名前の NUL で 500 にしない", () =>
    noServerError(INPUTS.className(NUL)),
  );
  it.fails("T-INP-007 [既知 #99] 休み・行事の名称の NUL で 500 にしない", () =>
    noServerError(INPUTS.closureName(NUL)),
  );
  it.fails("T-INP-008 [既知 #99] モニターの名前の NUL で 500 にしない", () =>
    noServerError(INPUTS.monitorName(NUL)),
  );
  it.fails("T-INP-009 [既知 #99] 申請の備考の NUL で 500 にしない", () =>
    noServerError(INPUTS.applyNote(NUL)),
  );
  it.fails("T-INP-010 [既知 #99] 代理入力の備考の NUL で 500 にしない", () =>
    noServerError(send("proxyNote", NUL)),
  );
  it.fails("T-INP-011 [既知 #99] 依頼者の ID の NUL で 500 にしない", () =>
    noServerError(send("proxyRequesterId", NUL)),
  );
  it.fails("T-INP-012 [既知 #99] 取り込む行事名の NUL で 500 にしない", () =>
    noServerError(INPUTS.importClosureName(NUL)),
  );
  it.fails("T-INP-013 [既知 #99] 位置の教室 ID の NUL で 500 にしない", () =>
    noServerError(INPUTS.eventRoomId(NUL)),
  );
  it.fails("T-INP-014 [既知 #99] 同期の教室 ID の NUL で 500 にしない", () =>
    noServerError(INPUTS.syncRoomId(NUL)),
  );
  it.fails(
    "T-INP-015 [既知 #99] 先生一覧の検索語の NUL でも、画面を作れる",
    async () => {
      await expect(searchTeachers(NUL)).resolves.toBeTruthy();
    },
  );

  // NUL とは別の原因: 形を確かめる前に、DB を引く
  it.fails(
    "T-INP-016 [既知 #100] ホームルーム教室の ID が UUID の形でなくても 500 にしない",
    () => noServerError(homeRoomNotUuid()),
  );

  it("T-INP-017 用途と教室 ID の NUL は 400。DB は変わらない", async () => {
    const before = await snapshot();
    expect((await applyAs({ purpose: `自${NUL}習` })).status).toBe(400);
    expect((await applyAs({ roomId: `a${NUL}` })).status).toBe(400);
    as("teacher");
    const block = await blockCreate(
      fromScreen("/teacher/blocks/create", {
        roomId: `a${NUL}`,
        startDate: "2026-11-19",
        startPeriod: 1,
        endDate: "2026-11-19",
        endPeriod: 1,
      }),
    );
    expect(block.status).toBe(400);
    expect(await snapshot()).toEqual(before);
  });

  it("T-INP-018 依頼者の名前の NUL は、取り除いて保存する", async () => {
    await noClass();
    const response = await proxyAs({ requesterName: `佐${NUL}藤` });
    expect(response.status).toBe(200);
    const saved = await testDb().reservation.findMany({
      select: { requesterName: true },
    });
    expect(saved).toEqual([{ requesterName: "佐藤" }]);
  });

  it("T-INP-019 依頼者の検索のことばの NUL は、取り除いて検索する", async () => {
    await addStudent();
    as("teacher");
    const search = async (q: string) => {
      const response = await requesters(
        fromScreen("/teacher/reservations/requesters", { q }),
      );
      return [response.status, await response.json()];
    };
    const expected = [
      200,
      { people: [{ id: "u-student-2", name: "生徒 三郎" }] },
    ];
    expect(await search("生徒")).toEqual(expected);
    expect(await search(`生${NUL}徒`)).toEqual(expected);
  });

  it("T-INP-020 比較: NUL を含まない同じ要求は、どれも成功する", async () => {
    const statuses: Record<string, number> = {};
    for (const name of NAMES) {
      await fresh();
      statuses[name] = (await send(name, "")).status;
    }
    expect(statuses).toEqual(
      Object.fromEntries(NAMES.map((name) => [name, 200])),
    );
    await expect(searchTeachers("田")).resolves.toBeTruthy();
    await fresh();
    expect((await schoolClass({})).status).toBe(200);
  }, 300_000);

  it("T-INP-021 NUL を含む要求が失敗しても、DB の中身は変わらない", async () => {
    const cases = [
      // 同期は、失敗しても心拍が書かれるので、T-INP-022 で扱う
      ...NAMES.filter((name) => name !== "syncRoomId").map((name) => ({
        name,
        prepare: PREPARE[name],
        run: () => INPUTS[name](NUL),
      })),
      { name: "homeRoomNotUuid", prepare: undefined, run: homeRoomNotUuid },
    ];
    for (const { name, prepare, run } of cases) {
      await fresh();
      await prepare?.();
      const before = await snapshot();
      const { status } = await run();
      if (status >= 400) expect(await snapshot(), name).toEqual(before);
    }
  }, 300_000);

  // 心拍(中継が生きている印)を書いた後で、present の処理が失敗する
  it.fails(
    "T-INP-022 [既知 #99] 同期が失敗の応答のときは、DB を変えない",
    async () => {
      const before = await snapshot();
      const { status } = await INPUTS.syncRoomId(NUL);
      if (status >= 400) expect(await snapshot()).toEqual(before);
    },
  );
});
