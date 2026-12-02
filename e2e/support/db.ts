import { Client } from "pg";
import { e2eDatabaseUrl } from "./env";

// 画面を通すテストが、データを準備するための DB の入り口 (サーバーと同じ DB)。
// 接続先は、e2eDatabaseUrl() が、安全装置で確かめたものだけ。
//
// Prisma は使わず、`pg` で直接 SQL を書く: Playwright は、プロジェクトの Prisma クライアント (ESM 形式、
// import.meta を使う) を読み込めないため。表と列の名前は、prisma/schema.prisma の @@map と列名のとおり
// (名前を変えたら、このテストが落ちて、気づける)。Prisma の @default(uuid()) と @updatedAt は、DB 側に
// 既定の値がないので、ここで値を入れる。

/** 1 つの接続で処理を行い、終わったら閉じる。 */
export async function withDb<T>(work: (db: Client) => Promise<T>): Promise<T> {
  const db = new Client({ connectionString: e2eDatabaseUrl() });
  await db.connect();
  try {
    return await work(db);
  } finally {
    await db.end();
  }
}

/** すべての表を空にする (表は名前で探すので、表を足しても、直さなくてよい)。 */
export async function resetE2eDatabase(): Promise<void> {
  e2eDatabaseUrl(); // 空にする直前に、もう一度、接続先を確かめる
  await withDb(async (db) => {
    const { rows } = await db.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
    );
    if (rows.length === 0) return;
    const list = rows
      .map((row) => `"${row.tablename.replaceAll('"', '""')}"`)
      .join(", ");
    await db.query(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
  });
}
