import { expect, test, type Page } from "@playwright/test";

// T-SC-010 権限のない画面 (テスト設計書 5-1。外部設計書 03 章の役割と機能、05 章の画面一覧、06-1 S90)。
// 役割ごとに、全部の画面を開く: 権限がある画面は開き、ない画面は「この画面を見る権限がありません」(S90) と
// 「ホームへ」が出る。メニューには、権限のある項目だけが出る。未ログインは、ログイン画面へ移る。
//
// 期待値は、設計書から、ここに直接書く(アプリのメニューの定義 lib/nav.ts を読まない)。アプリのほうを
// 間違えて変えたとき(画面の確認と、メニューの定義を、そろえて変えた場合も)、このテストが落ちるように。
// 画面や権限を、わざと変えるときは、設計書と、この表を一緒に直す。役割の高さは 学生 < 先生 < 時間割管理者。

const FORBIDDEN = "この画面を見る権限がありません";
const RANK = { student: 0, teacher: 1, admin: 2 } as const;
type Role = keyof typeof RANK;

/** 画面ごとの、必要な役割(最低)。label は、メニューの項目名(null: メニューの項目がない画面)。 */
const SCREENS: { href: string; label: string | null; minRole: Role }[] = [
  { href: "/", label: "ホーム", minRole: "student" },
  { href: "/timetable", label: "時間割", minRole: "student" },
  { href: "/rooms", label: "教室を予約", minRole: "student" },
  { href: "/teachers", label: "先生一覧", minRole: "student" },
  { href: "/reservations/new", label: null, minRole: "student" },
  { href: "/reservations", label: "自分の予約", minRole: "student" },
  { href: "/teacher", label: "先生ホーム", minRole: "teacher" },
  { href: "/teacher/reservations", label: "予約の一覧", minRole: "teacher" },
  { href: "/teacher/reservations/new", label: null, minRole: "teacher" },
  { href: "/teacher/blocks", label: "使用止め", minRole: "teacher" },
  { href: "/admin/import", label: "取り込み", minRole: "admin" },
  { href: "/admin/masters", label: "マスタ", minRole: "admin" },
  { href: "/admin/links", label: "紐づけ", minRole: "admin" },
  { href: "/admin/closures", label: "休み・行事", minRole: "admin" },
  { href: "/admin/export", label: "CSV書き出し", minRole: "admin" },
  { href: "/admin/access", label: "タグ・受信機", minRole: "admin" },
  { href: "/admin/delete", label: "削除管理", minRole: "admin" },
  { href: "/admin/monitors", label: "モニターURL", minRole: "admin" },
];

const MENU = (page: Page) => page.getByLabel("メインメニュー").first();

test("T-SC-010 未ログインで、どの画面を開いても、ログイン画面へ移る(移動先の画面を覚えている)", async ({
  page,
}) => {
  for (const screen of SCREENS) {
    await page.goto(screen.href);
    await expect(page, screen.href).toHaveURL(/\/login/);
    const url = new URL(page.url());
    expect(url.searchParams.get("next"), screen.href).toBe(screen.href);
  }
});

const ROLES: [Role, string][] = [
  ["student", "学生"],
  ["teacher", "先生"],
  ["admin", "時間割管理者"],
];

for (const [role, label] of ROLES) {
  test.describe(label, () => {
    test.use({ storageState: `e2e/.auth/${role}.json` });

    test(`T-SC-010 ${label}: 権限のある画面は開き、ない画面は S90(権限がありません)になる`, async ({
      page,
    }) => {
      for (const screen of SCREENS) {
        const allowed = RANK[role] >= RANK[screen.minRole];
        const response = await page.goto(screen.href);
        expect(response?.status(), screen.href).toBe(200);
        if (allowed) {
          // 画面によっては、最初のタブへ移る (例: /admin/masters → /admin/masters/classes)。
          await expect(page, screen.href).toHaveURL(
            new RegExp(`${screen.href}(/[^?]*)?(\\?.*)?$`),
          );
          await expect(page.getByText(FORBIDDEN), screen.href).toHaveCount(0);
        } else {
          await expect(
            page.getByRole("heading", { name: FORBIDDEN }),
            screen.href,
          ).toBeVisible();
          await expect(
            page.getByRole("link", { name: "ホームへ", exact: true }),
            screen.href,
          ).toBeVisible();
        }
      }
    });

    test(`T-SC-010 ${label}: メニューには、権限のある項目だけが出る`, async ({
      page,
    }) => {
      await page.goto("/");
      const menu = MENU(page);
      await expect(menu).toBeVisible();
      // 予約の申請と代理入力は、メニューの項目にしない(空き教室の画面から開く)
      for (const name of ["予約する", "代理入力"]) {
        await expect(
          menu.getByRole("link", { name, exact: true }),
          name,
        ).toHaveCount(0);
      }
      for (const screen of SCREENS) {
        if (screen.label === null) continue;
        const allowed = RANK[role] >= RANK[screen.minRole];
        await expect(
          menu.getByRole("link", { name: screen.label, exact: true }),
          screen.label,
        ).toHaveCount(allowed ? 1 : 0);
      }
    });
  });
}
