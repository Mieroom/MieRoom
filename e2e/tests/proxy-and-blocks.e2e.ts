import { expect, test } from "@playwright/test";
import { MESSAGES } from "@/lib/messages";
import { withDb } from "../support/db";
import { expectRoomSlots } from "../support/reservations";
import { PEOPLE } from "../support/session";
import { WORLD_NAMES, clearReservations, targetDate } from "../support/world";

// T-SC-004 代理入力、T-SC-005 使用止め (テスト設計書 5-1。外部設計書 R4-9、R4-10、06-2 S12・S13)。
// 本物のサーバーと DB を通す。日付は、実行のたびに計算する (e2e/support/world.ts)。

const DATE = targetDate();
const ROOM = WORLD_NAMES.room;

async function roomId(): Promise<string> {
  return withDb(async (db) => {
    const { rows } = await db.query<{ id: string }>(
      "SELECT id FROM rooms WHERE name = $1",
      [ROOM],
    );
    return rows[0].id;
  });
}

test.beforeEach(async () => {
  await withDb(clearReservations);
});

test("T-SC-004 先生が、登録されている生徒の代理で入力すると、その場で承認済みになり、生徒の予約に「代理」と出る", async ({
  browser,
}) => {
  const room = await roomId();
  const teacher = await browser.newContext({
    storageState: "e2e/.auth/teacher.json",
  });
  const student = await browser.newContext({
    storageState: "e2e/.auth/student.json",
  });
  try {
    // 先生: 代理入力 (S12)。1限(前半・後半)、用途、依頼者(生徒を名前で探して選ぶ)
    const t = await teacher.newPage();
    await t.goto(`/teacher/reservations/new?room=${room}&date=${DATE}`);
    await t.getByRole("checkbox", { name: /1限前半/ }).check();
    await t.getByRole("checkbox", { name: /1限後半/ }).check();
    await t.locator('select[name="purpose"]').selectOption("就活");
    await t.getByLabel("依頼者").fill("太郎");
    await t
      .getByRole("list", { name: "登録されている生徒" })
      .getByRole("button", { name: PEOPLE.student.name })
      .click();
    await t.getByRole("button", { name: "保存する" }).click();

    // 結果: MI204(承認済みで保存)。先生の予約の一覧に出る
    await expect(t).toHaveURL(/notice=MI204/);
    await expect(t.getByText(MESSAGES.MI204)).toBeVisible();

    // 生徒: 自分の予約が「承認済み」で、「代理」の印と、対応した先生。空き教室は「予約済み」
    const s = await student.newPage();
    await s.goto("/reservations");
    await expect(s.getByText("承認済み").first()).toBeVisible();
    await expect(s.getByText("代理", { exact: true }).first()).toBeVisible();
    await expect(s.getByText(PEOPLE.teacher.name).first()).toBeVisible();
    await expectRoomSlots(s, DATE, ROOM, { text: "予約済み", count: 2 });

    // 別の生徒には、その予約は出ない
    const other = await browser.newContext({
      storageState: "e2e/.auth/student2.json",
    });
    try {
      const o = await other.newPage();
      await o.goto("/reservations");
      await expect(o.getByText("承認済み")).toHaveCount(0);
    } finally {
      await other.close();
    }
  } finally {
    await teacher.close();
    await student.close();
  }
});

test("T-SC-005 使用止めを設定すると、学生は、その枠を申請できず、解除すると申請できる", async ({
  browser,
}) => {
  const room = await roomId();
  const teacher = await browser.newContext({
    storageState: "e2e/.auth/teacher.json",
  });
  const student = await browser.newContext({
    storageState: "e2e/.auth/student.json",
  });
  try {
    // 先生: 使用止め (S13)。展示室の、同じ日の 1限だけ → MI301
    const t = await teacher.newPage();
    await t.goto("/teacher/blocks");
    await t.locator('select[name="room"]').selectOption({ label: ROOM });
    await t.locator('input[name="startDate"]').fill(DATE);
    await t
      .locator('select[name="startPeriod"]')
      .selectOption({ label: "1限" });
    await t.locator('input[name="endDate"]').fill(DATE);
    await t.locator('select[name="endPeriod"]').selectOption({ label: "1限" });
    await t.getByRole("button", { name: "設定する" }).click();
    await expect(t).toHaveURL(/notice=MI301/);
    await expect(t.getByText(MESSAGES.MI301)).toBeVisible();
    // 一覧(終わっていないもの)に、展示室の行が出る(設定の窓の選択肢ではなく、表の行)
    const blockRow = t.getByRole("row", { name: new RegExp(ROOM) });
    await expect(blockRow).toBeVisible();
    await expect(blockRow).toContainText("1限");

    // 学生: 申請の画面で、1限の枠は選べない。空き教室は、1限が「使用止め」
    const s = await student.newPage();
    await s.goto(`/reservations/new?room=${room}&date=${DATE}`);
    await expect(s.getByRole("checkbox", { name: /1限前半/ })).toBeDisabled();
    await expect(s.getByRole("checkbox", { name: /1限後半/ })).toBeDisabled();
    await expect(s.getByRole("checkbox", { name: /2限前半/ })).toBeEnabled();
    await expectRoomSlots(s, DATE, ROOM, { text: "使用止め", count: 2 });

    // 先生: 解除 → 確認の窓 (MC301) → はい → MI302
    await t.goto("/teacher/blocks");
    await t.getByRole("button", { name: "解除", exact: true }).click();
    const confirm = t.getByRole("dialog", { name: "確認" });
    await expect(confirm).toContainText(MESSAGES.MC301);
    await confirm.getByRole("button", { name: "はい" }).click();
    await expect(t.getByText(MESSAGES.MI302)).toBeVisible();
    await expect(t.getByText("使用止めはありません")).toBeVisible();

    // 学生: 1限の枠が選べる。空き教室は「空き」に戻る
    await s.goto(`/reservations/new?room=${room}&date=${DATE}`);
    await expect(s.getByRole("checkbox", { name: /1限前半/ })).toBeEnabled();
    await expectRoomSlots(s, DATE, ROOM, { text: "空き", count: 2 });
    await expectRoomSlots(s, DATE, ROOM, { text: "使用止め", count: 0 });
  } finally {
    await teacher.close();
    await student.close();
  }
});
