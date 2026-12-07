// ZAP が検査するアプリを起動する: 画面を通すテストと同じビルド (npm run e2e:build) と、同じ環境変数
// (本物の秘密は 1 つもない)。外からは届かないように、このマシン (127.0.0.1) だけで待ち受ける。
//
//   npx tsx scripts/zap/serve.ts [番号]   番号は、記録する中継を前に置くときだけ指定する

import { spawn } from "node:child_process";
import { E2E_PORT, e2eDatabaseUrl, e2eServerEnv } from "../../e2e/support/env";

const port = String(Number(process.argv[2]) || E2E_PORT);

const server = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "start", "-p", port, "-H", "127.0.0.1"],
  {
    stdio: "inherit",
    // BETTER_AUTH_URL は、ブラウザから見える番号 (E2E_PORT) のままにする
    env: { ...process.env, ...e2eServerEnv(e2eDatabaseUrl()), PORT: port },
  },
);
server.on("exit", (code) => process.exit(code ?? 1));
