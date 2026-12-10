// ZAP の検査で、機器向けの入り口 (/api/gateway/*) に付ける鍵と ID を、ワークフローの環境変数に出す。
// 値は、検査用のアプリに渡しているダミー (e2e/support/env.ts)。本物の鍵ではない (リポジトリにある固定の値)。
// それでも、画面のログでは伏せ (::add-mask::)、保存する記録にも残さない (export.ts が伏せる)。
//
//   npx tsx scripts/zap/gateway.ts "$GITHUB_ENV"

import { appendFileSync } from "node:fs";
import { E2E_GATEWAY_ID, E2E_GATEWAY_KEY } from "../../e2e/support/env";

const [output] = process.argv.slice(2);
if (!output) {
  throw new Error("使い方: tsx scripts/zap/gateway.ts <環境変数のファイル>");
}
console.log(`::add-mask::${E2E_GATEWAY_KEY}`);
appendFileSync(
  output,
  `ZAP_GATEWAY_KEY=${E2E_GATEWAY_KEY}\nZAP_GATEWAY_ID=${E2E_GATEWAY_ID}\n`,
  "utf8",
);
