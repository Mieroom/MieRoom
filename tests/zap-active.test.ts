import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { E2E_GATEWAY_KEY } from "@/e2e/support/env";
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

  it("学生・先生は、記録の状態では分けられないので、ここでは問題にしない(ワークフローが別に確かめる)", () => {
    const stats = { total: 1, attacks: 0, paths: 1, adminOk: 0 };
    for (const mode of ["student", "teacher"] as const) {
      expect(loginProblem(mode, stats), mode).toBeNull();
      // 権限のない画面も 200 で「権限がありません」を返すので、adminOk があっても問題にしない
      expect(loginProblem(mode, { ...stats, adminOk: 5 }), mode).toBeNull();
    }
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

  it("4 つの立場(ログインなし・学生・先生・管理者)を、別々のジョブで動かす", () => {
    expect(workflow).toContain("mode: [anonymous, student, teacher, admin]");
    expect(workflow).toContain("fail-fast: false");
    // 保存の名前は立場ごと。上書きし合わない
    expect(workflow).toContain("name: zap-active-records-${{ matrix.mode }}");
    expect(workflow).toContain("timeout-minutes: 110");
  });

  it("ログインの印は、ログインなしの回では ZAP に渡さない。立場ごとの印を、準備で作る", () => {
    const scan = workflow.slice(
      workflow.indexOf("- name: active scan"),
      workflow.indexOf("- name: 結果と記録"),
    );
    expect(scan).toContain('if [ "${{ matrix.mode }}" != anonymous ]; then');
    expect(scan.indexOf("export ZAP_AUTH_HEADER_VALUE")).toBeGreaterThan(
      scan.indexOf("!= anonymous ]; then"),
    );
    expect(workflow).toContain(
      'scripts/zap/prepare.ts "$RUNNER_TEMP/cookie" "$role"',
    );
    // 学生・先生は、管理者の画面が開けないことを、検査の前に確かめる
    expect(workflow).toContain("この画面を見る権限がありません");
  });

  it("機器向けの鍵は、/api/gateway の URL にだけ付ける。値は書かず、環境変数で渡す", () => {
    const rules = plan.slice(
      plan.indexOf("rules:"),
      plan.indexOf("- type: openapi"),
    );
    for (const header of ["Authorization", "X-Gateway-Id"]) {
      const at = rules.indexOf(`matchString: "${header}"`);
      expect(at, header).toBeGreaterThan(0);
      // その規則の url は、/api/gateway だけ
      const rule = rules.slice(
        rules.lastIndexOf("- description", at),
        at + 120,
      );
      expect(rule, header).toContain(`url: "${ORIGIN}/api/gateway/.*"`);
    }
    expect(plan).toContain('replacementString: "Bearer ${ZAP_GATEWAY_KEY}"');
    expect(plan).toContain('replacementString: "${ZAP_GATEWAY_ID}"');
    // 鍵の値そのもの(e2e/support/env.ts)は、設定にもワークフローにも書かない
    expect(plan).not.toContain(E2E_GATEWAY_KEY);
    expect(workflow).not.toContain(E2E_GATEWAY_KEY);
    // 鍵を付ける規則は、url で絞ったものだけ(url のない規則に Authorization はない)
    expect(rules.match(/matchString: "Authorization"/g)).toHaveLength(1);
  });

  it("鍵は、保存する記録から伏せる(ログイン印と同じ仕組み)", () => {
    const withKey = [...secrets, E2E_GATEWAY_KEY];
    const har = {
      entries: [
        {
          request: {
            headers: [
              { name: "Authorization", value: `Bearer ${E2E_GATEWAY_KEY}` },
            ],
            postData: { text: `{"key":"${E2E_GATEWAY_KEY}"}` },
          },
        },
      ],
    };
    const text = redactedJson(har, withKey);
    expect(text).not.toContain(E2E_GATEWAY_KEY);
    expect(
      redactedText(
        `key=${E2E_GATEWAY_KEY}
ok`,
        withKey,
      ),
    ).not.toContain(E2E_GATEWAY_KEY);
  });

  it("時間の上限: DOM 型 XSS は 20 分まで。全体は、それに足りる長さで、ジョブの上限に収まる", () => {
    const minutes = (key: string) =>
      Number(new RegExp(`${key}: (\\d+)`).exec(plan)?.[1]);
    const rule = minutes("maxRuleDurationInMins");
    const total = minutes("maxScanDurationInMins");
    const job = Number(/timeout-minutes: (\d+)/.exec(workflow)?.[1]);
    // 2 回目の管理者の回は、DOM 型 XSS が 10 分ちょうどで打ち切られた (統計の 620 秒)
    expect(rule).toBeGreaterThanOrEqual(20);
    // ほかの規則の合計 (約 8 分) と余裕が入る
    expect(total).toBeGreaterThanOrEqual(rule + 15);
    // 巡回・受け身の検査・準備の分 (約 40 分) を足しても、ジョブの上限に収まる
    expect(total + 40).toBeLessThanOrEqual(job);
  });

  it("ZAP の版は、ci.yml の baseline と同じ digest", () => {
    const image = (text: string) => text.match(/ZAP_IMAGE: (\S+)/)?.[1];
    expect(image(workflow)).toMatch(/@sha256:[0-9a-f]{64}$/);
    expect(image(workflow)).toBe(image(ci));
  });
});
