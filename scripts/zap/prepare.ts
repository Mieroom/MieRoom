// ZAP の検査の準備: 使い捨ての DB を、画面を通すテストと同じ内容にして、管理者のログインの印 (cookie) を作る。
// 接続先は、e2e の安全装置を通ったものだけ (DB を空にするので、外の DB なら、何もせず止まる)。
//
//   npx tsx scripts/zap/prepare.ts <cookie を書くファイル>

import { readFileSync, writeFileSync } from "node:fs";
import globalSetup from "../../e2e/support/global-setup";

async function main() {
  const [output] = process.argv.slice(2);
  if (!output) {
    throw new Error("使い方: tsx scripts/zap/prepare.ts <出力のファイル>");
  }
  await globalSetup();
  const state = JSON.parse(readFileSync("e2e/.auth/admin.json", "utf8")) as {
    cookies: { name: string; value: string }[];
  };
  const { name, value } = state.cookies[0];
  // 試験用の鍵で作った値だが、ログには出さない
  if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${value}`);
  writeFileSync(output, `${name}=${value}`, "utf8");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
