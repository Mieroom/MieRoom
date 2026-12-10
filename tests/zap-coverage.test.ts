import { describe, expect, it } from "vitest";
import { entryCoverage } from "@/scripts/zap/coverage";
import { ENTRIES } from "@/scripts/zap/openapi";
import type { RequestRecord } from "@/scripts/zap/recorder";

// 「教えた入り口のうち、攻撃が届いたもの」の数え方 (scripts/zap/coverage.ts)。

const record = (
  method: string,
  url: string,
  rule = "40012",
  status = 400,
): RequestRecord => ({
  rule,
  method,
  url,
  body: "",
  bodyBytes: 0,
  status,
  ms: 1,
});

const entries = [
  { url: "/reservations/apply", method: "post" as const },
  { url: "/play/ranking", method: "get" as const },
  { url: "/api/monitor/[passphrase]", method: "get" as const },
];

describe("入り口ごとの、攻撃の到達", () => {
  it("攻撃の印のある要求が、URL と種類の合う入り口に届いたものを数える", () => {
    const result = entryCoverage(
      [
        record("POST", "/reservations/apply"),
        record("GET", "/play/ranking?mode=normal&difficulty=hard"),
      ],
      entries,
    );
    expect(result.total).toBe(3);
    expect(result.reached).toEqual([
      "POST /reservations/apply",
      "GET /play/ranking",
    ]);
    expect(result.missing).toEqual(["GET /api/monitor/[passphrase]"]);
  });

  it("攻撃の印のない要求(巡回・取り込み)は、届いたことにしない", () => {
    const result = entryCoverage(
      [record("POST", "/reservations/apply", "")],
      entries,
    );
    expect(result.reached).toEqual([]);
    expect(result.missing).toHaveLength(3);
  });

  it("HTTP の種類が違えば、届いたことにしない(POST の入り口への GET)", () => {
    const result = entryCoverage(
      [record("GET", "/reservations/apply")],
      entries,
    );
    expect(result.reached).toEqual([]);
  });

  it("返答の状態は問わない(401 でも、500 でも、返答なしでも、届いた)", () => {
    for (const status of [200, 401, 404, 500, 0]) {
      const result = entryCoverage(
        [record("POST", "/reservations/apply", "40012", status)],
        entries,
      );
      expect(result.reached, String(status)).toEqual([
        "POST /reservations/apply",
      ]);
    }
  });

  it("[name] は、パスの 1 つ分に当たる。2 つ分や空には当たらない", () => {
    const monitor = (url: string) =>
      entryCoverage([record("GET", url)], entries).reached.includes(
        "GET /api/monitor/[passphrase]",
      );
    expect(monitor("/api/monitor/abc123")).toBe(true);
    expect(monitor("/api/monitor/abc123?x=1")).toBe(true);
    expect(monitor("/api/monitor/")).toBe(false);
    expect(monitor("/api/monitor/a/b")).toBe(false);
    expect(monitor("/api/monitor")).toBe(false);
  });

  it("似た URL(前に別のパス、後ろに足した文字)には当たらない", () => {
    const result = entryCoverage(
      [
        record("POST", "/x/reservations/apply"),
        record("POST", "/reservations/apply-all"),
        record("POST", "/reservations/applyX"),
      ],
      entries,
    );
    expect(result.reached).toEqual([]);
  });

  it("末尾の / は同じ入り口。パスの記号(. や + など)は、そのままの文字として扱う", () => {
    expect(
      entryCoverage([record("POST", "/reservations/apply/")], entries).reached,
    ).toEqual(["POST /reservations/apply"]);
    const dotted = [{ url: "/a.b", method: "get" as const }];
    expect(entryCoverage([record("GET", "/axb")], dotted).reached).toEqual([]);
    expect(entryCoverage([record("GET", "/a.b")], dotted).reached).toEqual([
      "GET /a.b",
    ]);
  });

  it("記録が空なら、全部が届いていない。本物の一覧(33 個)でも数えられる", () => {
    const result = entryCoverage([], ENTRIES);
    expect(result.total).toBe(ENTRIES.length);
    expect(result.missing).toHaveLength(ENTRIES.length);
    expect(result.reached).toEqual([]);
    // 一覧の各入り口に、1 件ずつ攻撃が来たら、全部届いたことになる
    const all = entryCoverage(
      ENTRIES.map((entry) =>
        record(
          entry.method.toUpperCase(),
          entry.url.replace(/\[\w+\]/g, "dummy"),
        ),
      ),
      ENTRIES,
    );
    expect(all.missing).toEqual([]);
    expect(all.reached).toHaveLength(ENTRIES.length);
  });
});
