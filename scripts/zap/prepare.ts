// ZAP の検査の準備: 使い捨ての DB を、画面を通すテストと同じ内容にして、管理者のログインの印 (cookie) を作る。
// 接続先は、e2e の安全装置を通ったものだけ (DB を空にするので、外の DB なら、何もせず止まる)。
//
//   npx tsx scripts/zap/prepare.ts <cookie を書くファイル> [student|teacher|admin]   (省略は admin)

import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { withDb } from "../../e2e/support/db";
import globalSetup from "../../e2e/support/global-setup";
import { ZAP_MONITOR_PASSPHRASE } from "./dummy";
import { seedZapData } from "./fixtures";

async function main() {
  const [output, role = "admin"] = process.argv.slice(2);
  if (!output) {
    throw new Error(
      "使い方: tsx scripts/zap/prepare.ts <出力のファイル> [student|teacher|admin]",
    );
  }
  if (role !== "student" && role !== "teacher" && role !== "admin") {
    throw new Error("役割は student・teacher・admin のどれか");
  }
  await globalSetup();
  // 検査用のモニター (合言葉は、ダミー)。合言葉が合ったときの返答にも、攻撃を届かせる。
  await withDb((db) =>
    db.query(
      "INSERT INTO monitors (id, name, passphrase, active) VALUES ($1, $2, $3, true)",
      [randomUUID(), "検査用", ZAP_MONITOR_PASSPHRASE],
    ),
  );
  // 入り口の定義の例が、正しい要求になるためのデータ
  await withDb((db) => seedZapData(db, role));
  const state = JSON.parse(readFileSync(`e2e/.auth/${role}.json`, "utf8")) as {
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
