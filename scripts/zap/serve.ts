// ZAP が検査するアプリを起動する: 画面を通すテストと同じビルド (npm run e2e:build) と、同じ環境変数
// (本物の秘密は 1 つもない)。外からは届かないように、このマシン (127.0.0.1) だけで待ち受ける。

import { spawn } from "node:child_process";
import { E2E_PORT, e2eDatabaseUrl, e2eServerEnv } from "../../e2e/support/env";

const server = spawn(
  process.execPath,
  [
    "node_modules/next/dist/bin/next",
    "start",
    "-p",
    String(E2E_PORT),
    "-H",
    "127.0.0.1",
  ],
  {
    stdio: "inherit",
    env: { ...process.env, ...e2eServerEnv(e2eDatabaseUrl()) },
  },
);
server.on("exit", (code) => process.exit(code ?? 1));
