import { assertSafeE2eDatabase } from "../shims/adapter-neon";

// 画面を通すテスト (段階 D) の、環境の決まり。ここだけで決める。
//
// DB: E2E_DATABASE_URL (なければ TEST_DATABASE_URL。手元は .env.integration、CI は使い捨ての PostgreSQL)。
// 接続先は、つなぐ前に、安全装置 (e2e/shims/adapter-neon.ts) で確かめる。通らなければ、何もせず止まる。

export const E2E_PORT = 3200;
export const E2E_BASE_URL = `http://localhost:${E2E_PORT}`;
/** 試験用の鍵。サーバーと、ログインの印 (cookie) の署名の両方で、同じ値を使う。本物の値ではない。 */
export const E2E_AUTH_SECRET = "dummy-secret-for-e2e-only-0123456789abcdef";
/** 試験用の、中継(ゲートウェイ)の鍵と ID。位置の受け口 (T-SC-009) で使う。本物の値ではない。 */
export const E2E_GATEWAY_KEY = "e2e".repeat(12);
export const E2E_GATEWAY_ID = "e2e-gateway";
/** 試験用の、学校のメールのドメイン。 */
export const E2E_EMAIL_DOMAIN = "school.example";

export function e2eDatabaseUrl(): string {
  try {
    process.loadEnvFile(".env.integration"); // 手元だけ。すでにある環境変数は、上書きしない
  } catch {
    // CI など: ファイルがなければ、実際の環境変数だけ
  }
  const value = process.env.E2E_DATABASE_URL ?? process.env.TEST_DATABASE_URL;
  if (!value) {
    throw new Error(
      "e2e: E2E_DATABASE_URL (または TEST_DATABASE_URL) が設定されていません。",
    );
  }
  assertSafeE2eDatabase(value);
  return value;
}

/** アプリのサーバー (next start) に渡す環境変数。本物の秘密は、1 つも入れない。 */
export function e2eServerEnv(databaseUrl: string): Record<string, string> {
  return {
    E2E_BUILD: "1",
    PORT: String(E2E_PORT),
    DATABASE_URL: databaseUrl,
    DATABASE_URL_UNPOOLED: databaseUrl,
    BETTER_AUTH_SECRET: E2E_AUTH_SECRET,
    BETTER_AUTH_URL: E2E_BASE_URL,
    // 本物のサイトと同じ (学校のアカウントなら、許可リストなしで通る)。役割は、メールの形と表で決まる。
    APP_ENV: "production",
    MICROSOFT_CLIENT_ID: "dummy",
    MICROSOFT_CLIENT_SECRET: "dummy",
    MICROSOFT_TENANT_ID: "00000000-0000-4000-8000-000000000001",
    ALLOWED_EMAIL_DOMAINS: E2E_EMAIL_DOMAIN,
    STUDENT_EMAIL_PATTERN: "[0-9]{6}",
    INITIAL_ADMIN_EMAIL: "",
    // 位置の受け口 (T-SC-009 で使う)
    GATEWAY_API_KEY: E2E_GATEWAY_KEY,
    ALLOWED_GATEWAY_ID: E2E_GATEWAY_ID,
  };
}
