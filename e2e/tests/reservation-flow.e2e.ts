import { expect, test } from "@playwright/test";
import { MESSAGES } from "@/lib/messages";
import { PEOPLE } from "../support/session";
import { withDb } from "../support/db";
import { WORLD_NAMES, clearReservations, targetDate } from "../support/world";

// T-SC-001 学生が予約して承認される (テスト設計書 5-1。外部設計書 R4-2〜R4-7、06-1 S04・S06・S07、06-2 S10)。
// 学生が空き教室の枠を申請 → 自分の予約に「承認待ち」→ 先生が承認 → 学生の自分の予約が「承認済み」
// (対応した先生つき) → 空き教室が「予約済み」。本物のサーバーと DB を通す。日付は、実行のたびに計算する
// (今日から 14 日以上先の平日。e2e/support/world.ts)。文言は、アプリの定数 (lib/messages.ts) を使う。

const DATE = targetDate();

async function roomId(): Promise<string> {
  return withDb(async (db) => {
    const { rows } = await db.query<{ id: string }>(
      "SELECT id FROM rooms WHERE name = $1",
      [WORLD_NAMES.room],
    );
    return rows[0].id;
  });
}

test.beforeEach(async () => {
  await withDb(clearReservations);
});

test("T-SC-001 学生が申請し、先生が承認すると、学生の予約と空き教室に反映される", async ({
  browser,
}) => {
  const room = await roomId();
  const student = await browser.newContext({
    storageState: "e2e/.auth/student.json",
  });
  const teacher = await browser.newContext({
    storageState: "e2e/.auth/teacher.json",
  });
  try {
    // 1. 学生: 教室と日付を開いて、1限(前半・後半)を選び、申請する
    const s = await student.newPage();
    await s.goto(`/reservations/new?room=${room}&date=${DATE}`);
    await s.getByRole("checkbox", { name: /1限前半/ }).check();
    await s.getByRole("checkbox", { name: /1限後半/ }).check();
    await s.locator('select[name="purpose"]').selectOption("自習");
    await s.getByRole("button", { name: "申請する" }).click();

    // 2. 学生: MI101 と、自分の予約に「承認待ち」
    await expect(s).toHaveURL(/\/reservations\?notice=MI101/);
    await expect(s.getByText(MESSAGES.MI101)).toBeVisible();
    await expect(s.getByText(WORLD_NAMES.room).first()).toBeVisible();
    await expect(s.getByText("承認待ち").first()).toBeVisible();

    // 3. 先生: 先生ホームに承認待ちが 1 件。承認する (MI201)
    const t = await teacher.newPage();
    await t.goto("/teacher");
    await expect(t.getByText(/承認待ち\s*1\s*件/)).toBeVisible();
    await t.getByRole("button", { name: "承認", exact: true }).click();
    await expect(t.getByText(MESSAGES.MI201)).toBeVisible();

    // 4. 学生: 自分の予約が「承認済み」で、対応した先生が出る。「承認待ち」は消える
    await s.goto("/reservations");
    await expect(s.getByText("承認済み").first()).toBeVisible();
    await expect(s.getByText(PEOPLE.teacher.name).first()).toBeVisible();
    await expect(s.getByText("承認待ち")).toHaveCount(0);

    // 5. 空き教室: 同じ日・1限で、展示室の 1限の前半・後半は「予約済み」。ほかの教室(101)は予約済みではない
    await s.goto(`/rooms?date=${DATE}&period=1&all=1`);
    const cardOf = (name: string) =>
      s
        .getByRole("row")
        .filter({ has: s.getByText(name, { exact: true }) })
        .locator("td:nth-child(2), td:nth-child(3)"); // 1限の前半・後半
    await expect(cardOf(WORLD_NAMES.room).getByText("予約済み")).toHaveCount(2);
    await expect(
      cardOf(WORLD_NAMES.homeRoom).getByText("予約済み"),
    ).toHaveCount(0);
  } finally {
    await student.close();
    await teacher.close();
  }
});
