// active scan の通信の記録と報告を、ログインの印を伏せてから、保存用のフォルダに書く。
// 件数を CI の注記に出し、ログインの状態が意図どおりかを確かめる。伏せられないときは、何も書かない。
//
//   npx tsx scripts/zap/export.ts <ZAP の出力のフォルダ> <保存用のフォルダ> <admin|anonymous> <cookie のファイル>

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { E2E_BASE_URL } from "../../e2e/support/env";
import { loginProblem, messageStats, redactedJson, secretsOf } from "./redact";
import { annotation } from "./summary";

const [input, output, mode, cookieFile] = process.argv.slice(2);
if (
  !input ||
  !output ||
  (mode !== "admin" && mode !== "anonymous") ||
  !cookieFile
) {
  throw new Error(
    "使い方: tsx scripts/zap/export.ts <入力> <出力> <admin|anonymous> <cookie のファイル>",
  );
}

const secrets = secretsOf(readFileSync(cookieFile, "utf8"));
const read = (name: string): unknown =>
  JSON.parse(readFileSync(join(input, name), "utf8"));

const har = read("messages.har");
const stats = messageStats(har, E2E_BASE_URL);
// 2 つとも伏せられることを確かめてから、書く
const files = [
  ["messages.har", redactedJson(har, secrets)],
  ["report.json", redactedJson(read("report.json"), secrets)],
] as const;

mkdirSync(output, { recursive: true });
for (const [name, text] of files) {
  writeFileSync(join(output, `${mode}-${name}`), text, "utf8");
}

console.log(
  annotation(`ZAP active ${mode} 範囲`, [
    `通信 ${stats.total} 件、うち攻撃の印つき ${stats.attacks} 件`,
    `パス ${stats.paths} 種類、管理者の画面の 200 は ${stats.adminOk} 件`,
  ]),
);
if (stats.attacks === 0) {
  console.log(
    "::warning::通信の記録に、攻撃の要求が 1 件もありません (記録に入らないか、攻撃していない)",
  );
}
const problem = loginProblem(mode, stats);
if (problem) {
  console.log(`::error::${problem}`);
  process.exit(1);
}
