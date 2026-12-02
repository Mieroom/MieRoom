import { randomUUID } from "node:crypto";
import { resetE2eDatabase, withDb } from "./db";
import { PEOPLE, createLoginState, type PersonKey } from "./session";
import { seedWorld } from "./world";

// 画面を通すテストの、最初の準備 (1 回)。DB を空にして、最小のデータと、役割ごとのログインの状態を作る。
// 接続先の安全装置は、DB を空にする前に、必ず通る (e2e/support/db.ts)。
export default async function globalSetup(): Promise<void> {
  await resetE2eDatabase();
  await withDb(async (db) => {
    await db.query("INSERT INTO admin_emails (id, email) VALUES ($1, $2)", [
      randomUUID(),
      PEOPLE.admin.email,
    ]);
    await db.query(
      `INSERT INTO teachers (id, "displayName", "tagId", "updatedAt")
       VALUES ($1, '田村', '12', now())`,
      [randomUUID()],
    );
    await seedWorld(db);
    for (const key of Object.keys(PEOPLE) as PersonKey[]) {
      await createLoginState(db, key);
    }
  });
}
