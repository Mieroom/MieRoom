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
// 最後の同期から 3 分より長く来なければ、先生の位置(S05)を「確認できません」にする。the route, the real
// saving code, the real reading code and a real database. 基準の「いま」は 2026-11-10(火)10:00 JST。
// 期待値は、決めた設計(14-17 #19)から書いた(tests/cases/gateway-liveness.cases.ts と同じ内容)。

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
  it("T-GWL-010 一度も同期が来ていなければ、これまでどおり、教室が出る(機器の同期を送らない中継を巻き込まない)", async () => {
    expect(await tamura(NOW_MS)).toEqual({ kind: "room", room: "展示室" });
    expect(await tamura(NOW_MS + 24 * 60 * MINUTE)).toEqual({
      kind: "room",
      room: "展示室",
    });
  });

  it("T-GWL-011 最後の同期から 3 分までは教室が出る。3 分より 1 ミリ秒長いと、「確認できません」", async () => {
    expect(await send(emptySync())).toBe(200); // 同期は、NOW_MS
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
    expect(await send(emptySync())).toBe(200);
    expect(await tamura(NOW_MS + 10 * MINUTE)).toEqual({
      kind: "unavailable",
    });
    vi.setSystemTime(new Date(NOW_MS + 10 * MINUTE));
    expect(await send(emptySync())).toBe(200);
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
