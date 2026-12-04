import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { MESSAGES } from "@/lib/messages";
import { withDb } from "../support/db";
import { E2E_GATEWAY_ID, E2E_GATEWAY_KEY } from "../support/env";
import { createLoginState } from "../support/session";

// T-SC-011 ログインの期限、T-SC-009 位置の表示 (テスト設計書 5-1。外部設計書 03 章、R7-1・R7-2・R7-6・R7-7、
// 09 IF01・IF03、06-1 S05)。本物のサーバーと DB を通す。時刻は、固定できない(14-25 #3)ので、DB の時刻を
// 「4 分前」に書き換えて、期限切れを作る。

const SYSTEM = (path: string) => path;

// 設計書 05 章の画面(permissions.e2e.ts の表と同じ 18 画面)。ここは、アドレスだけ。
const SCREENS = [
  "/",
  "/timetable",
  "/rooms",
  "/teachers",
  "/reservations/new",
  "/reservations",
  "/teacher",
  "/teacher/reservations",
  "/teacher/reservations/new",
  "/teacher/blocks",
  "/admin/import",
  "/admin/masters",
  "/admin/links",
  "/admin/closures",
  "/admin/export",
  "/admin/access",
  "/admin/delete",
  "/admin/monitors",
];

test.describe("T-SC-011 ログインの期限(24 時間。延長しない)", () => {
  test.beforeAll(async () => {
    await withDb(async (db) => {
      // 1 分前に切れたセッション / あと 10 分で切れるセッション
      await createLoginState(db, "student", {
        expiresAt: new Date(Date.now() - 60_000),
        name: "expired",
      });
      await createLoginState(db, "student", {
        expiresAt: new Date(Date.now() + 10 * 60_000),
        name: "almost",
      });
      // 画面ごとに、1 分前に切れたセッションを 1 つずつ。期限切れのセッションは、最初の 1 回の要求で、
      // サーバーがセッションと cookie を消す。2 回目からは、手前の proxy.ts が移すので、画面ごとに新しい
      // ブラウザとセッションを使わないと、その画面が自分で行うログインの確認にならない(T-AUTH-040 と同じ)。
      for (let i = 0; i < SCREENS.length; i++) {
        await createLoginState(db, "student", {
          expiresAt: new Date(Date.now() - 60_000),
          name: `expired-screen-${i}`,
        });
      }
    });
  });

  test.describe("期限が切れたセッション", () => {
    test("T-SC-011a どの画面を開いても、ログイン画面に移る(画面ごとに、新しい期限切れのセッション)", async ({
      browser,
    }) => {
      for (const [index, path] of SCREENS.entries()) {
        const context = await browser.newContext({
          storageState: `e2e/.auth/expired-screen-${index}.json`,
        });
        try {
          const page = await context.newPage();
          await page.goto(path);
          await expect(page, path).toHaveURL(/\/login/);
        } finally {
          await context.close();
        }
      }
    });
  });

  test.describe("まだ期限内のセッション(あと 10 分)", () => {
    test.use({ storageState: "e2e/.auth/almost.json" });

    test("T-SC-011b 画面が開く", async ({ page }) => {
      await page.goto("/teachers");
      await expect(page).toHaveURL(/\/teachers/);
      await expect(
        page.getByRole("heading", { name: "先生一覧" }),
      ).toBeVisible();
    });
  });
});

test.describe("T-SC-009 先生の位置の表示(先生一覧 S05)", () => {
  test.use({ storageState: "e2e/.auth/student.json" });

  const headers = {
    Authorization: `Bearer ${E2E_GATEWAY_KEY}`,
    "X-Gateway-ID": E2E_GATEWAY_ID,
  };

  test("T-SC-009a 位置のイベントと、1 分ごとの同期で、教室名・検知エリア外・確認できません、が切り替わる", async ({
    page,
    request,
  }) => {
    await withDb(async (db) => {
      await db.query("DELETE FROM locations");
      await db.query("DELETE FROM gateway_status");
    });
    let step = 0;
    const event = (status: string) => ({
      eventId: randomUUID(),
      eventType: "teacher_location_changed",
      gatewayId: E2E_GATEWAY_ID,
      minor: 12,
      roomId: "304",
      status,
      // 毎回、前より新しい時刻 (同じ時刻や古い時刻は、位置を変えない)
      occurredAt: new Date(Date.now() + 1000 * ++step).toISOString(),
    });
    const sync = async () => {
      const response = await request.post(SYSTEM("/api/gateway/device-sync"), {
        headers,
        data: {
          gatewayId: E2E_GATEWAY_ID,
          devices: [],
          present: [{ minor: 12, roomId: "304" }],
        },
      });
      expect(response.status()).toBe(200);
    };
    const shows = async (
      title: string,
      note: string,
      absent: string[] = [],
    ) => {
      await page.goto("/teachers");
      await expect(page.getByText(title, { exact: true })).toBeVisible();
      await expect(page.getByText(note, { exact: true })).toBeVisible();
      for (const text of absent) {
        await expect(page.getByText(text, { exact: true })).toHaveCount(0);
      }
    };
    const ROOM_NOTE = "いま検知されている教室です";
    const OUT_NOTE = "受信機に検知されていません(校外という意味ではありません)";

    // 0. まだ何も届いていない(タグはある): 検知エリア外
    await shows("検知エリア外", OUT_NOTE, ["展示室"]);

    // 1. 検知(受信機 304 = 展示室): 教室名
    const detected = await request.post(
      SYSTEM("/api/gateway/location-events"),
      { headers, data: event("detected") },
    );
    expect(detected.status()).toBe(200);
    expect((await detected.json()).currentLocationUpdated).toBe(true);
    await shows("展示室", ROOM_NOTE, ["検知エリア外"]);

    // 2. offline: 検知エリア外
    const offline = await request.post(SYSTEM("/api/gateway/location-events"), {
      headers,
      data: event("offline"),
    });
    expect((await offline.json()).currentLocationUpdated).toBe(true);
    await shows("検知エリア外", OUT_NOTE, ["展示室"]);

    // 3. 再び検知: 教室名
    await request.post(SYSTEM("/api/gateway/location-events"), {
      headers,
      data: event("detected"),
    });
    await shows("展示室", ROOM_NOTE);

    // 4. 3 分より長く確認できない(中継の同期は、まだ 1 度もない)→ 検知エリア外(確認できません、ではない)
    await withDb((db) =>
      db.query(
        `UPDATE locations SET "updatedAt" = (now() at time zone 'utc') - interval '4 minutes'`,
      ),
    );
    await shows("検知エリア外", OUT_NOTE, ["展示室", "確認できません"]);

    // 5. 中継が、1 分ごとの同期で「まだいる」と知らせる → 教室名に戻る。中継は生きているので、帯は出ない
    await sync();
    await shows("展示室", ROOM_NOTE, ["検知エリア外", "確認できません"]);
    await expect(page.getByText(MESSAGES.MW002)).toHaveCount(0);

    // 6. 中継が止まった(最後の同期が 4 分前): 「確認できません」と、黄色の帯(MW002)。検知エリア外とは言わない
    await withDb((db) =>
      db.query(
        `UPDATE gateway_status SET "lastSyncAt" = (now() at time zone 'utc') - interval '4 minutes'`,
      ),
    );
    await shows("確認できません", "位置を受け取れていません", [
      "展示室",
      "検知エリア外",
    ]);
    await expect(page.getByText(MESSAGES.MW002)).toBeVisible();

    // 7. 同期が戻る: 教室名に戻り、帯が消える
    await sync();
    await shows("展示室", ROOM_NOTE, ["確認できません"]);
    await expect(page.getByText(MESSAGES.MW002)).toHaveCount(0);
  });

  test("T-SC-009b 鍵のない・違う鍵の位置のイベントは、401 で、位置は変わらない", async ({
    page,
    request,
  }) => {
    await withDb(async (db) => {
      await db.query("DELETE FROM locations");
      await db.query("DELETE FROM gateway_status");
    });
    const body = {
      eventId: randomUUID(),
      eventType: "teacher_location_changed",
      gatewayId: E2E_GATEWAY_ID,
      minor: 12,
      roomId: "304",
      status: "detected",
      occurredAt: new Date().toISOString(),
    };
    const none = await request.post(SYSTEM("/api/gateway/location-events"), {
      headers: { "X-Gateway-ID": E2E_GATEWAY_ID },
      data: body,
    });
    expect(none.status()).toBe(401);
    const wrong = await request.post(SYSTEM("/api/gateway/location-events"), {
      headers: {
        Authorization: "Bearer wrong",
        "X-Gateway-ID": E2E_GATEWAY_ID,
      },
      data: body,
    });
    expect(wrong.status()).toBe(401);
    await page.goto("/teachers");
    await expect(page.getByText("検知エリア外", { exact: true })).toBeVisible();
    await expect(page.getByText("展示室", { exact: true })).toHaveCount(0);
  });
});
