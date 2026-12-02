import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Client } from "pg";
import { E2E_AUTH_SECRET, E2E_EMAIL_DOMAIN } from "./env";

// ログインの代わり。アプリに裏口は作らない: 本物のログインと同じ表 (利用者・セッション) に、
// 行を作り、アプリ (Better Auth) と同じ署名の cookie を、ブラウザに持たせる。
// 役割は、アプリの決まりのまま、メールで決まる: 6 桁の数字 = 学生、それ以外の学校のメール = 先生、
// 管理者の表 (admin_emails) にあるメール = 時間割管理者 (03 章)。

export const PEOPLE = {
  student: { name: "学生 太郎", email: `123456@${E2E_EMAIL_DOMAIN}` },
  student2: { name: "学生 次郎", email: `234567@${E2E_EMAIL_DOMAIN}` },
  teacher: { name: "先生 花子", email: `hanako@${E2E_EMAIL_DOMAIN}` },
  admin: { name: "管理 一郎", email: `ichiro@${E2E_EMAIL_DOMAIN}` },
} as const;
export type PersonKey = keyof typeof PEOPLE;

/** cookie の名前。アプリは、いつも Secure の印をつける (useSecureCookies) ので、__Secure- が付く。 */
const COOKIE_NAME = "__Secure-better-auth.session_token";
const AUTH_DIR = path.join("e2e", ".auth");

/** 署名つきの cookie の値 (Better Auth と同じ: 値 + "." + HMAC-SHA256 の base64、全体を URL 用に変換)。 */
export function signedCookieValue(token: string): string {
  const signature = createHmac("sha256", E2E_AUTH_SECRET)
    .update(token)
    .digest("base64");
  return encodeURIComponent(`${token}.${signature}`);
}

/** 利用者とセッションを作り、その人のブラウザの状態 (storageState) をファイルに書く。 */
export async function createLoginState(
  db: Client,
  key: PersonKey,
  options: { expiresAt?: Date; name?: string } = {},
): Promise<string> {
  const person = PEOPLE[key];
  const user = await db.query<{ id: string }>(
    `INSERT INTO users (id, name, email, "emailVerified")
     VALUES ($1, $2, $3, true)
     ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
    [randomUUID(), person.name, person.email],
  );
  const token = randomBytes(24).toString("base64url");
  const expiresAt = options.expiresAt ?? new Date(Date.now() + 23 * 3600_000);
  await db.query(
    `INSERT INTO sessions (id, token, "userId", "expiresAt", "updatedAt")
     VALUES ($1, $2, $3, $4, now())`,
    // 時刻は、UTC の文字列で渡す: 列は「タイムゾーンなし」で、Date をそのまま渡すと、この PC の時間帯
    // (日本時間)で書かれて、9 時間ずれる。
    [randomUUID(), token, user.rows[0].id, expiresAt.toISOString()],
  );
  const file = path.join(AUTH_DIR, `${options.name ?? key}.json`);
  mkdirSync(AUTH_DIR, { recursive: true });
  writeFileSync(
    file,
    JSON.stringify({
      cookies: [
        {
          name: COOKIE_NAME,
          value: signedCookieValue(token),
          domain: "localhost",
          path: "/",
          httpOnly: true,
          secure: true,
          sameSite: "Lax",
          // cookie の寿命は、セッションの期限とは別に、長くする: 期限切れのセッションのとき、cookie まで期限切れに
          // すると、ブラウザが cookie を送らず、サーバー側の期限の確認を通らない (壊す確認で見つかった)。
          expires: Math.floor((Date.now() + 24 * 3600_000) / 1000),
        },
      ],
      origins: [],
    }),
  );
  return file;
}
