import { expect, test } from "@playwright/test";
import { MESSAGES } from "@/lib/messages";
import { withDb } from "../support/db";
import { WORLD_NAMES, clearReservations, targetDate } from "../support/world";

// T-SC-001b 学生が、S04 で 2 つの教室の枠を選び、まとめて申請する
// (外部設計書 06-1 S04・S06、14-30 #13・#17。テスト設計書 5-1)。本物のサーバーと DB を通す。
// 日付は、実行のたびに計算する (e2e/support/world.ts)。文言は、アプリの定数 (lib/messages.ts) を使う。

const DATE = targetDate();

test.beforeEach(async () => {
  await withDb(clearReservations);
});

test("T-SC-001b 学生が、教室を予約で 2 つの教室の枠を選び、まとめて申請すると、2 件とも自分の予約に出る", async ({
  browser,
}) => {
  const student = await browser.newContext({
    storageState: "e2e/.auth/student.json",
  });
  try {
    const s = await student.newPage();

    // 1. 教室を予約 (S04): 展示室の 1限前半・後半(続いた 1 件)と、101 の 3限前半(もう 1 件)を選ぶ
    await s.goto(`/rooms?date=${DATE}`);
    await s
      .getByRole("checkbox", { name: `${WORLD_NAMES.room} 1限前半を選ぶ` })
      .check();
    await s
      .getByRole("checkbox", { name: `${WORLD_NAMES.room} 1限後半を選ぶ` })
      .check();
    await s
      .getByRole("checkbox", { name: `${WORLD_NAMES.homeRoom} 3限前半を選ぶ` })
      .check();
    await expect(s.getByText("選んだ予約(2件)")).toBeVisible();

    // 2. 読み込み直しても、選んだ予約は残る(このタブの中)
    await s.reload();
    await expect(s.getByText("選んだ予約(2件)")).toBeVisible();

    // 3. 「予約へ(2件)」→ S06。1 件目を入力し、「次の予約へ」で 2 件目へ
    await s.getByRole("link", { name: "予約へ(2件)" }).click();
    await expect(s).toHaveURL(/\/reservations\/new\?e=/);
    await s.locator('select[name="purpose"]').selectOption("自習");
    await s.getByRole("button", { name: "次の予約へ" }).click();
    await s.locator('select[name="purpose"]').selectOption("就活");

    // 4. 選んだのは 2 件なので、これ以上は足せない(「次の予約へ」は押せない)
    await expect(s.getByRole("button", { name: "次の予約へ" })).toBeDisabled();

    // 5. 「申請する(2件)」→ MI105 と、自分の予約に 2 件(承認待ち)
    await s.getByRole("button", { name: "申請する(2件)" }).click();
    await expect(s).toHaveURL(/\/reservations\?notice=MI105/);
    await expect(s.getByText(MESSAGES.MI105)).toBeVisible();
    // 画面の幅で、表とカードの両方が DOM にあるので、見えているものだけを数える
    await expect(
      s.getByText("承認待ち", { exact: true }).locator("visible=true"),
    ).toHaveCount(2);
    await expect(s.getByText(WORLD_NAMES.room).first()).toBeVisible();
    await expect(s.getByText(WORLD_NAMES.homeRoom).first()).toBeVisible();

    // 6. 教室を予約に戻ると、選んだ予約は消えている
    await s.goto(`/rooms?date=${DATE}`);
    await expect(s.getByText(/選んだ予約\(\d+件\)/)).toHaveCount(0);
  } finally {
    await student.close();
  }
});
