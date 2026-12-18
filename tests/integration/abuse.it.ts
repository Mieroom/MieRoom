import { readdirSync } from "node:fs";
import path from "node:path";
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
import { DIFFICULTY_IDS, MODE_IDS } from "@/lib/domain/mini-game";
import { testDb, closeDatabase, resetDatabase } from "./support/db";
import { ID, USERS, seedBase, type TestRole } from "./support/fixtures";
import {
  HOST,
  formRequest,
  monthCells,
  csvFile,
  upload,
  utf8,
} from "./support/timetable-csv";

// 全部の入り口への異常値(T-ABN)。期待値は tests/cases/abuse.cases.ts と同じ(外部設計書 14-19 #3 ほか)。
// ログインは差し替え、入り口・権限の確認・検証・DB は本物。1 件の失敗で止めず、違反を全部集めて出す。
// NUL 文字は T-INP で扱う。基準の「いま」は 2026-11-10(火)10:00 JST。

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
    hasFreshSession: async () => true,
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

import { POST as accessDevice } from "@/app/(main)/admin/access/device/route";
import { POST as accessDeviceRemove } from "@/app/(main)/admin/access/device/remove/route";
import { POST as accessReceiver } from "@/app/(main)/admin/access/receiver/route";
import { POST as accessReceiverRemove } from "@/app/(main)/admin/access/receiver/remove/route";
import { POST as accessTag } from "@/app/(main)/admin/access/tag/route";
import { POST as closureDelete } from "@/app/(main)/admin/closures/delete/route";
import { POST as closureSave } from "@/app/(main)/admin/closures/save/route";
import { POST as deleteRun } from "@/app/(main)/admin/delete/run/route";
import { POST as exportDownload } from "@/app/(main)/admin/export/download/route";
import { POST as importApply } from "@/app/(main)/admin/import/apply/route";
import { POST as importCheck } from "@/app/(main)/admin/import/check/route";
import { POST as importUnlock } from "@/app/(main)/admin/import/unlock/route";
import { POST as linkAdd } from "@/app/(main)/admin/links/add/route";
import { POST as linkRemove } from "@/app/(main)/admin/links/remove/route";
import { POST as masterActive } from "@/app/(main)/admin/masters/active/route";
import { POST as masterSave } from "@/app/(main)/admin/masters/save/route";
import { POST as monitorActive } from "@/app/(main)/admin/monitors/active/route";
import { POST as monitorAdd } from "@/app/(main)/admin/monitors/add/route";
import { POST as monitorRotate } from "@/app/(main)/admin/monitors/rotate/route";
import { GET as ranking } from "@/app/(main)/play/ranking/route";
import { POST as score } from "@/app/(main)/play/score/route";
import { POST as apply } from "@/app/(main)/reservations/apply/route";
import { POST as withdraw } from "@/app/(main)/reservations/withdraw/route";
import { POST as blockCreate } from "@/app/(main)/teacher/blocks/create/route";
import { POST as blockRelease } from "@/app/(main)/teacher/blocks/release/route";
import { POST as approve } from "@/app/(main)/teacher/reservations/approve/route";
import { POST as cancel } from "@/app/(main)/teacher/reservations/cancel/route";
import { POST as proxy } from "@/app/(main)/teacher/reservations/proxy/route";
import { POST as reject } from "@/app/(main)/teacher/reservations/reject/route";
import { POST as requesters } from "@/app/(main)/teacher/reservations/requesters/route";
import { POST as deviceSync } from "@/app/api/gateway/device-sync/route";
import { POST as locationEvent } from "@/app/api/gateway/location-events/route";
import { GET as monitorGet } from "@/app/api/monitor/[passphrase]/route";

type Handler = (request: NextRequest) => Promise<Response>;
type Body = Record<string, unknown>;
type Sender = "student" | "teacher" | "admin" | "gateway";

const SUBJECT = "00000000-0000-4000-8000-000000000030";
const DEVICE = "00000000-0000-4000-8000-000000000040";
const RECEIVER = "00000000-0000-4000-8000-000000000041";
const MONITOR = "00000000-0000-4000-8000-000000000050";
const OLD_SUBJECT = "00000000-0000-4000-8000-000000000031";
const PASSPHRASE = "a".repeat(32);

async function fresh() {
  await resetDatabase();
  await seedBase();
  const db = testDb();
  await db.subject.createMany({
    data: [
      { id: SUBJECT, name: "プログラミング" },
      { id: OLD_SUBJECT, name: "消す教科", active: false },
    ],
  });
  await db.receiver.create({
    data: { id: RECEIVER, receiverId: "304", roomId: ID.roomFree },
  });
  await db.device.create({
    data: {
      id: DEVICE,
      espMac: "AA:BB:CC:DD:EE:01",
      lastSeenAt: new Date("2026-11-10T00:59:00.000Z"),
    },
  });
  await db.monitor.create({
    data: { id: MONITOR, name: "玄関", passphrase: PASSPHRASE },
  });
}

type RequestSpec = {
  body: string;
  contentType: string;
  /** 例: content-length。new Request では付かないので、付けたい入り口にだけ渡す。 */
  headers?: Record<string, string>;
};

function request(
  url: string,
  sender: Sender,
  { body, contentType, headers }: RequestSpec,
): NextRequest {
  const auth: Record<string, string> =
    sender === "gateway"
      ? { authorization: `Bearer ${KEY}`, "x-gateway-id": GATEWAY }
      : { "sec-fetch-site": "same-origin" };
  session.user = sender === "gateway" ? null : USERS[sender];
  return new NextRequest(`https://${HOST}${url}`, {
    method: "POST",
    headers: { host: HOST, "content-type": contentType, ...auth, ...headers },
    body,
  });
}

const asJson = (value: unknown): RequestSpec => ({
  body: JSON.stringify(value),
  contentType: "application/json",
});

const call = (
  url: string,
  sender: Sender,
  handler: Handler,
  value: unknown,
): Promise<Response> => handler(request(url, sender, asJson(value)));

const reservation = {
  roomId: ID.roomFree,
  date: "2026-11-17",
  slots: [1, 2],
  purpose: "自習",
  note: "メモ",
};

/** まとめて送る形(entries。件ごとに教室)。異常値は、1 件目の項目を変える(2 件目は正しいまま)。 */
const batch = {
  entries: [
    reservation,
    { ...reservation, roomId: ID.roomHome, date: "2026-11-18" },
  ],
};

/** クラスがあると、時間割が未定(ME201)で承認・代理入力ができないので、先に消す。 */
const noClass = () => testDb().schoolClass.deleteMany();

async function mustSucceed(response: Promise<Response>): Promise<void> {
  const { status } = await response;
  if (status !== 200) throw new Error(`準備の要求が失敗: ${status}`);
}

async function pendingReservation(): Promise<string> {
  await noClass();
  await mustSucceed(call("/reservations/apply", "student", apply, reservation));
  const row = await testDb().reservation.findFirstOrThrow();
  return row.id;
}

type Entry = {
  /** 表示の名前。同じ URL を、種類ごとに分けるときは、後ろに付ける。 */
  name: string;
  /** app の下の route.ts の場所(T-ABN-001 の突き合わせに使う) */
  url: string;
  sender: Sender;
  handler: Handler;
  /** 必要なデータを作って、正しい本文を返す */
  valid: () => Promise<Body>;
};

const entry = (
  url: string,
  sender: Sender,
  handler: Handler,
  valid: () => Promise<Body>,
  name = url,
): Entry => ({ name, url, sender, handler, valid });

const body = (value: Body) => async () => value;

const ENTRIES: Entry[] = [
  entry("/reservations/apply", "student", apply, body(reservation)),
  entry(
    "/reservations/apply",
    "student",
    apply,
    body(batch),
    "/reservations/apply まとめて",
  ),
  entry("/reservations/withdraw", "student", withdraw, async () => ({
    id: await pendingReservation(),
  })),
  entry("/teacher/reservations/approve", "teacher", approve, async () => ({
    id: await pendingReservation(),
    confirmed: true,
  })),
  entry("/teacher/reservations/reject", "teacher", reject, async () => ({
    id: await pendingReservation(),
  })),
  entry("/teacher/reservations/cancel", "teacher", cancel, async () => {
    const id = await pendingReservation();
    await mustSucceed(
      call("/teacher/reservations/approve", "teacher", approve, {
        id,
        confirmed: true,
      }),
    );
    return { id };
  }),
  entry("/teacher/reservations/proxy", "teacher", proxy, async () => {
    await noClass();
    return { ...reservation, requesterName: "佐藤", confirmed: true };
  }),
  entry(
    "/teacher/reservations/proxy",
    "teacher",
    proxy,
    async () => {
      await noClass();
      return { ...batch, requesterName: "佐藤", confirmed: true };
    },
    "/teacher/reservations/proxy まとめて",
  ),
  entry(
    "/teacher/reservations/requesters",
    "teacher",
    requesters,
    body({ q: "学生" }),
  ),
  entry(
    "/teacher/blocks/create",
    "teacher",
    blockCreate,
    body({
      roomId: ID.roomFree,
      startDate: "2026-11-19",
      startPeriod: 1,
      endDate: "2026-11-19",
      endPeriod: 1,
    }),
  ),
  entry("/teacher/blocks/release", "teacher", blockRelease, async () => {
    await mustSucceed(
      call("/teacher/blocks/create", "teacher", blockCreate, {
        roomId: ID.roomFree,
        startDate: "2026-11-19",
        startPeriod: 1,
        endDate: "2026-11-19",
        endPeriod: 1,
      }),
    );
    return { id: (await testDb().roomBlock.findFirstOrThrow()).id };
  }),
  entry(
    "/admin/masters/save",
    "admin",
    masterSave,
    body({
      kind: "rooms",
      name: "追加室",
      building: "",
      note: "",
      roomKind: "FREE",
    }),
    "/admin/masters/save 教室",
  ),
  entry(
    "/admin/masters/save",
    "admin",
    masterSave,
    body({
      kind: "classes",
      name: "追加組",
      homeRoomId: ID.roomHome,
      startYear: "2026",
      endYear: "",
    }),
    "/admin/masters/save クラス",
  ),
  entry(
    "/admin/masters/save",
    "admin",
    masterSave,
    body({ kind: "teachers", displayName: "佐藤" }),
    "/admin/masters/save 講師",
  ),
  entry(
    "/admin/masters/save",
    "admin",
    masterSave,
    body({ kind: "subjects", name: "数学" }),
    "/admin/masters/save 教科",
  ),
  entry(
    "/admin/masters/active",
    "admin",
    masterActive,
    body({ kind: "rooms", id: ID.roomFree, active: false }),
  ),
  entry(
    "/admin/delete/run",
    "admin",
    deleteRun,
    body({ kind: "subjects", id: OLD_SUBJECT, name: "消す教科" }),
  ),
  entry(
    "/admin/links/add",
    "admin",
    linkAdd,
    body({ tab: "subjects", classId: ID.classA, subjectId: SUBJECT }),
  ),
  entry("/admin/links/remove", "admin", linkRemove, async () => {
    const link = { tab: "subjects", classId: ID.classA, subjectId: SUBJECT };
    await mustSucceed(call("/admin/links/add", "admin", linkAdd, link));
    return link;
  }),
  entry(
    "/admin/closures/save",
    "admin",
    closureSave,
    body({
      startDate: "2026-11-18",
      endDate: "",
      name: "行事",
      classId: "",
    }),
  ),
  entry("/admin/closures/delete", "admin", closureDelete, async () => {
    const row = await testDb().closure.findFirstOrThrow();
    return { id: row.id };
  }),
  entry(
    "/admin/access/tag",
    "admin",
    accessTag,
    body({ teacherId: ID.teacher, tagId: "13" }),
  ),
  entry(
    "/admin/access/receiver",
    "admin",
    accessReceiver,
    body({ roomId: ID.roomFree, receiverId: "305" }),
  ),
  entry(
    "/admin/access/receiver/remove",
    "admin",
    accessReceiverRemove,
    body({ id: RECEIVER }),
  ),
  entry(
    "/admin/access/device",
    "admin",
    accessDevice,
    body({ id: DEVICE, roomId: ID.roomFree, receiverId: "306" }),
  ),
  entry(
    "/admin/access/device/remove",
    "admin",
    accessDeviceRemove,
    body({ id: DEVICE }),
  ),
  entry("/admin/monitors/add", "admin", monitorAdd, body({ name: "職員室" })),
  entry(
    "/admin/monitors/active",
    "admin",
    monitorActive,
    body({ id: MONITOR, active: false }),
  ),
  entry(
    "/admin/monitors/rotate",
    "admin",
    monitorRotate,
    body({ id: MONITOR }),
  ),
  entry(
    "/play/score",
    "student",
    score,
    body({
      mode: MODE_IDS[0],
      difficulty: DIFFICULTY_IDS[0],
      value: 100,
      nickname: "たろう",
    }),
  ),
  entry(
    "/api/gateway/location-events",
    "gateway",
    locationEvent,
    body({
      eventId: "00000000-0000-4000-8000-000000000901",
      eventType: "teacher_location_changed",
      gatewayId: GATEWAY,
      minor: 12,
      roomId: "304",
      status: "detected",
      occurredAt: "2026-11-10T00:59:30.000Z",
    }),
  ),
  entry(
    "/api/gateway/device-sync",
    "gateway",
    deviceSync,
    body({
      gatewayId: GATEWAY,
      devices: [
        {
          senderMac: "AA:BB:CC:DD:EE:02",
          seenAt: "2026-11-10T00:59:30.000Z",
        },
      ],
      present: [{ minor: 12, roomId: "304" }],
    }),
  ),
];

/** 本文を JSON として使わない、または別のテストで扱う入り口。 */
const OTHER_ROUTES: Record<string, string> = {
  "/admin/export/download": "本文を読まない。T-ABN-003 で送る",
  "/admin/import/check": "ファイル。T-ABN-006",
  "/admin/import/apply": "ファイル。T-ABN-006",
  "/admin/import/unlock": "フォーム。T-ABN-006",
  "/play/ranking": "読むだけ。T-ABN-007",
  "/api/monitor/[passphrase]": "読むだけ。T-ABN-007",
};
/** 除外(理由つき)。 */
const EXCLUDED: Record<string, string> = {
  "/api/auth/[...all]":
    "ログインの部品(Better Auth)の入り口。アプリで本文を扱わない。ZAP と画面を通すテストで見る",
};

/** 全部の表の中身の指紋。1 回の問い合わせで取る(回数が多いため)。 */
let fingerprintSql = "";
async function fingerprint(): Promise<string> {
  const db = testDb();
  if (!fingerprintSql) {
    const tables = await db.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public'
      ORDER BY tablename`;
    fingerprintSql = tables
      .map(({ tablename }) => {
        const name = `"${tablename.replaceAll('"', '""')}"`;
        const label = `'${tablename.replaceAll("'", "''")}'`;
        return `SELECT ${label} AS t, md5(coalesce(string_agg(r::text, ',' ORDER BY r::text), '')) AS h FROM ${name} AS r`;
      })
      .join(" UNION ALL ");
  }
  const rows =
    await db.$queryRawUnsafe<{ t: string; h: string }[]>(fingerprintSql);
  return rows
    .map((row) => `${row.t}:${row.h}`)
    .sort()
    .join("|");
}

/** 1 つの入り口に、いくつかの要求を順に送る。DB が変わったら、作り直して続ける。 */
async function attack(
  target: Entry,
  variants: (valid: Body) => {
    label: string;
    spec: RequestSpec;
    mustRefuse?: boolean;
  }[],
): Promise<string[]> {
  const violations: string[] = [];
  const setUp = async () => {
    await fresh();
    const valid = await target.valid();
    return { valid, before: await fingerprint() };
  };
  let state = await setUp();
  const count = variants(state.valid).length;
  for (let index = 0; index < count; index++) {
    // 作り直すと ID が変わるので、要求は毎回、いまの正しい本文から作る
    const { label, spec, mustRefuse } = variants(state.valid)[index];
    const response = await target.handler(
      request(target.url, target.sender, spec),
    );
    const { status } = response;
    const after = await fingerprint();
    const changed = after !== state.before;
    if (status >= 500) violations.push(`${label}: ${status}`);
    if (status >= 400 && status < 500 && changed) {
      violations.push(`${label}: ${status} なのに DB が変わった`);
    }
    if (mustRefuse && status < 400) {
      violations.push(`${label}: 拒否されず ${status}`);
    }
    if (changed) state = await setUp();
  }
  return violations;
}

const BROKEN: { label: string; spec: RequestSpec }[] = [
  ...[
    ["JSON でない", "{"],
    ["空", ""],
    ["null", "null"],
    ["配列", "[]"],
    ["文字列", '"x"'],
    ["数", "1"],
    ["空のオブジェクト", "{}"],
    ["深い入れ子", `${"[".repeat(3000)}${"]".repeat(3000)}`],
    ["16KB 超", JSON.stringify({ x: "a".repeat(20_000) })],
  ].map(([label, text]) => ({
    label,
    spec: { body: text, contentType: "application/json" },
  })),
  {
    label: "種類違い(text/plain)",
    spec: { body: "id=1", contentType: "text/plain" },
  },
  {
    label: "壊れたフォーム",
    spec: { body: "--x", contentType: "multipart/form-data; boundary=x" },
  },
];

const MISSING = Symbol("missing");
const HOSTILE: [string, unknown][] = [
  ["欠落", MISSING],
  ["null", null],
  ["真偽値", true],
  ["負の数", -1],
  ["大きすぎる数", 2147483648],
  ["空文字", ""],
  ["長い文字", "あ".repeat(3000)],
  ["形の違う文字", "abc"],
  ["ない ID", "00000000-0000-4000-8000-00000000dead"],
  ["記号", "' OR '1'='1 <script>../"],
  ["片方だけの代用対", "a\uD800b"],
  ["ない日付", "2026-02-30"],
  ["配列", ["a"]],
  ["条件の形", { not: null }],
];

/** 値の場所の一覧。配列は、最初の 1 件の中も見る。 */
function paths(value: unknown, prefix: (string | number)[] = []) {
  const found: (string | number)[][] = [];
  if (Array.isArray(value)) {
    if (value.length > 0) {
      found.push([...prefix, 0], ...paths(value[0], [...prefix, 0]));
    }
  } else if (typeof value === "object" && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      found.push([...prefix, key], ...paths(child, [...prefix, key]));
    }
  }
  return found;
}

function replaced(
  valid: Body,
  where: (string | number)[],
  value: unknown,
): unknown {
  const copy = structuredClone(valid) as Record<string | number, unknown>;
  let node = copy;
  for (const key of where.slice(0, -1)) {
    node = node[key] as Record<string | number, unknown>;
  }
  const last = where[where.length - 1];
  if (value !== MISSING) node[last] = value;
  else if (Array.isArray(node)) node.splice(Number(last), 1);
  else delete node[last];
  return copy;
}

/** ID の項目(id、〜Id)。数・配列・オブジェクトは、ID になりえない。 */
const isIdKey = (key: string | number) =>
  typeof key === "string" && (key === "id" || key.endsWith("Id"));
const NEVER_AN_ID = new Set(["負の数", "大きすぎる数", "配列", "条件の形"]);

const fieldVariants = (valid: Body) =>
  paths(valid).flatMap((where) =>
    HOSTILE.map(([name, value]) => ({
      label: `${where.join(".")} = ${name}`,
      spec: asJson(replaced(valid, where, value)),
      mustRefuse: isIdKey(where[where.length - 1]) && NEVER_AN_ID.has(name),
    })),
  );

// 既知の不具合。違反の文字列が完全に同じものだけを、T-ABN-004 の判定から外し、it.fails で記録する。
// 直したら、ここと、その it.fails を消す。
type Known = { name: string; violations: string[] };
const HOME_ROOM_500: Known = {
  name: "/admin/masters/save クラス",
  violations: [
    "長い文字",
    "形の違う文字",
    "記号",
    "片方だけの代用対",
    "ない日付",
  ].map((value) => `homeRoomId = ${value}: 500`),
};
const CLOSURE_CLASS_ACCEPTED: Known = {
  name: "/admin/closures/save",
  violations: ["負の数", "大きすぎる数", "配列", "条件の形"].map(
    (value) => `classId = ${value}: 拒否されず 200`,
  ),
};
const knownViolations = [HOME_ROOM_500, CLOSURE_CLASS_ACCEPTED].flatMap(
  (known) => known.violations.map((item) => `${known.name} ${item}`),
);

/** 既知の不具合が起きる値だけを、その入り口に送る。 */
async function attackKnown(known: Known): Promise<string[]> {
  const target = ENTRIES.find((item) => item.name === known.name);
  if (!target) throw new Error(`入り口がない: ${known.name}`);
  const labels = new Set(known.violations.map((item) => item.split(":")[0]));
  return attack(target, (valid) =>
    fieldVariants(valid).filter((variant) => labels.has(variant.label)),
  );
}

function routeFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((item) => {
    const full = path.join(directory, item.name);
    if (item.isDirectory()) return routeFiles(full);
    return item.name === "route.ts" ? [full] : [];
  });
}

const timetableRows = () => testDb().lesson.count();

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

describe("全部の入り口への異常値(14-19 #3)", () => {
  it("T-ABN-001 全部の入り口が、対象か、理由のある除外になっている", () => {
    const root = path.join(process.cwd(), "app");
    const urls = routeFiles(root).map(
      (file) =>
        `/${path
          .relative(root, path.dirname(file))
          .split(path.sep)
          .filter((part) => !/^\(.*\)$/.test(part))
          .join("/")}`,
    );
    const known = new Set([
      ...ENTRIES.map((target) => target.url),
      ...Object.keys(OTHER_ROUTES),
      ...Object.keys(EXCLUDED),
    ]);
    expect(urls.filter((url) => !known.has(url))).toEqual([]);
    // 消した入り口が、一覧に残っていないことも確かめる
    expect([...known].filter((url) => !urls.includes(url))).toEqual([]);
  });

  it("T-ABN-002 比較: 正しい要求は、どの入り口でも成功する", async () => {
    const statuses: Record<string, number> = {};
    for (const target of ENTRIES) {
      await fresh();
      const valid = await target.valid();
      const response = await call(
        target.url,
        target.sender,
        target.handler,
        valid,
      );
      statuses[target.name] = response.status;
    }
    expect(statuses).toEqual(
      Object.fromEntries(ENTRIES.map((target) => [target.name, 200])),
    );
  }, 600_000);

  it("T-ABN-003 形の壊れた本文は、500 にせず、拒否したら DB を変えない", async () => {
    const violations: string[] = [];
    const download: Entry = entry(
      "/admin/export/download",
      "admin",
      exportDownload,
      body({}),
    );
    for (const target of [...ENTRIES, download]) {
      const found = await attack(target, () => BROKEN);
      violations.push(...found.map((item) => `${target.name} ${item}`));
    }
    expect(violations).toEqual([]);
  }, 900_000);

  it("T-ABN-004 項目ごとの異常値は、500 にせず、拒否したら DB を変えない", async () => {
    const violations: string[] = [];
    for (const target of ENTRIES) {
      const found = await attack(target, fieldVariants);
      violations.push(...found.map((item) => `${target.name} ${item}`));
    }
    expect(
      violations.filter((item) => !knownViolations.includes(item)),
    ).toEqual([]);
    // 外したものが、今も同じ形で起きていること(it.fails が、別の理由で通っていないことの確認)
    expect(
      violations.filter((item) => knownViolations.includes(item)).sort(),
    ).toEqual([...knownViolations].sort());
  }, 3_600_000);

  it.fails(
    "T-ABN-004a [既知 #100] ホームルーム教室の ID の形が違っても、500 にしない",
    async () => {
      expect(await attackKnown(HOME_ROOM_500)).toEqual([]);
    },
    600_000,
  );

  it.fails(
    "T-ABN-004b [既知 #105] 休み・行事の対象クラスに、文字でない値を送ったら、拒否する",
    async () => {
      expect(await attackKnown(CLOSURE_CLASS_ACCEPTED)).toEqual([]);
    },
    600_000,
  );

  it("T-ABN-005 余分な項目で、サーバーが決める値は変わらない", async () => {
    const response = await call("/reservations/apply", "student", apply, {
      ...reservation,
      id: "00000000-0000-4000-8000-00000000beef",
      status: "APPROVED",
      applicantId: USERS.admin.id,
      applicantName: "別の人",
      proxy: true,
      handledById: USERS.admin.id,
      requesterName: "別の人",
    });
    expect(response.status).toBeLessThan(500);
    const rows = await testDb().reservation.findMany();
    if (response.status >= 400) {
      expect(rows).toEqual([]);
      return;
    }
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "PENDING",
      applicantId: USERS.student.id,
      applicantName: USERS.student.name,
      proxy: false,
      handledById: null,
      requesterName: null,
    });
    expect(rows[0].id).not.toBe("00000000-0000-4000-8000-00000000beef");
  });

  it("T-ABN-006 取り込みと例外解除に、壊れた値を送っても、500 にしない", async () => {
    session.user = USERS.admin;
    const violations: string[] = [];
    const file = (name: string, bytes: Uint8Array) => [{ name, bytes }];
    const uploads: [string, { name: string; bytes: Uint8Array }[]][] = [
      ["ファイルなし", []],
      ["空のファイル", file("a.csv", new Uint8Array(0))],
      ["バイナリ", file("a.csv", new Uint8Array([0xff, 0xfe, 0x01, 0x80]))],
      ["長い 1 行", file("a.csv", utf8("a,".repeat(200_000)))],
      ["引用符が閉じない", file("a.csv", utf8('クラス,日付\r\n"abc'))],
      [
        "パスの形の名前",
        [csvFile("../../etc/passwd_202611_取込用.csv", monthCells())],
      ],
      ["長い名前", file(`${"a".repeat(1000)}.csv`, utf8("x"))],
    ];
    for (const [route, handler] of [
      ["/admin/import/check", importCheck],
      ["/admin/import/apply", importApply],
    ] as const) {
      for (const [label, files] of uploads) {
        await fresh();
        const before = await timetableRows();
        const { status } = await handler(await upload(route, files));
        if (status >= 500) violations.push(`${route} ${label}: ${status}`);
        // 正しい中身のファイル(名前だけが変)は、取り込めてよい
        if (label !== "パスの形の名前" && (await timetableRows()) !== before) {
          violations.push(`${route} ${label}: 時間割が変わった`);
        }
      }
      const text = new FormData();
      text.append("files", "abc");
      const asText = await handler(await formRequest(route, text));
      if (asText.status >= 500) {
        violations.push(`${route} 文字を送る: ${asText.status}`);
      }
      for (const { label, spec } of BROKEN) {
        // 本物の通信には Content-Length が付く。付けないと、フォームを読む前に 411 で返ってしまう。
        const sized = {
          ...spec,
          headers: { "content-length": String(Buffer.byteLength(spec.body)) },
        };
        const { status } = await handler(request(route, "admin", sized));
        if (status >= 500) violations.push(`${route} ${label}: ${status}`);
        if (status === 411)
          violations.push(`${route} ${label}: 長さを付けたのに 411`);
      }
    }

    const unlock = "/admin/import/unlock";
    // 例外解除は、締めの期間(11 月は 26 日から)でないと、DB を見る前に断る。基準の 11/10 のままでは、
    // 異常な値が DB まで届かず、入り口の確認が試されない。
    vi.setSystemTime(new Date("2026-11-30T10:00:00+09:00"));
    const good = new FormData();
    good.set("classId", ID.classA);
    good.set("month", "2026-11");
    // 比較: 正しい値は 200(この道が、DB まで通じていることの確認)
    expect((await importUnlock(await formRequest(unlock, good))).status).toBe(
      200,
    );
    const values = HOSTILE.filter(([, value]) => typeof value === "string");
    for (const key of ["classId", "month"]) {
      for (const [label, value] of values) {
        const form = new FormData();
        form.set("classId", ID.classA);
        form.set("month", "2026-11");
        form.set(key, value as string);
        const { status } = await importUnlock(await formRequest(unlock, form));
        if (status >= 500) {
          violations.push(`${unlock} ${key} = ${label}: ${status}`);
        }
      }
    }
    for (const { label, spec } of BROKEN) {
      const { status } = await importUnlock(request(unlock, "admin", spec));
      if (status >= 500) violations.push(`${unlock} ${label}: ${status}`);
    }
    expect(violations).toEqual([]);
  }, 600_000);

  it("T-ABN-007 読むだけの入り口に異常な値を送っても、500 にしない", async () => {
    const violations: string[] = [];
    const strings = HOSTILE.filter(
      (item): item is [string, string] => typeof item[1] === "string",
    );
    session.user = USERS.student;
    for (const [label, value] of strings) {
      for (const key of ["mode", "difficulty"]) {
        const url = new URL(`https://${HOST}/play/ranking`);
        url.searchParams.set("mode", MODE_IDS[0]);
        url.searchParams.set("difficulty", DIFFICULTY_IDS[0]);
        // 片方だけの代用対は、URL では置き換わる。送れる形のまま送る
        url.searchParams.set(key, value);
        const { status } = await ranking(
          new NextRequest(url, {
            headers: { host: HOST, "sec-fetch-site": "same-origin" },
          }),
        );
        if (status >= 500) {
          violations.push(`ranking ${key} = ${label}: ${status}`);
        }
      }
    }
    session.user = null;
    for (const [label, value] of strings) {
      const response = await monitorGet(
        new Request(`https://${HOST}/api/monitor/x`),
        { params: Promise.resolve({ passphrase: value }) },
      );
      const text = await response.text();
      if (response.status !== 404 || text !== "") {
        violations.push(`monitor ${label}: ${response.status}`);
      }
    }
    // 比較: 正しい合言葉は 200
    const ok = await monitorGet(new Request(`https://${HOST}/api/monitor/x`), {
      params: Promise.resolve({ passphrase: PASSPHRASE }),
    });
    expect(ok.status).toBe(200);
    expect(violations).toEqual([]);
  }, 600_000);
});
