import { expect, test } from "@playwright/test";
import { MESSAGES } from "@/lib/messages";
import { withDb } from "../support/db";
import { expectRoomSlots, seedReservation } from "../support/reservations";
import { PEOPLE } from "../support/session";
import { WORLD_NAMES, clearReservations, targetDate } from "../support/world";

// T-SC-002 却下・取り下げ、T-SC-003 承認済みの取消 (テスト設計書 5-1。外部設計書 R4-6、06-1 S07、06-2 S10・S11)。
// 予約の状態は DB に直接作る (申請の画面操作は T-SC-001)。確認の窓 (MC)、結果 (MI)、本人の予約の表示、
// 空き教室 (S04) への反映を、画面で確かめる。本物のサーバーと DB を通す。

const DATE = targetDate();
const ROOM = WORLD_NAMES.room;

test.beforeEach(async () => {
  await withDb(clearReservations);
});

test("T-SC-002a 先生が却下すると、学生の予約が「却下」になり、空き教室は空きに戻る", async ({
  browser,
}) => {
  await withDb((db) =>
    seedReservation(db, { date: DATE, slots: [1, 2], status: "PENDING" }),
  );
  const student = await browser.newContext({
    storageState: "e2e/.auth/student.json",
  });
  const teacher = await browser.newContext({
    storageState: "e2e/.auth/teacher.json",
  });
  try {
    const s = await student.newPage();
    // 申請したばかり: 空き教室は、前半・後半とも「仮予約あり」
    await expectRoomSlots(s, DATE, ROOM, { text: "仮予約あり", count: 2 });

    // 先生: 却下 → 確認の窓 (MC202) → はい → MI202。承認待ちが 0 件になる
    const t = await teacher.newPage();
    await t.goto("/teacher");
    await t.getByRole("button", { name: "却下", exact: true }).click();
    const confirm = t.getByRole("dialog", { name: "確認" });
    await expect(confirm).toContainText(MESSAGES.MC202);
    await confirm.getByRole("button", { name: "はい" }).click();
    await expect(t.getByText(MESSAGES.MI202)).toBeVisible();
    await expect(t.getByText("承認待ちの予約はありません")).toBeVisible();

    // 学生: 自分の予約が「却下」(対応した先生つき)。「承認待ち」はない
    await s.goto("/reservations");
    await expect(s.getByText("却下", { exact: true }).first()).toBeVisible();
    await expect(s.getByText(PEOPLE.teacher.name).first()).toBeVisible();
    await expect(s.getByText("承認待ち")).toHaveCount(0);

    // 空き教室: 前半・後半とも空きに戻る(仮予約あり・予約済みは 0)
    await expectRoomSlots(s, DATE, ROOM, { text: "空き", count: 2 });
    await expectRoomSlots(s, DATE, ROOM, { text: "仮予約あり", count: 0 });
  } finally {
    await student.close();
    await teacher.close();
  }
});

test("T-SC-002b 学生が取り下げると、予約が「取り下げ」になり、先生の承認待ちから消える", async ({
  browser,
}) => {
  await withDb((db) =>
    seedReservation(db, { date: DATE, slots: [1, 2], status: "PENDING" }),
  );
  const student = await browser.newContext({
    storageState: "e2e/.auth/student.json",
  });
  const teacher = await browser.newContext({
    storageState: "e2e/.auth/teacher.json",
  });
  try {
    // 学生: 取り下げ → 確認の窓 (MC101) → はい → MI102
    const s = await student.newPage();
    await s.goto("/reservations");
    await s.getByRole("button", { name: "取り下げ", exact: true }).click();
    const confirm = s.getByRole("dialog", { name: "確認" });
    await expect(confirm).toContainText(MESSAGES.MC101);
    await confirm.getByRole("button", { name: "はい" }).click();
    await expect(s).toHaveURL(/\/reservations\?notice=MI102/);
    await expect(s.getByText(MESSAGES.MI102)).toBeVisible();
    await expect(
      s.getByText("取り下げ", { exact: true }).first(),
    ).toBeVisible();
    await expect(s.getByText("承認待ち")).toHaveCount(0);

    // 先生: 承認待ちが 0 件
    const t = await teacher.newPage();
    await t.goto("/teacher");
    await expect(t.getByText("承認待ちの予約はありません")).toBeVisible();

    // 空き教室: 空きに戻る
    await expectRoomSlots(s, DATE, ROOM, { text: "空き", count: 2 });
  } finally {
    await student.close();
    await teacher.close();
  }
});

test("T-SC-003 先生が承認済みの予約を取り消すと、「取消」になり、空き教室は空きに戻る", async ({
  browser,
}) => {
  await withDb((db) =>
    seedReservation(db, {
      date: DATE,
      slots: [1, 2],
      status: "APPROVED",
      handledBy: "teacher",
    }),
  );
  const student = await browser.newContext({
    storageState: "e2e/.auth/student.json",
  });
  const teacher = await browser.newContext({
    storageState: "e2e/.auth/teacher.json",
  });
  try {
    const s = await student.newPage();
    // 承認済み: 空き教室は、前半・後半とも「予約済み」
    await expectRoomSlots(s, DATE, ROOM, { text: "予約済み", count: 2 });

    // 先生: 予約の一覧 (S11) で、取消 → 確認の窓 (MC203) → はい → MI203
    const t = await teacher.newPage();
    await t.goto("/teacher/reservations");
    await t.getByRole("button", { name: "取消", exact: true }).click();
    const confirm = t.getByRole("dialog", { name: "確認" });
    await expect(confirm).toContainText(MESSAGES.MC203);
    await confirm.getByRole("button", { name: "はい" }).click();
    await expect(t.getByText(MESSAGES.MI203)).toBeVisible();

    // 学生: 自分の予約が「取消」
    await s.goto("/reservations");
    await expect(s.getByText("取消", { exact: true }).first()).toBeVisible();
    await expect(s.getByText("承認済み")).toHaveCount(0);

    // 空き教室: 空きに戻る(予約済みは 0)
    await expectRoomSlots(s, DATE, ROOM, { text: "空き", count: 2 });
    await expectRoomSlots(s, DATE, ROOM, { text: "予約済み", count: 0 });
  } finally {
    await student.close();
    await teacher.close();
  }
});
