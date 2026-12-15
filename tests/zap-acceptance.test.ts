import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { E2E_GATEWAY_ID, E2E_GATEWAY_KEY } from "@/e2e/support/env";
import { addDays, schoolToday, weekdayOf } from "@/lib/domain/school-date";
import { entryAcceptance, type AcceptRef } from "@/scripts/zap/coverage";
import { ZAP_ID } from "@/scripts/zap/dummy";
import { asciiJson, buildOpenApi, ENTRIES } from "@/scripts/zap/openapi";
import { renderPlan } from "@/scripts/zap/plan";

// ZAP の検査で、教えた例の要求が「受け付けられる」ことを守る (2026-12-15)。それまでは、33 の入り口の
// うち 27 が、鍵・日付・日本語・ID の違いで断られていて、保存などの処理が攻撃されていなかった。
// 実際に受け付けられるかは、ZAP の実行が数える (export.ts。断られる入り口があれば、実行が失敗する)。

const load = (path: string) =>
  readFileSync(path, "utf8").replaceAll("\r\n", "\n");

const jsonEntries = ENTRIES.filter((entry) => entry.body === "json");

describe("例の本文", () => {
  const spec = buildOpenApi();
  const bodyOf = (url: string) =>
    (
      spec.paths[url].post as {
        requestBody: { content: { "application/json": { example: string } } };
      }
    ).requestBody.content["application/json"].example;

  it("英数字だけで渡して、読むと元の値になる(ZAP は日本語を「??」にして送る)", () => {
    for (const entry of jsonEntries) {
      const text = bodyOf(entry.url);
      expect(text, entry.url).toMatch(/^[\x20-\x7e]+$/);
      expect(JSON.parse(text), entry.url).toEqual(entry.example);
    }
    expect(asciiJson({ purpose: "自習" })).toBe('{"purpose":"\\u81ea\\u7fd2"}');
  });

  it("予約と使用止めの日付は、今日より 2 週間以上先の平日", () => {
    const reservation = JSON.parse(bodyOf("/reservations/apply")) as {
      entries: { date: string }[];
    };
    const block = JSON.parse(bodyOf("/teacher/blocks/create")) as {
      startDate: string;
    };
    const earliest = addDays(schoolToday(new Date()), 14);
    for (const date of [
      ...reservation.entries.map((e) => e.date),
      block.startDate,
    ]) {
      expect(date >= earliest, date).toBe(true);
      expect([0, 6]).not.toContain(weekdayOf(date));
    }
  });

  it("機器向けの本文の gatewayId は、ヘッダーに付ける ID と同じ", () => {
    for (const url of [
      "/api/gateway/location-events",
      "/api/gateway/device-sync",
    ]) {
      expect(JSON.parse(bodyOf(url)), url).toMatchObject({
        gatewayId: E2E_GATEWAY_ID,
      });
    }
  });

  it("例が送る ID は、準備が DB に入れるもの", () => {
    const fixtures = load("scripts/zap/fixtures.ts");
    const sent = JSON.stringify(ENTRIES);
    for (const [name, value] of Object.entries(ZAP_ID)) {
      if (!sent.includes(value)) continue;
      expect(fixtures, name).toContain(`ZAP_ID.${name}`);
    }
    // 準備は、cookie を書く前に、検査用のデータを入れる
    expect(load("scripts/zap/prepare.ts")).toContain("seedZapData(db, role)");
  });

  it("受け付けを確かめない入り口には、理由がある", () => {
    const skipped = ENTRIES.filter((entry) => entry.noAccept !== undefined);
    expect(skipped.map((entry) => entry.url)).toEqual([
      "/admin/delete/run",
      "/admin/export/download",
      "/admin/import/check",
      "/admin/import/apply",
      "/admin/import/unlock",
    ]);
    for (const entry of skipped) {
      expect(entry.noAccept!.length, entry.url).toBeGreaterThan(10);
    }
  });
});

describe("受け付けられた入り口の数え方", () => {
  const entries: AcceptRef[] = [
    { url: "/api/monitor/[passphrase]", method: "get", who: "public" },
    { url: "/api/gateway/x", method: "post", who: "gateway" },
    { url: "/s", method: "post", who: "student", excludes: ["teacher"] },
    { url: "/t", method: "post", who: "teacher" },
    { url: "/a", method: "post", who: "admin" },
    { url: "/n", method: "post", who: "admin", noAccept: "理由" },
  ];
  const record = (method: string, url: string, status: number) => ({
    rule: "",
    method,
    url,
    body: "",
    bodyBytes: 0,
    status,
    ms: 1,
  });

  it("立場ごとに、使えるはずの入り口だけを数える", () => {
    const expected = (role: "anonymous" | "student" | "teacher" | "admin") =>
      entryAcceptance([], entries, role).refused;
    const open = ["GET /api/monitor/[passphrase]", "POST /api/gateway/x"];
    expect(expected("anonymous")).toEqual(open);
    expect(expected("student")).toEqual([...open, "POST /s"]);
    expect(expected("teacher")).toEqual([...open, "POST /t"]);
    expect(expected("admin")).toEqual([
      ...open,
      "POST /s",
      "POST /t",
      "POST /a",
    ]);
  });

  it("2xx が 1 回でもあれば受け付け。断り(401・404)や、別の方式の 200 は数えない", () => {
    const result = entryAcceptance(
      [
        record("POST", "/s", 400),
        record("POST", "/s?x=1", 200),
        record("POST", "/t", 401),
        record("GET", "/t", 200),
        record("POST", "/a", 404),
        record("GET", "/api/monitor/abc", 204),
        record("POST", "/api/gateway/x", 302),
      ],
      entries,
      "admin",
    );
    expect(result).toEqual({
      total: 5,
      accepted: ["GET /api/monitor/[passphrase]", "POST /s"],
      refused: ["POST /api/gateway/x", "POST /t", "POST /a"],
    });
  });

  it("断られる入り口があれば、結果の道具は失敗にする", () => {
    const source = load("scripts/zap/export.ts");
    expect(source).toContain("entryAcceptance(records, ENTRIES, mode");
    expect(source).toContain(
      "if (problem || acceptance.refused.length > 0) {\n  process.exit(1);",
    );
  });
});

describe("実行の設定に、鍵と ID を書き込む", () => {
  const template = load(".zap/active-plan.yaml");
  const env = {
    ZAP_GATEWAY_KEY: E2E_GATEWAY_KEY,
    ZAP_GATEWAY_ID: E2E_GATEWAY_ID,
  };

  it("印が値になる。ZAP が読む合言葉の印は、そのまま", () => {
    const plan = renderPlan(template, env);
    expect(plan).toContain(`replacementString: "Bearer ${E2E_GATEWAY_KEY}"`);
    expect(plan).toContain(`replacementString: "${E2E_GATEWAY_ID}"`);
    expect(plan).not.toContain("${ZAP_GATEWAY");
    expect(plan).toContain("${ZAP_MONITOR_PASSPHRASE}");
  });

  it("値がない・YAML を壊す文字があるときは、作らない", () => {
    expect(() => renderPlan(template, {})).toThrow("ZAP_GATEWAY_KEY");
    expect(() => renderPlan(template, { ...env, ZAP_GATEWAY_ID: "" })).toThrow(
      "ZAP_GATEWAY_ID",
    );
    expect(() =>
      renderPlan(template, { ...env, ZAP_GATEWAY_ID: 'a"\nb: c' }),
    ).toThrow("ZAP_GATEWAY_ID");
  });

  it("ワークフローは、写すのではなく、この道具で作る", () => {
    const workflow = load(".github/workflows/zap-active.yml");
    expect(workflow).toContain(
      'npx tsx scripts/zap/plan.ts "$RUNNER_TEMP/zap/plan.yaml"',
    );
    expect(workflow).not.toContain("cp .zap/active-plan.yaml");
  });
});
