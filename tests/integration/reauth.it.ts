import { generateKeyPairSync, sign } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase, resetDatabase, testDb } from "./support/db";

// 削除の前の再認証(T-SEC-008。R5-7 の 5、06-3 S26)。本物のログインの部品(Better Auth)を動かし、
// Microsoft の応答(トークンと公開鍵)だけを差し替える。期待値: 「本人確認をした時刻(auth_time)」
// から 5 分以内でなければ、削除の前の確認を通さない。ログインしただけでは、通さない。
const BASE = "https://mieroom.example";
const TENANT = "11111111-1111-4111-8111-111111111111";
const CLIENT_ID = "test-client-id";
const NOW = new Date("2026-11-10T10:00:00+09:00");

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => request.headers,
  cookies: async () => ({ set: () => {}, get: () => undefined }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock("@/lib/server/db", async () => {
  const { testDb } = await import("./support/db");
  return { getDb: () => testDb() };
});

import { signInWithMicrosoft } from "@/app/login/actions";
import LoginPage from "@/app/login/page";
import { getAuth } from "@/lib/server/auth";
import { hasFreshSession } from "@/lib/server/session";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

const part = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

function idToken(extra: Record<string, unknown>): string {
  const seconds = Math.floor(Date.now() / 1000);
  const head = part({ alg: "RS256", kid: "test-key", typ: "JWT" });
  const body = part({
    iss: `https://login.microsoftonline.com/${TENANT}/v2.0`,
    aud: CLIENT_ID,
    iat: seconds,
    nbf: seconds,
    exp: seconds + 3600,
    tid: TENANT,
    oid: "22222222-2222-4222-8222-222222222222",
    sub: "subject-1",
    name: "管理 花子",
    preferred_username: "admin@school.example",
    ...extra,
  });
  const signature = sign(
    "RSA-SHA256",
    Buffer.from(`${head}.${body}`),
    privateKey,
  ).toString("base64url");
  return `${head}.${body}.${signature}`;
}

/** Microsoft の代わり: トークンの入り口と、公開鍵の入り口だけに答える。 */
function fakeMicrosoft(token: string) {
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes("/oauth2/v2.0/token")) {
      return Response.json({
        access_token: "test-access-token",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "openid profile email",
        id_token: token,
      });
    }
    if (url.includes("/discovery/v2.0/keys")) {
      const jwk = publicKey.export({ format: "jwk" });
      return Response.json({
        keys: [{ ...jwk, kid: "test-key", alg: "RS256", use: "sig" }],
      });
    }
    throw new Error("unexpected request in the test");
  });
}

const cookiesOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .filter((pair) => !pair.endsWith("="))
    .join("; ");

/** 「Microsoftでログイン」から戻るまで。戻り値は、ログイン後の cookie。 */
async function signIn(claims: Record<string, unknown>): Promise<string> {
  const start = await getAuth().handler(
    new Request(`${BASE}/api/auth/sign-in/social`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE },
      body: JSON.stringify({ provider: "microsoft", callbackURL: "/" }),
    }),
  );
  const { url } = (await start.json()) as { url: string };
  const state = new URL(url).searchParams.get("state") ?? "";
  fakeMicrosoft(idToken(claims));
  const done = await getAuth().handler(
    new Request(
      `${BASE}/api/auth/callback/microsoft?code=test-code&state=${encodeURIComponent(state)}`,
      { headers: { Cookie: cookiesOf(start) } },
    ),
  );
  vi.unstubAllGlobals();
  expect(done.headers.get("location")).toBe("/");
  return cookiesOf(done);
}

const secondsAgo = (seconds: number) => Math.floor(Date.now() / 1000) - seconds;

const storedAuthTimes = async () =>
  (
    await testDb().$queryRaw<{ authTime: Date | null }[]>`
    SELECT "authTime" FROM sessions`
  ).map((row) => row.authTime?.getTime() ?? null);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubEnv("DATABASE_URL", "postgresql://unused:unused@unused.invalid/app");
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-that-is-long-enough-000000");
  vi.stubEnv("BETTER_AUTH_URL", BASE);
  vi.stubEnv("APP_ENV", "production");
  vi.stubEnv("MICROSOFT_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("MICROSOFT_CLIENT_SECRET", "test-client-secret");
  vi.stubEnv("MICROSOFT_TENANT_ID", TENANT);
  vi.stubEnv("MICROSOFT_ALLOWED_TENANT_IDS", "");
  vi.stubEnv("ALLOWED_EMAIL_DOMAINS", "school.example");
  vi.stubEnv("STUDENT_EMAIL_PATTERN", "[0-9]{6}");
  vi.stubEnv("INITIAL_ADMIN_EMAIL", "admin@school.example");
  request.headers = new Headers();
  await resetDatabase();
});

afterAll(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await closeDatabase();
});

describe("削除の前の再認証(R5-7 の 5)", () => {
  it("T-AUTH-050 本人確認の直後のログインは、時刻を保存し、削除の前の確認を通る。5 分ちょうどで通らなくなる", async () => {
    const authTime = secondsAgo(10);
    request.headers = new Headers({
      Cookie: await signIn({ auth_time: authTime }),
    });
    expect(await storedAuthTimes()).toEqual([authTime * 1000]);
    expect(await hasFreshSession()).toBe(true);
    vi.setSystemTime(new Date(authTime * 1000 + 5 * 60 * 1000 - 1));
    expect(await hasFreshSession()).toBe(true);
    vi.setSystemTime(new Date(authTime * 1000 + 5 * 60 * 1000));
    expect(await hasFreshSession()).toBe(false);
  });

  it("T-AUTH-051 ログインした直後でも、本人確認が 1 時間前なら、削除の前の確認を通らない", async () => {
    request.headers = new Headers({
      Cookie: await signIn({ auth_time: secondsAgo(3600) }),
    });
    expect(await hasFreshSession()).toBe(false);
  });

  it("T-AUTH-052 本人確認の時刻が届かない・形が違うログインは、成功するが、削除の前の確認を通らない", async () => {
    for (const claims of [{}, { auth_time: "1794272400" }, { auth_time: -1 }]) {
      await resetDatabase();
      request.headers = new Headers({ Cookie: await signIn(claims) });
      expect(await storedAuthTimes(), JSON.stringify(claims)).toEqual([null]);
      expect(await hasFreshSession(), JSON.stringify(claims)).toBe(false);
    }
  });

  it("T-AUTH-053 利用者の側から、本人確認の時刻を書き換えられない", async () => {
    const authTime = secondsAgo(3600);
    const cookie = await signIn({ auth_time: authTime });
    const response = await getAuth().handler(
      new Request(`${BASE}/api/auth/update-session`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: BASE,
          Cookie: cookie,
        },
        body: JSON.stringify({ authTime: new Date().toISOString() }),
      }),
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(await storedAuthTimes()).toEqual([authTime * 1000]);
    request.headers = new Headers({ Cookie: cookie });
    expect(await hasFreshSession()).toBe(false);
  });

  it("T-AUTH-054 削除の前のログイン(ME006)だけ、Microsoft に入力し直させる指定を付ける", async () => {
    const promptOf = async (reauth: boolean) => {
      const form = new FormData();
      form.set("next", "/admin/delete?tab=rooms");
      if (reauth) form.set("reauth", "1");
      const error = await signInWithMicrosoft(form).then(
        () => null,
        (caught: unknown) => caught as Error,
      );
      const url = new URL((error?.message ?? "").replace("redirect:", ""));
      expect(url.hostname).toBe("login.microsoftonline.com");
      return url.searchParams.get("prompt");
    };
    expect(await promptOf(true)).toBe("login");
    expect(await promptOf(false)).toBeNull();

    // ログイン画面は、ME006 で来たときだけ、その印を送る
    const reauthOf = async (error: string | undefined) => {
      const page = await LoginPage({
        params: Promise.resolve({}),
        searchParams: Promise.resolve(error ? { error } : {}),
      });
      return (page.props as { reauth?: boolean }).reauth;
    };
    expect(await reauthOf("ME006")).toBe(true);
    expect(await reauthOf("ME003")).toBe(false);
    expect(await reauthOf(undefined)).toBe(false);
  });
});
