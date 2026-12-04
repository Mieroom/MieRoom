import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// T-AUTH-041 位置は、手動で直せない(外部設計書 R7-4)。位置の行(表 locations)に書き込むのは、
// ゲートウェイの受け口(位置のイベント IF01、機器の同期 IF03 の present)と、タグの変更・外すときの削除だけ。
// 画面や管理者の入り口から、位置の教室・状態を書き換える処理が、あとから混ざらないように、
// アプリのソースを調べて、書き込みのある場所を数える。書き込みが増えたら、このテストが止まるので、
// 「手動の修正になっていないか」を確かめてから、許可の表に足す。

const ROOT = process.cwd();
const FOLDERS = ["app", "lib", "components", "scripts"];

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const info = statSync(full);
    if (info.isDirectory()) {
      if (name === "node_modules" || name === ".next") continue;
      found.push(...sourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(name)) {
      found.push(full);
    }
  }
  return found;
}

// 表 locations への書き込み: Prisma の書き込みと、生の SQL の書き込み
const PRISMA_WRITE =
  /\.location\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\b/g;
const SQL_WRITE = /(INSERT INTO|UPDATE|DELETE FROM)\s+"?locations"?/gi;

function writers(): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const folder of FOLDERS) {
    for (const file of sourceFiles(path.join(ROOT, folder))) {
      const source = readFileSync(file, "utf8");
      const kinds = [
        ...[...source.matchAll(PRISMA_WRITE)].map((m) => m[1]),
        ...[...source.matchAll(SQL_WRITE)].map((m) => m[1].toUpperCase()),
      ];
      if (kinds.length > 0) {
        result.set(path.relative(ROOT, file).replaceAll("\\", "/"), kinds);
      }
    }
  }
  return result;
}

describe("位置の行を書き換える場所(R7-4)", () => {
  it("T-AUTH-041 書き込みがあるのは、ゲートウェイの 2 つの処理と、タグの変更・外すときの削除だけ", () => {
    const found = writers();
    expect([...found.keys()].sort()).toEqual([
      "lib/server/access.ts", // タグを変える・外すと、その講師の位置が消える(R5-7、T-ACC-003)
      "lib/server/devices.ts", // 機器の同期の present: 最後に確認した時刻だけを更新(IF03)
      "lib/server/gateway.ts", // 位置のイベント(IF01): 教室と状態を更新
    ]);
    // タグの変更は「消す」だけ。位置を新しく作る・書き換えることはしない
    expect(found.get("lib/server/access.ts")).toEqual(["deleteMany"]);
    // 機器の同期は「更新」だけ(新しい位置の行は作らない)
    expect(found.get("lib/server/devices.ts")).toEqual(["UPDATE"]);
    // 位置のイベントは「作る・更新する」(1 つの SQL)
    expect(found.get("lib/server/gateway.ts")).toEqual(["INSERT INTO"]);
  });

  it("書き込みの拾い方の確認(見本の文字列から、書き込みを拾えている)", () => {
    const sample =
      'await db.location.upsert({}); db.$executeRaw`UPDATE "locations" SET x = 1`; db.location.findMany();';
    expect([...sample.matchAll(PRISMA_WRITE)].map((m) => m[1])).toEqual([
      "upsert",
    ]);
    expect([...sample.matchAll(SQL_WRITE)].map((m) => m[1])).toEqual([
      "UPDATE",
    ]);
  });
});
