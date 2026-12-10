// ZAP の通信の記録 (HAR) と報告を保存する前に、ログインの印を伏せる。公開のリポジトリの保存物は、
// GitHub にログインした人なら取り出せる。印は使い捨ての DB のものだが、残さない。

import { z } from "zod";

const HIDDEN = "[伏せた]";
const SECRET_HEADERS = new Set(["cookie", "set-cookie", "authorization"]);
const HEADER_LINE = /^(cookie|set-cookie|authorization):[^\r\n]*/gim;
// これより短い切れ端は、ふつうの文字列にも当たるので、対象にしない
const MIN_SECRET = 16;

/** cookie (名前=値) から、記録に残してはいけない文字列の一覧を作る。長い順。 */
export function secretsOf(cookie: string): string[] {
  const value = cookie.slice(cookie.indexOf("=") + 1).trim();
  const decoded = decodeURIComponent(value);
  const list = [
    value,
    decoded,
    encodeURIComponent(decoded),
    ...decoded.split("."),
  ].filter((secret) => secret.length >= MIN_SECRET);
  if (list.length === 0) {
    throw new Error("伏せる値が取り出せません。cookie の形を確かめてください");
  }
  return [...new Set(list)].sort((a, b) => b.length - a.length);
}

function redactText(text: string, secrets: string[]): string {
  let result = text.replace(HEADER_LINE, `$1: ${HIDDEN}`);
  for (const secret of secrets) result = result.replaceAll(secret, HIDDEN);
  return result;
}

/** JSON の中を全部たどって、cookie と認証のヘッダーの値、ログインの印の文字列を伏せる。 */
export function redact(value: unknown, secrets: string[]): unknown {
  if (typeof value === "string") return redactText(value, secrets);
  if (Array.isArray(value)) return value.map((item) => redact(item, secrets));
  if (value === null || typeof value !== "object") return value;

  const source = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(source)) {
    result[key] =
      key === "cookies" && Array.isArray(item)
        ? item.map((cookie) => ({
            ...(redact(cookie, secrets) as object),
            value: HIDDEN,
          }))
        : redact(item, secrets);
  }
  const { name } = source;
  if (
    typeof name === "string" &&
    SECRET_HEADERS.has(name.toLowerCase()) &&
    "value" in source
  ) {
    result.value = HIDDEN;
  }
  // base64 の本文の中に印があれば、本文ごと伏せる
  if (source.encoding === "base64" && typeof source.text === "string") {
    const decoded = Buffer.from(source.text, "base64").toString("utf8");
    if (secrets.some((secret) => decoded.includes(secret))) {
      result.text = HIDDEN;
      delete result.encoding;
    }
  }
  return result;
}

/** 伏せた後の JSON を文字にする。印が 1 つでも残っていれば、例外 (保存しない)。 */
export function redactedJson(value: unknown, secrets: string[]): string {
  const text = JSON.stringify(redact(value, secrets));
  if (secrets.some((secret) => text.includes(secret))) {
    throw new Error("伏せた後の記録に、ログインの印が残っています");
  }
  return text;
}

/** 文字のまま伏せる (アプリのログ)。印が残っていれば、例外。 */
export function redactedText(text: string, secrets: string[]): string {
  const result = redactText(text, secrets);
  if (secrets.some((secret) => result.includes(secret))) {
    throw new Error("伏せた後の記録に、ログインの印が残っています");
  }
  return result;
}

const harSchema = z.object({
  log: z.object({
    entries: z.array(
      z.object({
        request: z.object({
          url: z.string(),
          headers: z.array(z.object({ name: z.string() })),
        }),
        response: z.object({ status: z.number() }),
      }),
    ),
  }),
});

export type MessageStats = {
  total: number;
  attacks: number;
  paths: number;
  adminOk: number;
};

/** 通信の記録の件数。対象 (origin) への通信がなければ、例外 (空振りを防ぐ)。 */
export function messageStats(har: unknown, origin: string): MessageStats {
  const entries = harSchema
    .parse(har)
    .log.entries.map((entry) => ({ ...entry, url: new URL(entry.request.url) }))
    .filter((entry) => entry.url.origin === origin);
  if (entries.length === 0) {
    throw new Error(`通信の記録に、対象 ${origin} への通信がありません`);
  }
  return {
    total: entries.length,
    // 攻撃の要求には、X-ZAP-Scan-ID が付く (.zap/active-plan.yaml の injectPluginIdInHeader)
    attacks: entries.filter((entry) =>
      entry.request.headers.some(
        (header) => header.name.toLowerCase() === "x-zap-scan-id",
      ),
    ).length,
    paths: new Set(entries.map((entry) => entry.url.pathname)).size,
    adminOk: entries.filter(
      (entry) =>
        entry.url.pathname.startsWith("/admin/") &&
        entry.response.status === 200,
    ).length,
  };
}

export type ScanMode = "anonymous" | "student" | "teacher" | "admin";

/**
 * ログインの状態が、意図どおりだったか。違えば、理由を返す。
 * 管理者は、ZAP の記録 (HAR) で、画面が開けていること。ログインなしは、アプリ自身の返答 (中継の記録) に、
 * 管理者の画面の 200 が 1 件もないこと (adminPagesServed)。
 *
 * ログインなしの確認に、ZAP の記録 (HAR) は使わない。ZAP は、攻撃の要求で転送先を辿り、「転送された先の
 * ログイン画面 (200)」を、元の URL の返答として残す。2026-12-10 の実行で、これを管理者の画面の 200 と
 * 取り違えて、335 件の誤報になった (中身は全部ログイン画面。アプリの返答は 307 か 401 だった)。
 * 学生・先生は、権限のない管理者の画面でも「権限がありません」の画面を 200 で返す作りなので、記録の
 * 状態では分けられない。ワークフローが、検査の前後に、役割ごとに別の方法で確かめる (zap-active.yml)。
 */
export function loginProblem(
  mode: ScanMode,
  stats: MessageStats,
  adminServedByApp: readonly string[] = [],
): string | null {
  if (mode === "admin" && stats.adminOk === 0) {
    return "管理者の画面が 1 回も開けていません。ログインできていない検査です";
  }
  if (mode === "anonymous" && adminServedByApp.length > 0) {
    return `ログインなしで、アプリが管理者の画面に 200 を返しました (${adminServedByApp.length} 件。例: ${adminServedByApp[0]})。重大な指摘の可能性があります`;
  }
  return null;
}
