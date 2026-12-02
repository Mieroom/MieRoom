import { expect, test } from "@playwright/test";

// 最小の 1 本 (段階 D の仕組みの確認): 本物のサーバー(テスト用のビルド)と、本物の DB を通して、
// 役割ごとのログインで、先生一覧 (S05) が開く。未ログインは、ログイン画面へ移る (T-SC-010 の一部)。

test("未ログインで先生一覧を開くと、ログイン画面へ移る", async ({ page }) => {
  await page.goto("/teachers");
  await expect(page).toHaveURL(/\/login/);
});

const ROLES = [
  ["student", "学生"],
  ["teacher", "先生"],
  ["admin", "時間割管理者"],
] as const;

for (const [key, label] of ROLES) {
  test.describe(label, () => {
    test.use({ storageState: `e2e/.auth/${key}.json` });

    test(`${label}は、先生一覧(S05)を開ける`, async ({ page }) => {
      await page.goto("/teachers");
      await expect(page).toHaveURL(/\/teachers/);
      await expect(
        page.getByRole("heading", { name: "先生一覧" }),
      ).toBeVisible();
      await expect(page.getByText("田村", { exact: true })).toBeVisible();
      // 位置の行がない先生は、「検知エリア外」(タグがあるので)
      await expect(page.getByText("検知エリア外").first()).toBeVisible();
    });
  });
}
