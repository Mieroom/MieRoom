// 記録する中継を起動する: ZAP は 3200 番に送り、中継がアプリ (別の番号) に渡す。
//
//   npx tsx scripts/zap/record.ts <アプリの番号> <記録のファイル>

import { appendFileSync } from "node:fs";
import { E2E_PORT } from "../../e2e/support/env";
import { createRecorder } from "./recorder";

const [upstream, file] = process.argv.slice(2);
if (!Number(upstream) || !file) {
  throw new Error(
    "使い方: tsx scripts/zap/record.ts <アプリの番号> <ファイル>",
  );
}

// 毎回開いて追記する (途中でファイルを空にしても、続きから書ける)
createRecorder(Number(upstream), (record) =>
  appendFileSync(file, `${JSON.stringify(record)}\n`, "utf8"),
).listen(E2E_PORT, "127.0.0.1");
