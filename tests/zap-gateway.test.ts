import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { E2E_GATEWAY_ID, E2E_GATEWAY_KEY } from "@/e2e/support/env";
import { ZAP_MONITOR_PASSPHRASE } from "@/scripts/zap/dummy";

// ZAP の検査の準備 (scripts/zap): 機器向けのダミーの鍵を環境変数に出す。ログインの印の役割を選ぶ。

function run(script: string, args: string[]) {
  return spawnSync(
    process.execPath,
    ["node_modules/tsx/dist/cli.mjs", script, ...args],
    { cwd: process.cwd(), encoding: "utf8", timeout: 60_000 },
  );
}

describe("scripts/zap/gateway.ts", () => {
  it("ダミーの鍵と ID を、環境変数のファイルに足す。画面には鍵を出さない印(add-mask)を出す", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "zap-gw-"));
    const file = path.join(dir, "env");
    writeFileSync(file, "EXISTING=1\n", "utf8");
    const result = run("scripts/zap/gateway.ts", [file]);
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(file, "utf8")).toBe(
      `EXISTING=1\nZAP_GATEWAY_KEY=${E2E_GATEWAY_KEY}\nZAP_GATEWAY_ID=${E2E_GATEWAY_ID}\nZAP_MONITOR_PASSPHRASE=${ZAP_MONITOR_PASSPHRASE}\n`,
    );
    expect(result.stdout).toContain(`::add-mask::${E2E_GATEWAY_KEY}`);
  });

  it("ファイルの指定がなければ、失敗する(何も出さない)", () => {
    const result = run("scripts/zap/gateway.ts", []);
    expect(result.status).not.toBe(0);
    expect(result.stdout).not.toContain(E2E_GATEWAY_KEY);
  });

  it("モニターの合言葉は、ダミーだと分かる値で、本物と同じ長さ(32 文字以上)", () => {
    expect(ZAP_MONITOR_PASSPHRASE.length).toBeGreaterThanOrEqual(32);
    expect(ZAP_MONITOR_PASSPHRASE).toMatch(/^[a-z]+$/);
    expect(ZAP_MONITOR_PASSPHRASE).toContain("zapdummy");
  });

  it("鍵は、本物の長さの要件(32 文字以上)を満たす。アプリが受け付ける形", () => {
    expect(E2E_GATEWAY_KEY.length).toBeGreaterThanOrEqual(32);
  });
});

describe("scripts/zap/prepare.ts", () => {
  it("役割は student・teacher・admin だけ。ほかは、DB に触る前に断る", () => {
    for (const role of ["superuser", "student2", "", "ADMIN"]) {
      const result = run("scripts/zap/prepare.ts", [
        path.join(tmpdir(), "zap-cookie-x"),
        role,
      ]);
      expect(result.status, role).not.toBe(0);
      expect(`${result.stdout}${result.stderr}`, role).toContain("役割は");
    }
  });

  it("出力のファイルの指定がなければ、使い方を出して断る", () => {
    const result = run("scripts/zap/prepare.ts", []);
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain("使い方");
  });
});
