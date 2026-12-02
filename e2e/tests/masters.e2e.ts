import { expect, test } from "@playwright/test";
import { MESSAGES } from "@/lib/messages";
import { withDb } from "../support/db";
import { WORLD_NAMES, targetDate } from "../support/world";

// T-SC-040 マスタの追加・編集(教室)。台帳・テスト設計書 5-1 には、まだない新しいシナリオ (14-25 #5)。
// 理由: 教室の追加・編集が保存できない不具合 (Issue #34。画面が送る項目名 kind と、検証が読む項目名が
// ぶつかっていた) は、画面を通すテストがあれば、先に見つかった。時間割管理者が、画面から教室を追加し、
// 一覧と空き教室に出て、編集し、無効にできる。外部設計書 06-3 S21、MI501、MC501、MI502。

const NEW_ROOM = "実験室";

test.beforeEach(async () => {
  await withDb(async (db) => {
    await db.query("DELETE FROM rooms WHERE name = $1", [NEW_ROOM]);
  });
});

test.use({ storageState: "e2e/.auth/admin.json" });

test("T-SC-040 教室を追加・編集・無効にできる。追加した教室は、空き教室に出る", async ({
  page,
}) => {
  // 1. 追加: 教室名・棟・階・分類・備考を入れて保存する (MI501)
  await page.goto("/admin/masters/rooms");
  await page.getByRole("button", { name: "追加" }).first().click();
  const add = page.getByRole("dialog", { name: "追加" });
  await add.locator('input[name="name"]').fill(NEW_ROOM);
  await add.locator('input[name="building"]').fill("3階");
  await add
    .locator('select[name="roomKind"]')
    .selectOption({ label: "空き教室" });
  await add.locator('input[name="note"]').fill("最初の備考");
  await add.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText(MESSAGES.MI501)).toBeVisible();

  // 2. 一覧に出る (教室名、棟・階、備考)
  const row = page.getByRole("row", { name: new RegExp(NEW_ROOM) });
  await expect(row).toBeVisible();
  await expect(row).toContainText("3階");
  await expect(row).toContainText("最初の備考");

  // 3. 空き教室(S04)に出る。分類が「空き教室」で保存されている(ホームルームではない)
  await page.goto(`/rooms?date=${targetDate()}&period=1&all=1`);
  await expect(page.getByText(NEW_ROOM, { exact: true })).toBeVisible();
  await expect(page.getByText(WORLD_NAMES.room, { exact: true })).toBeVisible();

  // 4. 編集: 備考を変えて保存する (MI501)
  await page.goto("/admin/masters/rooms");
  const target = page.getByRole("row", { name: new RegExp(NEW_ROOM) });
  await target.getByRole("button", { name: "編集" }).click();
  const edit = page.getByRole("dialog", { name: "編集" });
  // 追加した値が、そのまま保存されている (分類は「空き教室」=FREE。ホームルームで保存されていない)
  await expect(edit.locator('input[name="name"]')).toHaveValue(NEW_ROOM);
  await expect(edit.locator('input[name="building"]')).toHaveValue("3階");
  await expect(edit.locator('select[name="roomKind"]')).toHaveValue("FREE");
  await edit.locator('input[name="note"]').fill("直した備考");
  await edit.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText(MESSAGES.MI501)).toBeVisible();
  await expect(
    page.getByRole("row", { name: new RegExp(NEW_ROOM) }),
  ).toContainText("直した備考");

  // 5. 無効にする: 確認 (MC501) → 「はい」→ MI502。有効な一覧から消える
  await page
    .getByRole("row", { name: new RegExp(NEW_ROOM) })
    .getByRole("button", { name: "無効にする" })
    .click();
  const confirm = page.getByRole("dialog", { name: "確認" });
  await expect(confirm).toContainText(MESSAGES.MC501(NEW_ROOM));
  await confirm.getByRole("button", { name: "はい" }).click();
  await expect(page.getByText(MESSAGES.MI502)).toBeVisible();
  await expect(
    page.getByRole("row", { name: new RegExp(NEW_ROOM) }),
  ).toHaveCount(0);
});
