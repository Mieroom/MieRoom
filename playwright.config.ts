import { defineConfig } from "@playwright/test";
import {
  E2E_BASE_URL,
  E2E_PORT,
  e2eDatabaseUrl,
  e2eServerEnv,
} from "./e2e/support/env";

// 画面を通すテスト (段階 D。テスト方針 4 章 D)。実行の前に、テスト用のビルドを作る: `npm run e2e:build`
// (E2E_BUILD=1 のビルドは、DB の部品を、普通の PostgreSQL 用 (安全装置つき) に入れ替える)。
// 実行: `npm run e2e`。手元で Edge を使うときは、環境変数 PW_CHANNEL=msedge (ブラウザの取得が要らない)。
//
// - 1 本ずつ順番に動かす (DB が 1 つなので)。
// - 接続先は、e2eDatabaseUrl() が、つなぐ前に確かめる (本番や外の DB なら、何もせず止まる)。
// - サーバーに渡す環境変数に、本物の秘密は入れない。

export default defineConfig({
  testDir: "e2e/tests",
  testMatch: "**/*.e2e.ts",
  fullyParallel: false,
  workers: 1,
  // やり直しはしない: 不安定なテストを、通ったことにしない (方針: 不安定は test.fail + Issue)。
  retries: 0,
  // CI: test.only の消し忘れを、失敗にする。失敗の記録 (トレース) を、ジョブの成果物に残す。
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never" }]]
    : [["list"]],
  globalSetup: "./e2e/support/global-setup.ts",
  use: {
    baseURL: E2E_BASE_URL,
    channel: process.env.PW_CHANNEL || undefined,
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: {
    command: `npx next start -p ${E2E_PORT}`,
    url: `${E2E_BASE_URL}/robots.txt`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...(process.env as Record<string, string>),
      ...e2eServerEnv(e2eDatabaseUrl()),
    },
  },
});
