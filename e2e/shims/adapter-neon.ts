import { readFileSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";

// 画面を通すテスト (段階 D。テスト方針 4 章 D、決定は 14-25) のためのビルド専用の部品。
//
// アプリ (lib/server/db.ts) は、Neon 専用のドライバ PrismaNeon で DB につなぐ。Neon のドライバは、
// CI の普通の PostgreSQL と話せない。そこで、`E2E_BUILD=1` のビルド (next.config.ts の resolveAlias) の
// ときだけ、`@prisma/adapter-neon` の代わりに、この部品を読み込む。本番のビルドには、入らない。
//
// 安全装置 (閉じる側に倒す): つなぐ前に、接続先を確かめる。次のどれかなら、つながずに止まる。
//  - 接続先が、このコンピューターの上の DB でもなく、DB 名が `_test` で終わるものでもない
//  - 接続先が、`.env.local` の DATABASE_URL / DATABASE_URL_UNPOOLED (本番の DB など) と同じ場所
//  - 接続文字列が読めない
// 接続文字列は、エラーにも、ログにも、出さない。

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

type Target = { host: string; database: string };

function parse(value: string): Target | null {
  try {
    const url = new URL(value);
    return {
      host: url.hostname.toLowerCase(),
      database: decodeURIComponent(url.pathname.replace(/^\//, "")),
    };
  } catch {
    return null;
  }
}

/** .env.local にある、共有の (本番の) DB の接続先。ファイルがなければ、空 (CI)。 */
function sharedTargets(): Target[] {
  let text = "";
  try {
    text = readFileSync(".env.local", "utf8");
  } catch {
    return [];
  }
  const targets: Target[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*DATABASE_URL(?:_UNPOOLED)?\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const target = parse(match[1].trim().replace(/^["']|["']$/g, ""));
    if (target) targets.push(target);
  }
  return targets;
}

export function assertSafeE2eDatabase(connectionString: unknown): void {
  const target =
    typeof connectionString === "string" ? parse(connectionString) : null;
  if (target === null) {
    throw new Error("e2e: 接続先を読めないので、DB につなぎません。");
  }
  const allowed =
    LOCAL_HOSTS.has(target.host) || target.database.endsWith("_test");
  if (!allowed) {
    throw new Error(
      "e2e: 接続先が、このコンピューターの DB でも、名前が _test で終わる DB でもないので、つなぎません。",
    );
  }
  const shared = sharedTargets().some(
    (item) => item.host === target.host && item.database === target.database,
  );
  if (shared) {
    throw new Error(
      "e2e: 接続先が、共有の DB (.env.local の DATABASE_URL) と同じなので、つなぎません。",
    );
  }
}

/** アプリが `new PrismaNeon({ connectionString })` と呼ぶ形と、同じ形で使える。 */
export class PrismaNeon extends PrismaPg {
  constructor(config: { connectionString?: string }) {
    assertSafeE2eDatabase(config.connectionString);
    super({ connectionString: config.connectionString });
  }
}
