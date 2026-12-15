// ZAP の実行の設定に、機器向けの鍵と ID を書き込む。ZAP の置き換えの規則 (replacer) は、環境変数を
// 読まない (2026-12-15 に実物で確認。ZAP_GATEWAY_ID の印の文字が、そのまま送られていた)。
// 書き出した設定は、作業用のフォルダに置き、保存 (artifact) には含めない。
//
//   npx tsx scripts/zap/plan.ts <書き出すファイル>

import { readFileSync, writeFileSync } from "node:fs";

const NAMES = ["ZAP_GATEWAY_KEY", "ZAP_GATEWAY_ID"] as const;

export function renderPlan(
  template: string,
  env: Record<string, string | undefined>,
): string {
  let text = template;
  for (const name of NAMES) {
    const value = env[name];
    if (!value) throw new Error(`${name} がありません`);
    if (!/^[A-Za-z0-9._-]+$/.test(value)) {
      throw new Error(`${name} に、設定に書き込めない文字があります`);
    }
    text = text.replaceAll(`\${${name}}`, value);
  }
  return text;
}

if (process.argv[1]?.endsWith("plan.ts")) {
  const [output] = process.argv.slice(2);
  if (!output) {
    console.error("使い方: tsx scripts/zap/plan.ts <出力のファイル>");
    process.exit(1);
  }
  const template = readFileSync(".zap/active-plan.yaml", "utf8");
  writeFileSync(output, renderPlan(template, process.env), "utf8");
}
