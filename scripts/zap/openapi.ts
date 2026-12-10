// ZAP の active scan に、書き込みの入り口を教える (テスト方針 10 章「網羅の抜けと、埋める計画」の 2)。
// ZAP は画面のリンクをたどる方式だけでは、画面が裏で送る操作 (JSON の POST。route.ts) を知らない。
// この一覧から OpenAPI の定義を作り、ZAP に読み込ませると、全部の入り口に攻撃が届く。
//
//   npx tsx scripts/zap/openapi.ts <書き出すファイル>
//
// 本文の例の値は、形を教えるためのもの(使い捨ての DB に、実在しない ID を送る)。秘密の値は入れない。
// 入り口を足したら、tests/zap-openapi.test.ts が、この一覧にないものを見つけて失敗する。

import { writeFileSync } from "node:fs";
import { DIFFICULTY_IDS, MODE_IDS } from "../../lib/domain/mini-game";
import { ZAP_MONITOR_PASSPHRASE } from "./dummy";

const UUID = "00000000-0000-4000-8000-000000000001";
const TARGET = "http://localhost:3200";

type Example = Record<string, unknown>;

export type Entry = {
  /** app の下の route.ts の場所 (路径のパラメーターは [name]) */
  url: string;
  method: "get" | "post";
  /** 本文の種類: json / form (urlencoded) / upload (ファイル) / none (本文を読まない) */
  body: "json" | "form" | "upload" | "none";
  /** 本文 (json・form) の例。キーが項目の名前、値の型が項目の型 */
  example?: Example;
  /** GET の query の例 */
  query?: Record<string, string>;
  /** 一覧に入れた理由・注意 */
  note?: string;
};

// 予約は、まとめて(entries。最大 10 件)送る形を教える。古い形(日付 1 つ)も受け付けるが、検査では新しい形を使う。
const reservation = {
  roomId: UUID,
  entries: [
    {
      date: "2026-12-14",
      slots: [1, 2],
      purpose: "自習",
      note: "メモ",
    },
    {
      date: "2026-12-15",
      slots: [4],
      purpose: "就活",
      note: "",
    },
  ],
};

export const ENTRIES: Entry[] = [
  {
    url: "/reservations/apply",
    method: "post",
    body: "json",
    example: reservation,
  },
  {
    url: "/reservations/withdraw",
    method: "post",
    body: "json",
    example: { id: UUID },
  },
  {
    url: "/teacher/reservations/approve",
    method: "post",
    body: "json",
    example: { id: UUID, confirmed: true },
  },
  {
    url: "/teacher/reservations/reject",
    method: "post",
    body: "json",
    example: { id: UUID },
  },
  {
    url: "/teacher/reservations/cancel",
    method: "post",
    body: "json",
    example: { id: UUID },
  },
  {
    url: "/teacher/reservations/proxy",
    method: "post",
    body: "json",
    example: { ...reservation, requesterName: "佐藤", confirmed: true },
  },
  {
    url: "/teacher/reservations/requesters",
    method: "post",
    body: "json",
    example: { q: "学生" },
  },
  {
    url: "/teacher/blocks/create",
    method: "post",
    body: "json",
    example: {
      roomId: UUID,
      startDate: "2026-12-14",
      startPeriod: 1,
      endDate: "2026-12-14",
      endPeriod: 1,
    },
  },
  {
    url: "/teacher/blocks/release",
    method: "post",
    body: "json",
    example: { id: UUID },
  },
  {
    url: "/admin/masters/save",
    method: "post",
    body: "json",
    // 教室・クラス・講師・教科の 4 種類で、項目が違う。全部の項目を 1 つにまとめて送る
    // (kind を攻撃の対象にすれば、ほかの種類にも届く)。
    example: {
      kind: "rooms",
      id: UUID,
      name: "追加室",
      displayName: "佐藤",
      building: "",
      note: "",
      roomKind: "FREE",
      homeRoomId: UUID,
      startYear: "2026",
      endYear: "",
    },
  },
  {
    url: "/admin/masters/active",
    method: "post",
    body: "json",
    example: { kind: "rooms", id: UUID, active: false },
  },
  {
    url: "/admin/delete/run",
    method: "post",
    body: "json",
    example: { kind: "subjects", id: UUID, name: "消す教科" },
    note: "本人確認の時刻がないと、削除の手前で断られる。削除そのものには届かない(別の回)",
  },
  {
    url: "/admin/links/add",
    method: "post",
    body: "json",
    example: { tab: "subjects", classId: UUID, subjectId: UUID },
  },
  {
    url: "/admin/links/remove",
    method: "post",
    body: "json",
    example: { tab: "subjects", classId: UUID, subjectId: UUID },
  },
  {
    url: "/admin/closures/save",
    method: "post",
    body: "json",
    example: {
      startDate: "2026-12-15",
      endDate: "",
      name: "行事",
      classId: "",
    },
  },
  {
    url: "/admin/closures/delete",
    method: "post",
    body: "json",
    example: { id: UUID },
  },
  {
    url: "/admin/access/tag",
    method: "post",
    body: "json",
    example: { teacherId: UUID, tagId: "13" },
  },
  {
    url: "/admin/access/receiver",
    method: "post",
    body: "json",
    example: { roomId: UUID, receiverId: "305" },
  },
  {
    url: "/admin/access/receiver/remove",
    method: "post",
    body: "json",
    example: { id: UUID },
  },
  {
    url: "/admin/access/device",
    method: "post",
    body: "json",
    example: { id: UUID, roomId: UUID, receiverId: "306" },
  },
  {
    url: "/admin/access/device/remove",
    method: "post",
    body: "json",
    example: { id: UUID },
  },
  {
    url: "/admin/monitors/add",
    method: "post",
    body: "json",
    example: { name: "職員室" },
  },
  {
    url: "/admin/monitors/active",
    method: "post",
    body: "json",
    example: { id: UUID, active: false },
  },
  {
    url: "/admin/monitors/rotate",
    method: "post",
    body: "json",
    example: { id: UUID },
  },
  {
    url: "/play/score",
    method: "post",
    body: "json",
    example: {
      mode: MODE_IDS[0],
      difficulty: DIFFICULTY_IDS[0],
      value: 100,
      nickname: "たろう",
    },
  },
  {
    url: "/play/ranking",
    method: "get",
    body: "none",
    query: { mode: MODE_IDS[0], difficulty: DIFFICULTY_IDS[0] },
  },
  { url: "/admin/export/download", method: "post", body: "none" },
  { url: "/admin/import/check", method: "post", body: "upload" },
  { url: "/admin/import/apply", method: "post", body: "upload" },
  {
    url: "/admin/import/unlock",
    method: "post",
    body: "form",
    example: { classId: UUID, month: "2026-12" },
  },
  {
    url: "/api/monitor/[passphrase]",
    method: "get",
    body: "none",
    note: "合言葉つきの URL。例は、準備が DB に登録した、検査用のダミーの合言葉 (合ったときの返答にも攻撃が届く)",
  },
  {
    url: "/api/gateway/location-events",
    method: "post",
    body: "json",
    example: {
      eventId: UUID,
      eventType: "teacher_location_changed",
      gatewayId: "gateway-1",
      minor: 12,
      roomId: "304",
      status: "detected",
      occurredAt: "2026-12-10T00:59:30.000Z",
    },
    note: "中継の鍵がないと 401。検査では、ダミーの鍵と ID を、この入り口にだけ付ける (.zap/active-plan.yaml)",
  },
  {
    url: "/api/gateway/device-sync",
    method: "post",
    body: "json",
    example: {
      gatewayId: "gateway-1",
      devices: [
        { senderMac: "AA:BB:CC:DD:EE:02", seenAt: "2026-12-10T00:59:30.000Z" },
      ],
      present: [{ minor: 12, roomId: "304" }],
    },
    note: "中継の鍵がないと 401。検査では、ダミーの鍵と ID を、この入り口にだけ付ける (.zap/active-plan.yaml)",
  },
];

/** 検査に入れない入り口 (理由つき)。 */
export const EXCLUDED: Record<string, string> = {
  "/api/auth/[...all]":
    "ログインの部品(Better Auth)の入り口。ログインを切る操作もあるので、検査の設定で除外している (.zap/active-plan.yaml)",
};

type Schema = Record<string, unknown>;

function schemaOf(value: unknown): Schema {
  if (typeof value === "string") return { type: "string", example: value };
  if (typeof value === "number") {
    return {
      type: Number.isInteger(value) ? "integer" : "number",
      example: value,
    };
  }
  if (typeof value === "boolean") return { type: "boolean", example: value };
  if (Array.isArray(value)) {
    return { type: "array", items: schemaOf(value[0] ?? ""), example: value };
  }
  if (value !== null && typeof value === "object") {
    return {
      type: "object",
      properties: Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, schemaOf(item)]),
      ),
      example: value,
    };
  }
  throw new Error("例に使えない値です");
}

/** [passphrase] → {passphrase}。合言葉の例は、実在しないダミー。 */
function openApiPath(url: string): string {
  return url.replace(/\[(\w+)\]/g, "{$1}");
}

function operationOf(entry: Entry): Record<string, unknown> {
  const operation: Record<string, unknown> = {
    summary: entry.url,
    responses: { "200": { description: "ok" } },
  };
  const parameters: Record<string, unknown>[] = [];
  for (const name of [...entry.url.matchAll(/\[(\w+)\]/g)].map((m) => m[1])) {
    parameters.push({
      name,
      in: "path",
      required: true,
      schema: { type: "string", example: ZAP_MONITOR_PASSPHRASE },
    });
  }
  for (const [name, example] of Object.entries(entry.query ?? {})) {
    parameters.push({ name, in: "query", schema: { type: "string", example } });
  }
  if (parameters.length > 0) operation.parameters = parameters;

  if (entry.body === "json" || entry.body === "form") {
    if (entry.example === undefined)
      throw new Error(`${entry.url}: 例がありません`);
    operation.requestBody = {
      required: true,
      content: {
        [entry.body === "json"
          ? "application/json"
          : "application/x-www-form-urlencoded"]: {
          schema: schemaOf(entry.example),
        },
      },
    };
  } else if (entry.body === "upload") {
    operation.requestBody = {
      required: true,
      content: {
        "multipart/form-data": {
          schema: {
            type: "object",
            properties: {
              files: {
                type: "array",
                items: { type: "string", format: "binary" },
              },
            },
          },
        },
      },
    };
  }
  return operation;
}

export function buildOpenApi(entries: readonly Entry[] = ENTRIES) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const entry of entries) {
    const key = openApiPath(entry.url);
    paths[key] = { ...paths[key], [entry.method]: operationOf(entry) };
  }
  return {
    openapi: "3.0.3",
    info: { title: "ミエルームの入り口 (ZAP の検査用)", version: "1" },
    servers: [{ url: TARGET }],
    paths,
  };
}

if (process.argv[1]?.endsWith("openapi.ts")) {
  const [output] = process.argv.slice(2);
  if (!output) {
    console.error("使い方: tsx scripts/zap/openapi.ts <出力のファイル>");
    process.exit(1);
  }
  writeFileSync(output, JSON.stringify(buildOpenApi(), null, 2), "utf8");
}
