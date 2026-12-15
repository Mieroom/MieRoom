// ZAP とアプリの間に置く中継。ZAP の記録には攻撃の要求の大半が残らないので、届いた要求を全部、1 行ずつ
// (JSON) 残す。残すのは、方式、URL、本文の先頭、攻撃の規則の番号、返答の状態、時間だけ。
// ヘッダー (cookie を含む) と、返答の本文は残さない。このマシン (127.0.0.1) の中だけで使う。

import { createServer, request, type Server } from "node:http";

export const MAX_BODY = 2000;

export type RequestRecord = {
  rule: string;
  method: string;
  url: string;
  body: string;
  bodyBytes: number;
  /** アプリの返答の状態。0 は、中継できなかった (返答がない)。 */
  status: number;
  ms: number;
};

export function createRecorder(
  upstreamPort: number,
  write: (record: RequestRecord) => void,
): Server {
  return createServer((incoming, outgoing) => {
    const started = Date.now();
    const chunks: Buffer[] = [];
    let kept = 0;
    let bytes = 0;
    let done = false;
    const record = (status: number) => {
      if (done) return;
      done = true;
      const rule = incoming.headers["x-zap-scan-id"];
      write({
        rule: typeof rule === "string" ? rule : "",
        method: incoming.method ?? "",
        url: incoming.url ?? "",
        body: Buffer.concat(chunks).toString("utf8"),
        bodyBytes: bytes,
        status,
        ms: Date.now() - started,
      });
    };
    const fail = () => {
      record(0);
      if (!outgoing.headersSent) outgoing.writeHead(502);
      outgoing.end();
    };

    incoming.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (kept < MAX_BODY) {
        chunks.push(chunk.subarray(0, MAX_BODY - kept));
        kept += chunk.length;
      }
    });

    let upstream;
    try {
      // Host などのヘッダーは、そのまま渡す (アプリから見て、直接の要求と同じにする)
      upstream = request(
        {
          host: "127.0.0.1",
          port: upstreamPort,
          method: incoming.method,
          path: incoming.url,
          headers: incoming.headers,
        },
        (response) => {
          record(response.statusCode ?? 0);
          outgoing.writeHead(response.statusCode ?? 502, response.rawHeaders);
          response.pipe(outgoing);
          response.on("error", () => outgoing.destroy());
        },
      );
    } catch {
      // 攻撃の URL に、送れない文字があるとき
      incoming.resume();
      incoming.on("end", fail);
      return;
    }
    upstream.on("error", fail);
    incoming.pipe(upstream);
  });
}

export type RequestStats = {
  total: number;
  attacks: number;
  rules: number;
  failed: number;
  serverErrors: number;
  errorPaths: string[];
};

/**
 * アプリ自身が、管理者の画面 (/admin 以下) に 200 を返した要求。ログインなしの回で、1 件でもあれば重大。
 * 中継の記録は、アプリの返答そのもの(転送先を辿った結果ではない)なので、ZAP の記録 (HAR) と違い、
 * 「権限がなくログインへ転送された先のログイン画面」を、管理者の画面の 200 と取り違えない。
 * 大文字・小文字、前に付いた / 、パーセントで書いた文字は、同じ管理者の画面として数える。
 */
export function adminPagesServed(records: readonly RequestRecord[]): string[] {
  return records
    .filter((record) => {
      if (record.status !== 200) return false;
      let path = record.url.split("?")[0];
      try {
        path = decodeURIComponent(path);
      } catch {
        // 壊れたパーセントの書き方は、そのまま見る
      }
      return /^\/+admin(\/|$)/i.test(path);
    })
    .map((record) => `${record.method} ${record.url.slice(0, 100)}`);
}

/** 中継の記録 (1 行 1 件) の件数。500 台のパス (問い合わせは除く) は、多い順に 5 つまで。 */
export function requestStats(records: RequestRecord[]): RequestStats {
  const errors = new Map<string, number>();
  for (const { status, method, url } of records) {
    if (status < 500) continue;
    const key = `${status} ${method} ${url.split("?")[0].slice(0, 100)}`;
    errors.set(key, (errors.get(key) ?? 0) + 1);
  }
  return {
    total: records.length,
    attacks: records.filter((r) => r.rule !== "").length,
    rules: new Set(records.map((r) => r.rule).filter(Boolean)).size,
    failed: records.filter((r) => r.status === 0).length,
    serverErrors: records.filter((r) => r.status >= 500).length,
    errorPaths: [...errors]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([key, count]) => `${key} (${count} 件)`),
  };
}

/** ZAP の統計から、送った攻撃の数と、途中で飛ばした規則の番号を取り出す。 */
export function scanStats(report: unknown): {
  sent: number;
  skipped: string[];
} {
  const statistics =
    (report as { statistics?: Record<string, unknown> }).statistics ?? {};
  const sent = Number(statistics["stats.ascan.urls"]);
  if (!sent) {
    throw new Error("ZAP の統計に、攻撃の件数がありません (攻撃していない)");
  }
  return {
    sent,
    skipped: Object.keys(statistics)
      .map((key) => key.match(/^stats\.ascan\.(\d+)\.skipped$/)?.[1])
      .filter((id): id is string => id !== undefined)
      .sort(),
  };
}
