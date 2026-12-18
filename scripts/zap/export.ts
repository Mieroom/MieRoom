// active scan の記録を、ログインの印を伏せてから、保存用のフォルダに書く。件数を CI の注記に出し、
// ログインの状態が意図どおりかを確かめる。1 つでも伏せられないときは、何も書かない。
//
//   npx tsx scripts/zap/export.ts <ZAP の出力のフォルダ> <保存用のフォルダ> <admin|anonymous> \
//     <cookie のファイル> <中継の記録> <アプリのログ>

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { E2E_BASE_URL } from "../../e2e/support/env";
import {
  entryAcceptance,
  entryCoverage,
  monitorValidAttacks,
} from "./coverage";
import { ZAP_MONITOR_PASSPHRASE } from "./dummy";
import { ENTRIES } from "./openapi";
import {
  adminPagesServed,
  requestStats,
  scanStats,
  type RequestRecord,
} from "./recorder";
import {
  loginProblem,
  messageStats,
  type ScanMode,
  redactedJson,
  redactedText,
  secretsOf,
} from "./redact";
import { annotation } from "./summary";

const MODES: readonly string[] = ["anonymous", "student", "teacher", "admin"];
const [input, output, mode, cookieFile, requestFile, serverLog] =
  process.argv.slice(2);
if (
  !input ||
  !output ||
  !MODES.includes(mode) ||
  !cookieFile ||
  !requestFile ||
  !serverLog
) {
  throw new Error(
    "使い方: tsx scripts/zap/export.ts <入力> <出力> <anonymous|student|teacher|admin> <cookie> <中継の記録> <アプリのログ>",
  );
}

// 伏せる値: ログインの印と、機器向けの入り口に付けた鍵 (検査用のダミーだが、記録には残さない)
const gatewayKey = process.env.ZAP_GATEWAY_KEY;
const secrets = [
  ...secretsOf(readFileSync(cookieFile, "utf8")),
  ...(gatewayKey ? [gatewayKey] : []),
];
const read = (name: string): unknown =>
  JSON.parse(readFileSync(join(input, name), "utf8"));

const har = read("messages.har");
const report = read("report.json");
const records = readFileSync(requestFile, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line) as RequestRecord);
const log = readFileSync(serverLog, "utf8");

const messages = messageStats(har, E2E_BASE_URL);
const requests = requestStats(records);
const scan = scanStats(report);
const coverage = entryCoverage(records, ENTRIES);
const monitor = monitorValidAttacks(records, ZAP_MONITOR_PASSPHRASE);
const acceptance = entryAcceptance(records, ENTRIES, mode as ScanMode);
const logErrors = log
  .split("\n")
  .filter((line) => /⨯|\berror\b/i.test(line)).length;

// すべて伏せられることを確かめてから、書く
const files = [
  ["messages.har", redactedJson(har, secrets)],
  ["report.json", redactedJson(report, secrets)],
  [
    "requests.jsonl",
    records.map((record) => redactedJson(record, secrets)).join("\n"),
  ],
  ["server.log", redactedText(log, secrets)],
] as const;

mkdirSync(output, { recursive: true });
for (const [name, text] of files) {
  writeFileSync(join(output, `${mode}-${name}`), text, "utf8");
}

console.log(
  annotation(`ZAP active ${mode} 範囲`, [
    `ZAP の統計: 攻撃の要求 ${scan.sent} 件、飛ばした規則 ${scan.skipped.join(" ") || "なし"}`,
    `中継の記録: ${requests.total} 件 (うち攻撃の印つき ${requests.attacks} 件、規則 ${requests.rules} 種類、返答なし ${requests.failed} 件)`,
    `教えた入り口 ${coverage.total} 個のうち、攻撃が届いたもの ${coverage.reached.length} 個。届かなかったもの: ${coverage.missing.join("、") || "なし"}`,
    `この立場で受け付けられるはずの入り口 ${acceptance.total} 個のうち、受け付けられたもの ${acceptance.accepted.length} 個。断られたままのもの: ${acceptance.refused.join("、") || "なし"}`,
    `モニターの合言葉が合ったときの入り口への攻撃: ${monitor.attacks} 件 (うち 200 の返答 ${monitor.ok} 件)`,
    `500 台の返答: ${requests.serverErrors} 件、アプリのログの error の行: ${logErrors} 行`,
    ...requests.errorPaths,
    `ZAP の記録 (巡回と指摘になった要求だけ): ${messages.total} 件、パス ${messages.paths} 種類、管理者の画面の 200 は ${messages.adminOk} 件`,
  ]),
);
if (requests.attacks === 0) {
  console.log("::warning::中継の記録に、攻撃の要求が 1 件もありません");
}
if (coverage.missing.length > 0) {
  console.log(
    `::warning::攻撃が届かなかった入り口が ${coverage.missing.length} 個あります: ${coverage.missing.join("、")}`,
  );
}
if (monitor.attacks === 0) {
  console.log(
    "::warning::モニターの合言葉が合ったときの入り口に、攻撃が 1 件も届いていません",
  );
}
if (requests.serverErrors > 0) {
  console.log(
    `::warning::攻撃の中で、500 台の返答が ${requests.serverErrors} 件ありました`,
  );
}
const problem = loginProblem(
  mode as ScanMode,
  messages,
  adminPagesServed(records),
);
if (problem) {
  console.log(`::error::${problem}`);
}
// 正しい要求が受け付けられない入り口があれば、検査が浅いので、失敗にする (記録は保存する)
if (acceptance.refused.length > 0) {
  console.log(
    `::error::正しい要求が受け付けられない入り口が ${acceptance.refused.length} 個あります: ${acceptance.refused.join("、")}`,
  );
}
if (problem || acceptance.refused.length > 0) {
  process.exit(1);
}
