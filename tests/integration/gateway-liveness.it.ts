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
import { ID, seedBase } from "./support/fixtures";

// 中継(ゲートウェイ)の生存(T-GWL、外部設計書 14-17 #19、14-12 の未決): 機器の同期(IF03)を心拍に使い、
// 最後の同期から 3 分より長く来なければ、先生の位置(S05)を「確認できません」にする。さらに(14-23)、同じ
// 同期に載る「いま教室にいる先生」(present)で、先生ごとの「まだいる」を知らせ、3 分より長く確認できない
// detected・unknown は「検知エリア外」にする(中継がなくても、疑似の行は 3 分で検知エリア外)。
// the route, the real saving code, the real reading code and a real database.
// 基準の「いま」は 2026-11-10(火)10:00 JST。
// 期待値は、決めた設計(14-17 #19、14-23)から書いた(tests/cases/gateway-liveness.cases.ts と同じ内容)。

const KEY = "9f".repeat(32);
const GATEWAY = "school-pc-001";
const cfg = vi.hoisted(() => ({ key: "", id: "" }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/env", () => ({
  getEnv: () => ({
    GATEWAY_API_KEY: cfg.key,
    ALLOWED_GATEWAY_ID: cfg.id,
  }),
}));
vi.mock("@/lib/server/db", async () => {
  const { testDb } = await import("./support/db");
  return { getDb: () => testDb() };
});

import { POST } from "@/app/api/gateway/device-sync/route";
import { loadDevices } from "@/lib/server/queries/admin";
import {
  loadGatewayState,
  loadTeacherDirectory,
} from "@/lib/server/queries/common";

const HOST = "mieroom.example";
const URL = `https://${HOST}/api/gateway/device-sync`;
const NOW_MS = Date.parse("2026-11-10T10:00:00+09:00");
const MINUTE = 60 * 1000;

async function send(
  body: unknown,
  headers: Record<string, string | null> = {},
): Promise<number> {
  const all: Record<string, string> = {
    host: HOST,
    authorization: `Bearer ${KEY}`,
    "x-gateway-id": GATEWAY,
    "content-type": "application/json",
  };
  for (const [name, value] of Object.entries(headers)) {
    if (value === null) delete all[name];
    else all[name] = value;
  }
  const response = await POST(
    new NextRequest(URL, {
      method: "POST",
      headers: all,
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
  return response.status;
}

const db = () => testDb();
const emptySync = () => ({ gatewayId: GATEWAY, devices: [] });
/** 田村(タグ 12)が、教室「展示室」(受信機 304)に、まだいると知らせる同期 */
const stillHere = () => ({
  gatewayId: GATEWAY,
  devices: [],
  present: [{ minor: 12, roomId: "304" }],
});
const syncWith = (present: unknown) => ({
  gatewayId: GATEWAY,
  devices: [],
  present,
});
const seenOf = async () =>
  (await db().location.findUnique({ where: { teacherId: ID.teacher } }))
    ?.lastSeenAt ?? null;
const lastSync = async () =>
  (await db().gatewayStatus.findUnique({ where: { gatewayId: GATEWAY } }))
    ?.lastSyncAt ?? null;
/** 田村(タグ 12)の、S05 での表示。at は「いま」の時刻 */
const tamura = async (atMs: number) =>
  (await loadTeacherDirectory(2026, "", new Date(atMs))).find(
    (row) => row.id === ID.teacher,
  )?.location;

let info: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW_MS));
  await resetDatabase();
  await seedBase(); // 講師「田村」(タグ 12)、教室「展示室」「101」
  const receiver = await db().receiver.create({
    data: { receiverId: "304", roomId: ID.roomFree },
  });
  // 田村は、教室「展示室」に、検知されている(中継が、変化のときだけ送った結果)
  await db().location.create({
    data: {
      teacherId: ID.teacher,
      roomId: receiver.roomId,
      status: "DETECTED",
      lastEventId: "00000000-0000-4000-8000-000000000001",
      lastOccurredAt: new Date(NOW_MS - 30 * 1000),
      updatedAt: new Date(NOW_MS - 30 * 1000),
    },
  });
  cfg.key = KEY;
  cfg.id = GATEWAY;
  info = vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await closeDatabase();
});

describe("機器の同期を受けると、中継の生存の時刻が残る", () => {
  it("T-GWL-001 同期を受けると、最後の同期の時刻が、サーバーの時刻で保存される。機器が 0 台の同期でも。同じ ID は 1 行", async () => {
    expect(await lastSync()).toBeNull();
    expect(await send(emptySync())).toBe(200);
    expect((await lastSync())?.getTime()).toBe(NOW_MS);
    vi.setSystemTime(new Date(NOW_MS + MINUTE));
    expect(await send(emptySync())).toBe(200);
    expect((await lastSync())?.getTime()).toBe(NOW_MS + MINUTE);
    expect(await db().gatewayStatus.count()).toBe(1);
  });

  it("T-GWL-002 時刻は戻らない。遅れて処理された古い同期で、新しい時刻を上書きしない", async () => {
    vi.setSystemTime(new Date(NOW_MS + 5 * MINUTE));
    expect(await send(emptySync())).toBe(200);
    vi.setSystemTime(new Date(NOW_MS + 2 * MINUTE)); // 古い「いま」で処理された
    expect(await send(emptySync())).toBe(200);
    expect((await lastSync())?.getTime()).toBe(NOW_MS + 5 * MINUTE);
  });

  it("T-GWL-003 認証に通らない・形の違う要求は、中継が生きている印にならない(偽の心拍を作れない)", async () => {
    expect(await send(emptySync(), { authorization: "Bearer wrong" })).toBe(
      401,
    );
    expect(await send(emptySync(), { "x-gateway-id": null })).toBe(401);
    expect(await send(emptySync(), { "x-gateway-id": "other" })).toBe(401);
    expect(await send("{broken")).toBe(400);
    expect(await send({ gatewayId: GATEWAY, devices: "x" })).toBe(400);
    expect(await send({ gatewayId: "other-id", devices: [] })).toBe(400); // ヘッダーと違う
    cfg.key = ""; // 受け口が無効
    expect(await send(emptySync())).toBe(403);
    expect(await lastSync()).toBeNull();
    expect(await db().gatewayStatus.count()).toBe(0);
  });
});

describe("先生の位置の表示(S05)", () => {
  it("T-GWL-010 一度も同期が来ていなければ、中継が止まったとは言わない(確認できません、にならない)。時間がたてば、検知エリア外", async () => {
    expect(await tamura(NOW_MS)).toEqual({ kind: "room", room: "展示室" });
    expect(await tamura(NOW_MS + 24 * 60 * MINUTE)).toEqual({
      kind: "out-of-area",
    });
  });

  it("T-GWL-011 最後の同期から 3 分までは教室が出る。3 分より 1 ミリ秒長いと、「確認できません」", async () => {
    expect(await send(stillHere())).toBe(200); // 同期は、NOW_MS
    expect(await tamura(NOW_MS + MINUTE)).toEqual({
      kind: "room",
      room: "展示室",
    });
    expect(await tamura(NOW_MS + 3 * MINUTE)).toEqual({
      kind: "room",
      room: "展示室",
    });
    expect(await tamura(NOW_MS + 3 * MINUTE + 1)).toEqual({
      kind: "unavailable",
    });
    expect(await tamura(NOW_MS + 60 * MINUTE)).toEqual({
      kind: "unavailable",
    });
  });

  it("T-GWL-012 中継が戻って同期が来れば、教室の表示に戻る。位置の行は、書き換えていない", async () => {
    expect(await send(stillHere())).toBe(200);
    expect(await tamura(NOW_MS + 10 * MINUTE)).toEqual({
      kind: "unavailable",
    });
    vi.setSystemTime(new Date(NOW_MS + 10 * MINUTE));
    expect(await send(stillHere())).toBe(200);
    expect(await tamura(NOW_MS + 10 * MINUTE)).toEqual({
      kind: "room",
      room: "展示室",
    });
    const location = await db().location.findUniqueOrThrow({
      where: { teacherId: ID.teacher },
    });
    expect(location.status).toBe("DETECTED"); // 表示のときに計算しただけ
    expect(location.roomId).toBe(ID.roomFree);
  });

  it("T-GWL-013 中継が止まっていても、タグが未登録の講師は、位置情報なしのまま", async () => {
    await db().teacher.update({
      where: { id: ID.teacher },
      data: { tagId: null },
    });
    expect(await send(emptySync())).toBe(200);
    expect(await tamura(NOW_MS + 10 * MINUTE)).toEqual({ kind: "no-tag" });
  });

  it("T-GWL-015 中継の状態の読み込み: 行がなければ null と「止まっていない」。同期のあとは、その時刻と、3 分を境にした「止まっている」", async () => {
    expect(await loadGatewayState(new Date(NOW_MS))).toEqual({
      lastSyncAt: null,
      stale: false,
    });
    expect(await send(emptySync())).toBe(200);
    const fresh = await loadGatewayState(new Date(NOW_MS + 3 * MINUTE));
    expect(fresh.lastSyncAt?.getTime()).toBe(NOW_MS);
    expect(fresh.stale).toBe(false);
    const stopped = await loadGatewayState(new Date(NOW_MS + 3 * MINUTE + 1));
    expect(stopped.stale).toBe(true);
  });

  it("T-GWL-016 S25 の「機器」に出す中継の状態: まだ同期がなければ null、同期のあとは日本時間の時刻、3 分を過ぎれば止まっている", async () => {
    const never = await loadDevices(new Date(NOW_MS));
    expect(never.gateway).toEqual({ lastSync: null, stale: false });
    expect(await send(emptySync())).toBe(200);
    const alive = await loadDevices(new Date(NOW_MS + MINUTE));
    expect(alive.gateway).toEqual({ lastSync: "11/10 10:00", stale: false });
    const stopped = await loadDevices(new Date(NOW_MS + 4 * MINUTE));
    expect(stopped.gateway).toEqual({ lastSync: "11/10 10:00", stale: true });
  });

  it("T-GWL-014 ログに、鍵・MAC を出さない(心拍の追加で、ログの内容が増えない)", async () => {
    expect(await send(emptySync())).toBe(200);
    const lines = info.mock.calls.map((call: unknown[]) => String(call[0]));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("gateway.device-sync");
    expect(lines[0]).not.toContain(KEY);
    expect(lines[0]).not.toContain("Bearer");
  });
});

describe("先生ごとの「まだいる」と期限(14-23)", () => {
  it("T-GWL-020 同期の present に載った先生は、最後に確認した時刻がサーバーの時刻で残る。位置(教室・状態・イベント)は変わらない", async () => {
    const before = await db().location.findUniqueOrThrow({
      where: { teacherId: ID.teacher },
    });
    expect(before.lastSeenAt).toBeNull();
    expect(await send(stillHere())).toBe(200);
    expect((await seenOf())?.getTime()).toBe(NOW_MS);
    vi.setSystemTime(new Date(NOW_MS + MINUTE));
    expect(await send(stillHere())).toBe(200);
    expect((await seenOf())?.getTime()).toBe(NOW_MS + MINUTE);
    const after = await db().location.findUniqueOrThrow({
      where: { teacherId: ID.teacher },
    });
    expect({ ...after, lastSeenAt: null }).toEqual(before);
  });

  it("T-GWL-021 中継がなくても(疑似の行)、更新から 3 分までは教室。3 分より 1 ミリ秒長いと、検知エリア外", async () => {
    // 行の更新は NOW_MS の 30 秒前。同期は 1 度も来ていない。
    expect(await tamura(NOW_MS)).toEqual({ kind: "room", room: "展示室" });
    expect(await tamura(NOW_MS + 2 * MINUTE + 30_000)).toEqual({
      kind: "room",
      room: "展示室",
    });
    expect(await tamura(NOW_MS + 2 * MINUTE + 30_001)).toEqual({
      kind: "out-of-area",
    });
    expect(await tamura(NOW_MS + 60 * MINUTE)).toEqual({
      kind: "out-of-area",
    });
  });

  it("T-GWL-022 中継が 1 分ごとに「まだいる」を送り続ければ、10 分たっても教室のまま(同じ教室に何時間いても消えない)", async () => {
    for (let minute = 1; minute <= 10; minute += 1) {
      vi.setSystemTime(new Date(NOW_MS + minute * MINUTE));
      expect(await send(stillHere())).toBe(200);
    }
    expect(await tamura(NOW_MS + 10 * MINUTE + 30_000)).toEqual({
      kind: "room",
      room: "展示室",
    });
  });

  it("T-GWL-023 中継は生きていても、その先生が present にいなければ、3 分で検知エリア外(確認できません、ではない)", async () => {
    for (let minute = 1; minute <= 10; minute += 1) {
      vi.setSystemTime(new Date(NOW_MS + minute * MINUTE));
      expect(await send(syncWith([]))).toBe(200);
    }
    expect(await tamura(NOW_MS + 10 * MINUTE + 30_000)).toEqual({
      kind: "out-of-area",
    });
  });

  it("T-GWL-024 present が位置と合わないときは、何も更新しない(別の教室、登録のない先生・受信機、無効の先生、offline、位置のない先生)。200", async () => {
    await db().receiver.create({
      data: { receiverId: "305", roomId: ID.roomHome },
    });
    // 位置のない先生(タグ 13)
    await db().teacher.create({
      data: { displayName: "山田", tagId: "13" },
    });
    // 別の教室(305)、登録のない先生(99)、登録のない受信機(999)、位置のない先生(13)
    const unmatched = [
      { minor: 12, roomId: "305" },
      { minor: 99, roomId: "304" },
      { minor: 12, roomId: "999" },
      { minor: 13, roomId: "304" },
    ];
    expect(await send(syncWith(unmatched))).toBe(200);
    expect(await seenOf()).toBeNull();
    expect(await db().location.count()).toBe(1); // 位置のない先生に、行は作らない

    // 無効の先生
    await db().teacher.update({
      where: { id: ID.teacher },
      data: { active: false },
    });
    expect(await send(stillHere())).toBe(200);
    expect(await seenOf()).toBeNull();
    await db().teacher.update({
      where: { id: ID.teacher },
      data: { active: true },
    });

    // offline の行
    await db().location.update({
      where: { teacherId: ID.teacher },
      data: { status: "OFFLINE" },
    });
    expect(await send(stillHere())).toBe(200);
    expect(await seenOf()).toBeNull();

    // 合う条件に戻せば、更新される(上の「何もしない」は、データの不備ではなく、規則のため)
    await db().location.update({
      where: { teacherId: ID.teacher },
      data: { status: "DETECTED" },
    });
    expect(await send(stillHere())).toBe(200);
    expect((await seenOf())?.getTime()).toBe(NOW_MS);
  });

  it("T-GWL-025 時刻は戻らない。遅れて処理された古い present で、新しい時刻を上書きしない", async () => {
    vi.setSystemTime(new Date(NOW_MS + 5 * MINUTE));
    expect(await send(stillHere())).toBe(200);
    vi.setSystemTime(new Date(NOW_MS + 2 * MINUTE));
    expect(await send(stillHere())).toBe(200);
    expect((await seenOf())?.getTime()).toBe(NOW_MS + 5 * MINUTE);
  });

  it("T-GWL-026 形の違う present・認証に通らない要求は、時刻を更新せず、中継が生きている印にもならない", async () => {
    const bad: unknown[] = [
      [{ minor: "12", roomId: "304" }], // 数は数
      [{ minor: 12, roomId: "" }],
      [{ minor: -1, roomId: "304" }],
      [{ minor: 65536, roomId: "304" }],
      [{ minor: 12, roomId: "304", status: "detected" }], // 知らない項目
      Array.from({ length: 201 }, (_, index) => ({
        minor: index,
        roomId: "304",
      })),
      "x",
    ];
    for (const present of bad) {
      expect(await send(syncWith(present))).toBe(400);
    }
    expect(await send(stillHere(), { authorization: "Bearer wrong" })).toBe(
      401,
    );
    cfg.key = "";
    expect(await send(stillHere())).toBe(403);
    expect(await seenOf()).toBeNull();
    expect(await db().gatewayStatus.count()).toBe(0);
  });

  it("T-GWL-027 中継が止まっていて、位置も期限切れなら、「確認できません」が先(止まっていると分かる)", async () => {
    expect(await send(syncWith([]))).toBe(200); // 同期は NOW_MS。先生の確認は、その前
    expect(await tamura(NOW_MS + 10 * MINUTE)).toEqual({
      kind: "unavailable",
    });
  });

  it("T-GWL-028 unknown も、detected と同じ。3 分までは教室、present があれば続き、なければ検知エリア外", async () => {
    await db().location.update({
      where: { teacherId: ID.teacher },
      data: { status: "UNKNOWN" },
    });
    expect(await tamura(NOW_MS + 2 * MINUTE + 30_000)).toEqual({
      kind: "room",
      room: "展示室",
    });
    expect(await tamura(NOW_MS + 2 * MINUTE + 30_001)).toEqual({
      kind: "out-of-area",
    });
    vi.setSystemTime(new Date(NOW_MS + 2 * MINUTE));
    expect(await send(stillHere())).toBe(200);
    expect(await tamura(NOW_MS + 5 * MINUTE)).toEqual({
      kind: "room",
      room: "展示室",
    });
  });

  it("T-GWL-029 offline は、確認の時刻に関わらず検知エリア外のまま。タグ未登録は位置情報なしのまま", async () => {
    await db().location.update({
      where: { teacherId: ID.teacher },
      data: { status: "OFFLINE" },
    });
    expect(await send(stillHere())).toBe(200);
    expect(await tamura(NOW_MS)).toEqual({ kind: "out-of-area" });
    await db().teacher.update({
      where: { id: ID.teacher },
      data: { tagId: null },
    });
    expect(await tamura(NOW_MS + 60 * MINUTE)).toEqual({ kind: "no-tag" });
  });

  it("T-GWL-030 ログには、先生の人数と更新した数だけを出し、タグ・教室・MAC・鍵は出さない", async () => {
    expect(await send(stillHere())).toBe(200);
    const lines = info.mock.calls.map((call: unknown[]) => String(call[0]));
    expect(lines).toHaveLength(1);
    const fields = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(fields.present).toBe(1);
    expect(fields.refreshed).toBe(1);
    expect(lines[0]).not.toContain("minor");
    expect(lines[0]).not.toContain("roomId");
    expect(lines[0]).not.toContain('"304"');
    expect(lines[0]).not.toContain(KEY);
  });
});
