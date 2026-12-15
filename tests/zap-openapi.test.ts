import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ZAP_MONITOR_PASSPHRASE } from "@/scripts/zap/dummy";
import { buildOpenApi, ENTRIES, EXCLUDED } from "@/scripts/zap/openapi";

// ZAP の active scan に教える入り口の定義 (scripts/zap/openapi.ts)。
// 入り口 (app の下の route.ts) が増えたら、定義に足さないと失敗する。

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) return routeFiles(full);
    return item.name === "route.ts" ? [full] : [];
  });
}

const root = path.join(process.cwd(), "app");
const routeUrls = routeFiles(root).map(
  (file) =>
    `/${path
      .relative(root, path.dirname(file))
      .split(path.sep)
      .filter((part) => !/^\(.*\)$/.test(part))
      .join("/")}`,
);

describe("ZAP に教える入り口の一覧", () => {
  it("app の下の route.ts が、全部、一覧か、理由つきの除外に入っている(逆も)", () => {
    const known = new Set([
      ...ENTRIES.map((e) => e.url),
      ...Object.keys(EXCLUDED),
    ]);
    expect(routeUrls.filter((url) => !known.has(url))).toEqual([]);
    expect([...known].filter((url) => !routeUrls.includes(url))).toEqual([]);
  });

  it("route.ts の中の、受ける HTTP の種類と、一覧の種類が合っている", () => {
    for (const entry of ENTRIES) {
      const dir = entry.url.split("/").filter(Boolean).join(path.sep);
      const candidates = routeFiles(root).filter(
        (file) =>
          path
            .relative(root, path.dirname(file))
            .split(path.sep)
            .filter((part) => !/^\(.*\)$/.test(part))
            .join(path.sep) === dir,
      );
      expect(candidates, entry.url).toHaveLength(1);
      const source = readFileSync(candidates[0], "utf8");
      expect(source, entry.url).toMatch(
        new RegExp(`export (async )?function ${entry.method.toUpperCase()}\\(`),
      );
    }
  });

  it("同じ URL と種類が、2 回入っていない。除外に理由がある", () => {
    const keys = ENTRIES.map((e) => `${e.method} ${e.url}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const [url, reason] of Object.entries(EXCLUDED)) {
      expect(reason.length, url).toBeGreaterThan(10);
    }
  });

  it("本文のある入り口には、例がある(形を教えられる)", () => {
    for (const entry of ENTRIES) {
      if (entry.body === "json" || entry.body === "form") {
        expect(
          Object.keys(entry.example ?? {}).length,
          entry.url,
        ).toBeGreaterThan(0);
      }
    }
  });
});

describe("OpenAPI の定義", () => {
  const spec = buildOpenApi();

  it("3.0.3 で、宛先は CI の中の localhost だけ", () => {
    expect(spec.openapi).toBe("3.0.3");
    expect(spec.servers).toEqual([{ url: "http://localhost:3200" }]);
  });

  it("全部の入り口が、パスと種類つきで入る。[x] は {x} になる", () => {
    for (const entry of ENTRIES) {
      const key = entry.url.replace(/\[(\w+)\]/g, "{$1}");
      expect(spec.paths[key], entry.url).toHaveProperty(entry.method);
    }
    expect(Object.keys(spec.paths)).toContain("/api/monitor/{passphrase}");
  });

  it("JSON の入り口は、項目と型を教える(文字・数・真偽・配列)", () => {
    const body = (
      spec.paths["/reservations/apply"].post as {
        requestBody: {
          content: {
            "application/json": {
              schema: { properties: Record<string, { type: string }> };
            };
          };
        };
      }
    ).requestBody.content["application/json"].schema.properties;
    expect(body.roomId.type).toBe("string");
    // 予約は、まとめて(entries。件ごとに日付・枠・用途・備考)送る形を教える
    expect(body.entries.type).toBe("array");
    const item = (
      body.entries as unknown as {
        items: { properties: Record<string, { type: string }> };
      }
    ).items.properties;
    expect(item.date.type).toBe("string");
    expect(item.slots.type).toBe("array");
    const block = (
      spec.paths["/teacher/blocks/create"].post as {
        requestBody: {
          content: {
            "application/json": {
              schema: { properties: Record<string, { type: string }> };
            };
          };
        };
      }
    ).requestBody.content["application/json"].schema.properties;
    expect(block.startPeriod.type).toBe("integer");
    const active = (
      spec.paths["/admin/masters/active"].post as {
        requestBody: {
          content: {
            "application/json": {
              schema: { properties: Record<string, { type: string }> };
            };
          };
        };
      }
    ).requestBody.content["application/json"].schema.properties;
    expect(active.active.type).toBe("boolean");
  });

  it("取り込みはファイル(multipart)、例外解除はフォーム、書き出しは本文なし", () => {
    const op = (url: string, method = "post") =>
      (
        spec.paths[url] as Record<
          string,
          { requestBody?: { content: Record<string, unknown> } }
        >
      )[method];
    expect(Object.keys(op("/admin/import/check").requestBody!.content)).toEqual(
      ["multipart/form-data"],
    );
    expect(
      Object.keys(op("/admin/import/unlock").requestBody!.content),
    ).toEqual(["application/x-www-form-urlencoded"]);
    expect(op("/admin/export/download").requestBody).toBeUndefined();
  });

  it("モニターの入り口の例は、準備が登録する、検査用の合言葉(合ったときの返答にも攻撃を届かせる)", () => {
    const monitor = spec.paths["/api/monitor/{passphrase}"].get as {
      parameters: { name: string; schema: { example: string } }[];
    };
    expect(monitor.parameters).toEqual([
      expect.objectContaining({
        name: "passphrase",
        schema: expect.objectContaining({ example: ZAP_MONITOR_PASSPHRASE }),
      }),
    ]);
  });

  it("秘密らしい値(鍵・cookie・トークン・接続文字列)を含まない", () => {
    const text = JSON.stringify(spec);
    expect(text).not.toMatch(/postgres(ql)?:\/\//i);
    expect(text).not.toMatch(/session_token|bearer\s|secret|api[_-]?key/i);
  });
});
