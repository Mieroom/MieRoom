import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  loginProblem,
  messageStats,
  redact,
  redactedJson,
  redactedText,
  secretsOf,
} from "@/scripts/zap/redact";

// ZAP の active scan (テスト方針 段階 E)。記録は公開のリポジトリに保存されるので、ログインの印が
// 残らないことと、攻撃の宛先が CI の中だけであることを確かめる。

const TOKEN = "TokenAbcdefghij0123456789";
const SIGNATURE = "SigAbc+def/ghi0123456789xyz=";
const COOKIE = `better-auth.session_token=${encodeURIComponent(`${TOKEN}.${SIGNATURE}`)}`;
const secrets = secretsOf(COOKIE);
const ORIGIN = "http://localhost:3200";

describe("ログインの印を伏せる", () => {
  it("そのままの形、元の形、分けた形を、すべて対象にする", () => {
    expect(secrets).toEqual(
      expect.arrayContaining([
        COOKIE.split("=")[1],
        `${TOKEN}.${SIGNATURE}`,
        TOKEN,
        SIGNATURE,
      ]),
    );
  });

  it("取り出せない形の cookie は、例外(伏せずに進まない)", () => {
    expect(() => secretsOf("a=short")).toThrow();
    expect(() => secretsOf("")).toThrow();
  });

  it("ヘッダー、cookie の一覧、本文、URL のどこにあっても、残らない", () => {
    const har = {
      request: {
        url: `${ORIGIN}/x?t=${TOKEN}`,
        headers: [
          { name: "Cookie", value: COOKIE },
          { name: "Host", value: "localhost:3200" },
        ],
        cookies: [{ name: "other", value: "別の値" }],
      },
      response: {
        headers: [{ name: "set-cookie", value: "new=abc; Path=/" }],
        content: { text: `<p>${TOKEN}.${SIGNATURE}</p>` },
      },
    };
    const text = redactedJson(har, secrets);
    for (const gone of [TOKEN, SIGNATURE, "別の値", "new=abc"]) {
      expect(text).not.toContain(gone);
    }
    // 秘密でないものは残す
    expect(text).toContain("localhost:3200");
  });

  it("報告の中の、ヘッダーの文字列は、行ごと伏せる", () => {
    const result = redact(
      {
        "request-header": `GET / HTTP/1.1\r\nCookie: ${COOKIE}\r\nHost: a\r\n`,
        "response-header":
          "HTTP/1.1 200 OK\r\nSet-Cookie: n=v1\r\nauthorization: Bearer zzz\r\n",
      },
      secrets,
    );
    expect(result).toEqual({
      "request-header": "GET / HTTP/1.1\r\nCookie: [伏せた]\r\nHost: a\r\n",
      "response-header":
        "HTTP/1.1 200 OK\r\nSet-Cookie: [伏せた]\r\nauthorization: [伏せた]\r\n",
    });
  });

  it("base64 の本文の中にあれば、本文ごと伏せる。なければ、そのまま", () => {
    const encode = (value: string) => Buffer.from(value).toString("base64");
    expect(
      redact({ encoding: "base64", text: encode(`x${TOKEN}x`) }, secrets),
    ).toEqual({ text: "[伏せた]" });
    const safe = { encoding: "base64", text: encode("画像") };
    expect(redact(safe, secrets)).toEqual(safe);
  });

  it("伏せきれないとき(項目の名前に入っている)は、例外", () => {
    expect(() => redactedJson({ [TOKEN]: 1 }, secrets)).toThrow();
  });
});

describe("アプリのログを伏せる", () => {
  it("印と、cookie の行が残らない。ほかの行はそのまま", () => {
    const text = redactedText(
      `error at /x?t=${TOKEN}\ncookie: a=b\n普通の行`,
      secrets,
    );
    expect(text).toBe("error at /x?t=[伏せた]\ncookie: [伏せた]\n普通の行");
  });
});

describe("通信の記録の件数", () => {
  const entry = (path: string, status: number, headers: string[] = []) => ({
    request: {
      url: path.startsWith("http") ? path : `${ORIGIN}${path}`,
      headers: headers.map((name) => ({ name })),
    },
    response: { status },
  });
  const har = (entries: unknown[]) => ({ log: { entries } });

  it("対象への通信だけを数える。攻撃の印、パスの種類、管理者の画面の 200", () => {
    const stats = messageStats(
      har([
        entry("/admin/masters/rooms", 200),
        entry("/admin/masters/rooms?a=1", 200, ["X-ZAP-Scan-ID"]),
        entry("/admin/export", 307),
        entry("/login", 200, ["x-zap-scan-id"]),
        entry("http://example.com/admin/x", 200, ["X-ZAP-Scan-ID"]),
      ]),
      ORIGIN,
    );
    expect(stats).toEqual({ total: 4, attacks: 2, paths: 3, adminOk: 2 });
  });

  it("対象への通信がなければ、例外", () => {
    expect(() => messageStats(har([]), ORIGIN)).toThrow();
    expect(() =>
      messageStats(har([entry("http://example.com/", 200)]), ORIGIN),
    ).toThrow();
  });

  it("管理者の検査は画面が開けていること、ログインなしは開けないことを確かめる", () => {
    const stats = { total: 1, attacks: 0, paths: 1, adminOk: 0 };
    expect(loginProblem("admin", stats)).toContain("ログインできていない");
    expect(loginProblem("anonymous", stats)).toBeNull();
    expect(loginProblem("admin", { ...stats, adminOk: 1 })).toBeNull();
    expect(loginProblem("anonymous", { ...stats, adminOk: 1 })).toContain(
      "重大",
    );
  });
});

describe("active scan の設定の安全", () => {
  const load = (path: string) =>
    readFileSync(path, "utf8").replaceAll("\r\n", "\n");
  const plan = load(".zap/active-plan.yaml");
  const workflow = load(".github/workflows/zap-active.yml");
  const ci = load(".github/workflows/ci.yml");

  it("宛先は、CI の中のアプリだけ", () => {
    const urls = plan.match(/https?:\/\/[^"\s]+/g) ?? [];
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(url.startsWith(ORIGIN)).toBe(true);
    expect(workflow).toContain(`TARGET: ${ORIGIN}\n`);
    expect(workflow.match(/https?:\/\/\S+/g)).toEqual([ORIGIN]);
  });

  it("手動の実行だけで動く。宛先などの入力はない", () => {
    const triggers = workflow.slice(
      workflow.indexOf("\non:\n"),
      workflow.indexOf("\npermissions:"),
    );
    expect(triggers.trim()).toBe("on:\n  workflow_dispatch:");
  });

  it("ログアウトと、外へ問い合わせる戻り先は、対象から外す", () => {
    for (const path of ["sign-out", "revoke", "callback"]) {
      expect(plan).toContain(`- "${ORIGIN}/api/auth/${path}.*"`);
    }
  });

  it("保存するのは伏せた後のフォルダだけで、3 日で消える", () => {
    const upload = workflow.slice(workflow.indexOf("actions/upload-artifact"));
    expect(upload).toContain("path: ${{ runner.temp }}/zap-out/\n");
    expect(upload).toContain("retention-days: 3\n");
    expect(workflow.match(/actions\/upload-artifact/g)).toHaveLength(1);
  });

  it("ZAP の版は、ci.yml の baseline と同じ digest", () => {
    const image = (text: string) => text.match(/ZAP_IMAGE: (\S+)/)?.[1];
    expect(image(workflow)).toMatch(/@sha256:[0-9a-f]{64}$/);
    expect(image(workflow)).toBe(image(ci));
  });
});
