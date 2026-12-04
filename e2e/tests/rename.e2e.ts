import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { addDays, schoolToday, weekdayOf } from "@/lib/domain/school-date";
import { MESSAGES } from "@/lib/messages";
import { withDb } from "../support/db";
import { WORLD_NAMES, targetDate } from "../support/world";

// T-SC-007 名前の変更 (テスト設計書 5-1。外部設計書 R5-3、06-3 S21、MW501、MI501)。
// 教室の名前を変える → 今日以降の授業の表示が、新しい名前になる / 過去の授業は、当時の名前のまま →
// 管理画面に、書き出し直しの案内 (MW501) が出る。本物のサーバーと DB を通す。
//
// 世界の「展示室」は、ほかのテストが名前で探すので、変えない。このテスト専用の教室を作って、名前を変える。
// 授業は、DB に直接作る (取り込みの画面操作は、T-SC-006 の範囲)。日付は、実行のたびに計算する。

const OLD_NAME = "改名前の教室";
const NEW_NAME = "改名後の教室";
const SUBJECT = "改名の確認科目";

/** 今日より前の、直近の平日(日本時間)。過去の授業の日。 */
function pastWeekday(): string {
  let date = addDays(schoolToday(new Date()), -1);
  while (weekdayOf(date) === 0 || weekdayOf(date) === 6)
    date = addDays(date, -1);
  return date;
}

const monthKey = (date: string) => date.slice(0, 4) + date.slice(5, 7);
const lastDayOfMonth = (date: string) => {
  const [year, month] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
};

async function cleanUp() {
  await withDb(async (db) => {
    await db.query('DELETE FROM lessons WHERE "subjectName" = $1', [SUBJECT]);
    await db.query("DELETE FROM rooms WHERE name = ANY($1)", [
      [OLD_NAME, NEW_NAME],
    ]);
  });
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test.use({ storageState: "e2e/.auth/admin.json" });

test("T-SC-007 教室の名前を変えると、今日以降の授業の表示が新しい名前になる。過去の授業は元の名前のまま。書き出し直しの案内が出る", async ({
  page,
}) => {
  const future = targetDate();
  const past = pastWeekday();

  // 準備: 専用の教室と、その教室の授業(今日以降と、過去)。授業を見られるように、その月は取り込み済みにする
  await withDb(async (db) => {
    const room = randomUUID();
    await db.query(
      `INSERT INTO rooms (id, name, kind, "updatedAt") VALUES ($1, $2, 'FREE', now())`,
      [room, OLD_NAME],
    );
    const { rows } = await db.query<{ id: string }>(
      "SELECT id FROM classes WHERE name = $1",
      [WORLD_NAMES.className],
    );
    const classId = rows[0].id;
    for (const date of [future, past]) {
      await db.query(
        `INSERT INTO lessons (id, "classId", date, "startMinutes", "endMinutes", "subjectName",
                              "roomId", "roomName", kind)
         VALUES ($1, $2, $3, 555, 645, $4, $5, $6, 'FIXED')`,
        [randomUUID(), classId, date, SUBJECT, room, OLD_NAME],
      );
      await db.query(
        `INSERT INTO month_status ("classId", month, "lastInputDate", "importedAt")
         VALUES ($1, $2, $3, now()) ON CONFLICT DO NOTHING`,
        [classId, monthKey(date), lastDayOfMonth(date)],
      );
    }
  });

  const dayOf = (date: string) => `/timetable?date=${date}&view=day`;

  // 1. 変える前: どちらの日も、元の名前
  for (const date of [future, past]) {
    await page.goto(dayOf(date));
    await expect(page.getByText(SUBJECT).first(), date).toBeVisible();
    await expect(page.getByText(OLD_NAME).first(), date).toBeVisible();
  }

  // 2. 教室の名前を変える (S21)。保存できて (MI501)、書き出し直しの案内 (MW501) が出る
  await page.goto("/admin/masters/rooms");
  await page
    .getByRole("row", { name: new RegExp(OLD_NAME) })
    .getByRole("button", { name: "編集" })
    .click();
  const edit = page.getByRole("dialog", { name: "編集" });
  await expect(edit.locator('input[name="name"]')).toHaveValue(OLD_NAME);
  await edit.locator('input[name="name"]').fill(NEW_NAME);
  await edit.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText(MESSAGES.MI501)).toBeVisible();
  await expect(page.getByText(MESSAGES.MW501)).toBeVisible();
  await expect(
    page.getByRole("row", { name: new RegExp(NEW_NAME) }),
  ).toBeVisible();

  // 3. 今日以降の授業は、新しい名前になる
  await page.goto(dayOf(future));
  await expect(page.getByText(SUBJECT).first()).toBeVisible();
  await expect(page.getByText(NEW_NAME).first()).toBeVisible();
  await expect(page.getByText(OLD_NAME)).toHaveCount(0);

  // 4. 過去の授業は、当時の名前のまま
  await page.goto(dayOf(past));
  await expect(page.getByText(SUBJECT).first()).toBeVisible();
  await expect(page.getByText(OLD_NAME).first()).toBeVisible();
  await expect(page.getByText(NEW_NAME)).toHaveCount(0);
});
