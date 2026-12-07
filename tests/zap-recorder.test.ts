import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createRecorder,
  MAX_BODY,
  requestStats,
  scanStats,
  type RequestRecord,
} from "@/scripts/zap/recorder";

// ZAP とアプリの間の、記録する中継 (テスト方針 段階 E)。本物の HTTP で確かめる。
// アプリから見て直接の要求と同じに届くことと、記録に cookie が残らないことが大事。

const listen = (server: Server) =>
  new Promise<number>((resolve) => {
    server.listen(0, "127.0.0.1", () =>
      resolve((server.address() as AddressInfo).port),
    );
  });

const records: RequestRecord[] = [];
let seen: { method?: string; url?: string; host?: string; body: string };
let app: Server;
let recorder: Server;
let base: string;

beforeAll(async () => {
  app = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      // まとめてから文字にする (分けて変換すると、日本語が切れ目で壊れる)
      const body = Buffer.concat(chunks).toString("utf8");
      seen = { method: req.method, url: req.url, host: req.headers.host, body };
      if (req.url === "/boom") {
        res.writeHead(500).end("x");
      } else if (req.url === "/gzip") {
        res.writeHead(200, { "content-encoding": "gzip" });
        res.end(gzipSync("圧縮した本文"));
      } else {
        res.writeHead(201, [
          "set-cookie",
          "a=1",
          "set-cookie",
          "b=2",
          "x-app",
          "yes",
        ]);
        res.write("hello ");
        res.end("world");
      }
    });
  });
  recorder = createRecorder(await listen(app), (r) => records.push(r));
  base = `http://127.0.0.1:${await listen(recorder)}`;
});
afterAll(() => {
  recorder.close();
  app.close();
});
beforeEach(() => {
  records.length = 0;
});

describe("記録する中継", () => {
  it("要求と返答をそのまま渡し、記録する。cookie は記録に残らない", async () => {
    const response = await fetch(`${base}/a%20b?q=%27+or+1`, {
      method: "POST",
      headers: { cookie: "session=SECRET-COOKIE", "x-zap-scan-id": "40018" },
      body: "name=<script>",
    });
    expect(response.status).toBe(201);
    expect(await response.text()).toBe("hello world");
    expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
    expect(response.headers.get("x-app")).toBe("yes");
    expect(seen).toEqual({
      method: "POST",
      url: "/a%20b?q=%27+or+1",
      host: base.slice("http://".length),
      body: "name=<script>",
    });
    expect(records).toEqual([
      {
        rule: "40018",
        method: "POST",
        url: "/a%20b?q=%27+or+1",
        body: "name=<script>",
        bodyBytes: 13,
        status: 201,
        ms: expect.any(Number),
      },
    ]);
    expect(JSON.stringify(records)).not.toContain("SECRET-COOKIE");
  });

  it("圧縮した返答も、壊さずに渡す", async () => {
    const response = await fetch(`${base}/gzip`);
    expect(await response.text()).toBe("圧縮した本文");
  });

  it("長い本文は先頭だけ残し、全部の長さを数える。アプリには全部届く", async () => {
    const body = "a".repeat(MAX_BODY * 100);
    await (await fetch(`${base}/x`, { method: "POST", body })).text();
    expect(seen.body.length).toBe(body.length);
    expect(records[0].body.length).toBe(MAX_BODY);
    expect(records[0].bodyBytes).toBe(body.length);
  });

  it("日本語の長い本文も、残すのは先頭の分だけ (バイトで数える)", async () => {
    const body = "あ".repeat(100_000);
    await (await fetch(`${base}/x`, { method: "POST", body })).text();
    expect(seen.body).toBe(body);
    // 切れ目の 1 文字は、読めない文字になることがある
    const kept = records[0].body.replaceAll("�", "");
    expect(Buffer.byteLength(kept)).toBeLessThanOrEqual(MAX_BODY);
    expect(records[0].bodyBytes).toBe(Buffer.byteLength(body));
  });

  it("500 の返答は、そのまま渡して記録する", async () => {
    expect((await fetch(`${base}/boom`)).status).toBe(500);
    expect(records[0]).toMatchObject({ status: 500, rule: "" });
  });

  it("アプリにつながらないときは 502 を返し、状態 0 で記録する", async () => {
    const closed = createServer();
    const port = await listen(closed);
    await new Promise((resolve) => closed.close(resolve));
    const lost: RequestRecord[] = [];
    const proxy = createRecorder(port, (r) => lost.push(r));
    const response = await fetch(`http://127.0.0.1:${await listen(proxy)}/y`);
    expect(response.status).toBe(502);
    expect(lost.map((r) => r.status)).toEqual([0]);
    proxy.close();
  });
});

describe("記録の件数", () => {
  const record = (status: number, url: string, rule = ""): RequestRecord => ({
    rule,
    method: "GET",
    url,
    body: "",
    bodyBytes: 0,
    status,
    ms: 1,
  });

  it("攻撃の件数、規則の種類、返答なし、500 台(パスの多い順。問い合わせは出さない)", () => {
    expect(
      requestStats([
        record(200, "/a"),
        record(0, "/a", "6"),
        record(499, "/a", "6"),
        record(500, "/b?x=SECRET", "40018"),
        record(500, "/b?x=2", "40018"),
        record(503, "/c", "40012"),
      ]),
    ).toEqual({
      total: 6,
      attacks: 5,
      rules: 3,
      failed: 1,
      serverErrors: 3,
      errorPaths: ["500 GET /b (2 件)", "503 GET /c (1 件)"],
    });
  });

  it("ZAP の統計から、攻撃の数と、飛ばした規則を取り出す", () => {
    expect(
      scanStats({
        statistics: {
          "stats.ascan.urls": 70153,
          "stats.ascan.40043.skipped": 1,
          "stats.ascan.40026.skipped": 1,
          "stats.ascan.40026.urls": 25190,
        },
      }),
    ).toEqual({ sent: 70153, skipped: ["40026", "40043"] });
    expect(() => scanStats({ statistics: {} })).toThrow();
    expect(() => scanStats({})).toThrow();
  });
});

describe("active scan の中継の使い方", () => {
  const workflow = readFileSync(
    ".github/workflows/zap-active.yml",
    "utf8",
  ).replaceAll("\r\n", "\n");

  it("アプリは別の番号で起動し、中継を前に置く。ログは追記にする", () => {
    expect(workflow).toContain(
      'scripts/zap/serve.ts 3201 >> "$RUNNER_TEMP/server.log" 2>&1 &',
    );
    expect(workflow).toContain(
      'scripts/zap/record.ts 3201 "$RUNNER_TEMP/requests.jsonl" &',
    );
  });
});
