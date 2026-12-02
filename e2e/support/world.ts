import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { addDays, schoolToday, weekdayOf } from "@/lib/domain/school-date";

// 画面を通すテストの「世界」(共通の初期データ)。日付は、実行のたびに、いまの日本時間から計算する:
// サーバーの「いま」は、固定できない (本物の時計。14-25 #3)。デモの CSV (固定の 11〜12 月) は使わない。
//
// 対象の日 = 今日(日本時間)から 14 日以上先の、最初の平日。理由:
//  - 申請は、前の営業日の 12:00 まで、30 日先まで (R4-2、R4-3)。14 日あれば、どちらにも収まる。
//  - 全校の休み・行事は、この世界には入れない (平日は、営業日)。
// 時間割は、授業を入れず、対象の月を「取り込み済み」にする: 承認は、その日の月が、全クラス入力済みであること
// (R3-7)。授業がないので、教室の枠は、すべて空き。

export const WORLD_NAMES = {
  room: "展示室",
  homeRoom: "101",
  className: "システム専攻1年",
} as const;

/** 今日から 14 日以上先の、最初の平日 (YYYY-MM-DD)。 */
export function targetDate(now: Date = new Date()): string {
  let date = addDays(schoolToday(now), 14);
  while (weekdayOf(date) === 0 || weekdayOf(date) === 6) {
    date = addDays(date, 1);
  }
  return date;
}

const monthKey = (date: string) => date.slice(0, 4) + date.slice(5, 7);
const lastDayOfMonth = (date: string) => {
  const [year, month] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
};

export type World = {
  roomId: string;
  homeRoomId: string;
  classId: string;
  /** 対象の日 */
  date: string;
};

export async function seedWorld(db: Client): Promise<World> {
  const date = targetDate();
  const roomId = randomUUID();
  const homeRoomId = randomUUID();
  const classId = randomUUID();
  await db.query(
    `INSERT INTO rooms (id, name, kind, "updatedAt") VALUES
       ($1, $2, 'FREE', now()), ($3, $4, 'HOMEROOM', now())`,
    [roomId, WORLD_NAMES.room, homeRoomId, WORLD_NAMES.homeRoom],
  );
  // 開始年度を古くして、終了年度を空にする: 実行する年度が変わっても、存在し続ける
  await db.query(
    `INSERT INTO classes (id, name, "homeRoomId", "startYear", "updatedAt")
     VALUES ($1, $2, $3, 2020, now())`,
    [classId, WORLD_NAMES.className, homeRoomId],
  );
  // 受信機 (位置のイベントの roomId = 受信機 ID。S25 の機器の登録で作られる): 展示室は 304、101 は 305
  await db.query(
    `INSERT INTO receivers (id, "receiverId", "roomId", "updatedAt") VALUES
       ($1, '304', $2, now()), ($3, '305', $4, now())`,
    [randomUUID(), roomId, randomUUID(), homeRoomId],
  );
  await db.query(
    `INSERT INTO month_status ("classId", month, "lastInputDate", "importedAt")
     VALUES ($1, $2, $3, now())`,
    [classId, monthKey(date), lastDayOfMonth(date)],
  );
  return { roomId, homeRoomId, classId, date };
}

/** テストの前に、予約と使用止めだけを消す (世界・利用者・ログインは残す)。 */
export async function clearReservations(db: Client): Promise<void> {
  await db.query("DELETE FROM reservations");
  await db.query("DELETE FROM room_blocks");
}
