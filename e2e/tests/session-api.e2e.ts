import { expect, test, type Page } from "@playwright/test";
import { LOGIN_ERROR_MESSAGES, MESSAGES } from "@/lib/messages";
import { withDb } from "../support/db";
import { createLoginState } from "../support/session";

// T-AUTH-040 期限切れのセッションで、操作の入り口に送ると、401 と ME005 (テスト設計書 4-1。外部設計書 03 章、ME005)。
// 画面を開くときの期限切れ (ログイン画面へ移る) は T-SC-011a が確かめる。ここは、画面から送る操作 (POST) の入り口。
// ブラウザは、ログインの印 (cookie) をまだ送るが、サーバー側のセッションは期限切れ。このとき、「権限がありません」
// (ME004。ログインし直せばよいと伝わらない) でなく、「ログインの有効期限が切れました」(ME005) を返すこと
// (2026-11-10 に、管理者の入り口と書き出しで、この食い違いを見つけて直した。B-01)。
// 本物のサーバーと DB、本物のログインの検証 (Better Auth) を通す。送るのは、画面と同じ、ブラウザからの fetch。

/** 画面と同じ形 (同じサイトの fetch。ブラウザが、Sec-Fetch-Site を付ける)。 */
async function post(page: Page, path: string, body: unknown) {
  await page.goto("/login");
  return page.evaluate(
    async ([url, payload]) => {
      const response = await fetch(url as string, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const text = await response.text();
      let message: string | null = null;
      try {
        message = (JSON.parse(text) as { message?: string }).message ?? null;
      } catch {
        message = text;
      }
      return { status: response.status, message };
    },
    [path, body] as const,
  );
}

// 操作の入り口 (JSON で答えるもの): 学生・先生・時間割管理者の、それぞれの入り口
const ROUTES: [string, unknown][] = [
  ["/reservations/withdraw", { id: "00000000-0000-4000-8000-0000000000ff" }],
  [
    "/teacher/reservations/approve",
    { id: "00000000-0000-4000-8000-0000000000ff" },
  ],
  ["/admin/masters/save", { kind: "rooms", name: "x" }],
  ["/admin/closures/save", { name: "x" }],
  // 管理者の取り込み・例外解除・書き出し(2026-11-10 に、ここだけ ME004 を返していた。B-01)
  ["/admin/import/apply", {}],
  ["/admin/import/unlock", {}],
  ["/admin/export/download", {}],
];

test.beforeAll(async () => {
  await withDb(async (db) => {
    // 入り口ごとに、1 分前に切れたセッションを 1 つずつ作る。期限切れのセッションは、最初の 1 回の要求で、
    // サーバーが消し、cookie も消す。2 回目からは、入り口の手前 (proxy.ts) が 401 を返すので、入り口ごとに
    // 新しいブラウザと新しいセッションを使わないと、入り口そのものの確認にならない。
    for (let i = 0; i < ROUTES.length; i++) {
      await createLoginState(db, "student", {
        expiresAt: new Date(Date.now() - 60_000),
        name: `expired-api-${i}`,
      });
    }
    // 対照: あと 10 分で切れるセッション
    await createLoginState(db, "student", {
      expiresAt: new Date(Date.now() + 10 * 60_000),
      name: "valid-api",
    });
  });
});

test.describe("T-AUTH-040 期限切れのセッション", () => {
  test("T-AUTH-040 どの入り口も、401 と「ログインの有効期限が切れました」(ME005)。権限がない(ME004)とは言わない", async ({
    browser,
  }) => {
    for (const [index, [path, body]] of ROUTES.entries()) {
      // 入り口ごとに、新しいブラウザ(期限切れのセッションを持つ)。その入り口が、最初の 1 回の要求になる
      const context = await browser.newContext({
        storageState: `e2e/.auth/expired-api-${index}.json`,
      });
      try {
        const result = await post(await context.newPage(), path, body);
        expect(result.status, path).toBe(401);
        expect(result.message, path).toBe(LOGIN_ERROR_MESSAGES.ME005);
        expect(result.message, path).not.toBe(MESSAGES.ME004);
      } finally {
        await context.close();
      }
    }
  });
});

test.describe("T-AUTH-040 対照: 期限内のセッション", () => {
  test.use({ storageState: "e2e/.auth/valid-api.json" });

  test("T-AUTH-040 期限内の学生は、401 にならない。権限のない入り口は 403(ME004)", async ({
    page,
  }) => {
    // 学生の入り口: 401 ではない(対象がないので 404 などになる)
    const own = await post(page, ROUTES[0][0], ROUTES[0][1]);
    expect(own.status).not.toBe(401);
    // 先生・管理者の入り口: 権限がないので 403 と ME004
    for (const [path, body] of ROUTES.slice(1)) {
      const result = await post(page, path, body);
      expect(result.status, path).toBe(403);
      expect(result.message, path).toBe(MESSAGES.ME004);
    }
  });
});
