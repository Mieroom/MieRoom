// ZAP の active scan に、書き込みの入り口を教える (テスト方針 10 章「網羅の抜けと、埋める計画」の 2)。
// ZAP は画面のリンクをたどる方式だけでは、画面が裏で送る操作 (JSON の POST。route.ts) を知らない。
// この一覧から OpenAPI の定義を作り、ZAP に読み込ませると、全部の入り口に攻撃が届く。
//
//   npx tsx scripts/zap/openapi.ts <書き出すファイル>
//
// 本文の例の値は、正しい要求になるもの(準備が使い捨ての DB に入れた ID を送る)。秘密の値は入れない。
// ZAP はまず例のとおりに送り、それから項目を 1 つずつ攻撃の値に変える。例が断られる入り口は、保存などの
// 最後の処理が攻撃されない。2026-12-15 の実行まで、33 のうち 27 がそうだった (テスト実施記録 #208)。
// 入り口を足したら、tests/zap-openapi.test.ts が、この一覧にないものを見つけて失敗する。

import { writeFileSync } from "node:fs";
import { E2E_GATEWAY_ID } from "../../e2e/support/env";
import { targetDate } from "../../e2e/support/world";
import { DIFFICULTY_IDS, MODE_IDS } from "../../lib/domain/mini-game";
import { addDays } from "../../lib/domain/school-date";
import { ZAP_ID, ZAP_MONITOR_PASSPHRASE } from "./dummy";

// 日付は、実行のたびに、いまの日本時間から計算する (固定の日付は、過ぎると全部断られる)
const DATE = targetDate();
const LATER = addDays(DATE, 7);
const NOW = new Date().toISOString();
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
  /** この入り口を使える、いちばん低い立場。public はログインなし、gateway は中継の鍵 */
  who: "public" | "gateway" | "student" | "teacher" | "admin";
  /** 例を受け付けさせられない入り口は、その理由 (受け付けの確認から外す) */
  noAccept?: string;
  /** who より上の立場でも、使えない決まりの立場 (ミニゲームは、先生には 404) */
  excludes?: readonly "teacher"[];
};

// 予約は、まとめて(entries。最大 10 件)送る形を教える。古い形(日付 1 つ)も受け付けるが、検査では新しい形を使う。
const reservation = {
  roomId: ZAP_ID.room,
  entries: [
    {
      date: DATE,
      slots: [1, 2],
      purpose: "自習",
      note: "メモ",
    },
    {
      roomId: ZAP_ID.homeRoom,
      date: DATE,
      slots: [5],
      purpose: "就活",
      note: "",
    },
  ],
};

export const ENTRIES: Entry[] = [
  {
    url: "/reservations/apply",
    who: "student",
    method: "post",
    body: "json",
    example: reservation,
  },
  {
    url: "/reservations/withdraw",
    who: "student",
    method: "post",
    body: "json",
    example: { id: ZAP_ID.withdraw },
  },
  {
    url: "/teacher/reservations/approve",
    who: "teacher",
    method: "post",
    body: "json",
    example: { id: ZAP_ID.approve, confirmed: true },
  },
  {
    url: "/teacher/reservations/reject",
    who: "teacher",
    method: "post",
    body: "json",
    example: { id: ZAP_ID.reject },
  },
  {
    url: "/teacher/reservations/cancel",
    who: "teacher",
    method: "post",
    body: "json",
    example: { id: ZAP_ID.cancel },
  },
  {
    url: "/teacher/reservations/proxy",
    who: "teacher",
    method: "post",
    body: "json",
    example: { ...reservation, requesterName: "佐藤", confirmed: true },
  },
  {
    url: "/teacher/reservations/requesters",
    who: "teacher",
    method: "post",
    body: "json",
    example: { q: "学生" },
  },
  {
    url: "/teacher/blocks/create",
    who: "teacher",
    method: "post",
    body: "json",
    // 予約の例 (1 限と 3 限) と重ならないように、4 限を止める
    example: {
      roomId: ZAP_ID.room,
      startDate: DATE,
      startPeriod: 4,
      endDate: DATE,
      endPeriod: 4,
    },
  },
  {
    url: "/teacher/blocks/release",
    who: "teacher",
    method: "post",
    body: "json",
    example: { id: ZAP_ID.block },
  },
  {
    url: "/admin/masters/save",
    who: "admin",
    method: "post",
    body: "json",
    // 教室・クラス・講師・教科の 4 種類で、項目が違う。全部の項目を 1 つにまとめて送る
    // (kind を攻撃の対象にすれば、ほかの種類にも届く)。
    example: {
      kind: "rooms",
      name: "追加室",
      displayName: "佐藤",
      building: "",
      note: "",
      roomKind: "FREE",
      homeRoomId: ZAP_ID.homeRoom,
      startYear: "2026",
      endYear: "",
    },
  },
  {
    url: "/admin/masters/active",
    who: "admin",
    method: "post",
    body: "json",
    example: { kind: "rooms", id: ZAP_ID.spareRoom, active: false },
  },
  {
    url: "/admin/delete/run",
    who: "admin",
    method: "post",
    body: "json",
    example: { kind: "subjects", id: ZAP_ID.subject, name: "検査の教科" },
    note: "本人確認の時刻がないと、削除の手前で断られる。削除そのものには届かない(別の回)",
    noAccept:
      "直前の本人確認が要る。中身は結合テスト (T-ABN、T-DEL) で確かめる",
  },
  {
    url: "/admin/links/add",
    who: "admin",
    method: "post",
    body: "json",
    example: {
      tab: "subjects",
      classId: ZAP_ID.classA,
      subjectId: ZAP_ID.subject,
    },
  },
  {
    url: "/admin/links/remove",
    who: "admin",
    method: "post",
    body: "json",
    example: {
      tab: "subjects",
      classId: ZAP_ID.classA,
      subjectId: ZAP_ID.linkedSubject,
    },
  },
  {
    url: "/admin/closures/save",
    who: "admin",
    method: "post",
    body: "json",
    example: {
      startDate: LATER,
      endDate: "",
      name: "行事",
      classId: "",
    },
  },
  {
    url: "/admin/closures/delete",
    who: "admin",
    method: "post",
    body: "json",
    example: { id: ZAP_ID.closure },
  },
  {
    url: "/admin/access/tag",
    who: "admin",
    method: "post",
    body: "json",
    example: { teacherId: ZAP_ID.teacher, tagId: "91" },
  },
  {
    url: "/admin/access/receiver",
    who: "admin",
    method: "post",
    body: "json",
    example: { roomId: ZAP_ID.room, receiverId: "391" },
  },
  {
    url: "/admin/access/receiver/remove",
    who: "admin",
    method: "post",
    body: "json",
    example: { id: ZAP_ID.receiver },
  },
  {
    url: "/admin/access/device",
    who: "admin",
    method: "post",
    body: "json",
    example: { id: ZAP_ID.device, roomId: ZAP_ID.room, receiverId: "392" },
  },
  {
    url: "/admin/access/device/remove",
    who: "admin",
    method: "post",
    body: "json",
    example: { id: ZAP_ID.oldDevice },
  },
  {
    url: "/admin/monitors/add",
    who: "admin",
    method: "post",
    body: "json",
    example: { name: "職員室" },
  },
  {
    url: "/admin/monitors/active",
    who: "admin",
    method: "post",
    body: "json",
    example: { id: ZAP_ID.monitorToggle, active: false },
  },
  {
    url: "/admin/monitors/rotate",
    who: "admin",
    method: "post",
    body: "json",
    example: { id: ZAP_ID.monitorRotate },
  },
  {
    url: "/play/score",
    who: "student",
    excludes: ["teacher"],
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
    who: "student",
    excludes: ["teacher"],
    method: "get",
    body: "none",
    query: { mode: MODE_IDS[0], difficulty: DIFFICULTY_IDS[0] },
  },
  {
    url: "/admin/export/download",
    who: "admin",
    method: "post",
    body: "none",
    noAccept: "本文を読まないので、受け付けられても攻撃の中身は変わらない",
  },
  {
    url: "/admin/import/check",
    who: "admin",
    method: "post",
    body: "upload",
    noAccept:
      "正しい CSV を ZAP が作れない。結合テスト (T-ABN-006、T-IMP) で確かめる",
  },
  {
    url: "/admin/import/apply",
    who: "admin",
    method: "post",
    body: "upload",
    noAccept:
      "正しい CSV を ZAP が作れない。結合テスト (T-ABN-006、T-IMP) で確かめる",
  },
  {
    url: "/admin/import/unlock",
    who: "admin",
    method: "post",
    body: "form",
    example: { classId: ZAP_ID.classA, month: DATE.slice(0, 7) },
    noAccept:
      "締めたあとの当月だけ受け付ける (実行する日で変わる)。結合テストで確かめる",
  },
  {
    url: "/api/monitor/[passphrase]",
    who: "public",
    method: "get",
    body: "none",
    note: "合言葉つきの URL。例は、準備が DB に登録した、検査用のダミーの合言葉 (合ったときの返答にも攻撃が届く)",
  },
  {
    url: "/api/gateway/location-events",
    who: "gateway",
    method: "post",
    body: "json",
    // gatewayId は、ヘッダーの ID と同じでないと断られる
    example: {
      eventId: "00000000-0000-4000-8000-000000000999",
      eventType: "teacher_location_changed",
      gatewayId: E2E_GATEWAY_ID,
      minor: 12,
      roomId: "304",
      status: "detected",
      occurredAt: NOW,
    },
    note: "中継の鍵がないと 401。検査では、ダミーの鍵と ID を、この入り口にだけ付ける (.zap/active-plan.yaml)",
  },
  {
    url: "/api/gateway/device-sync",
    who: "gateway",
    method: "post",
    body: "json",
    example: {
      gatewayId: E2E_GATEWAY_ID,
      devices: [{ senderMac: "AA:BB:CC:DD:EE:02", seenAt: NOW }],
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

/**
 * 英数字だけの JSON (日本語は \uXXXX)。ZAP は Content-Type に文字コードの指定がない本文を
 * ISO-8859-1 で送るので、日本語がそのままだと「??」になる (2026-12-15 に実物で確認)。
 */
export function asciiJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[\u007f-\uffff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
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
      content:
        entry.body === "json"
          ? {
              "application/json": {
                schema: schemaOf(entry.example),
                // ZAP は、この文字列を、そのまま本文にする
                example: asciiJson(entry.example),
              },
            }
          : {
              "application/x-www-form-urlencoded": {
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
