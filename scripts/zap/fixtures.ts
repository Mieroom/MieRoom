// ZAP の検査用のデータ。入り口の定義 (openapi.ts) の例が「正しい要求」になるように、固定の ID で入れる。
// 画面を通すテストの「世界」(e2e/support/world.ts) の上に足す。接続先は、安全装置を通った使い捨ての DB だけ。

import type { Client } from "pg";
import { PEOPLE, type PersonKey } from "../../e2e/support/session";
import { targetDate } from "../../e2e/support/world";
import { addDays } from "../../lib/domain/school-date";
import { ZAP_ID } from "./dummy";

/** 合言葉の変更・停止の相手。最初に開くモニター (ZAP_MONITOR_PASSPHRASE) とは別にする。 */
const PASSPHRASES = ["zaptoggle".padEnd(32, "0"), "zaprotate".padEnd(32, "0")];

export async function seedZapData(db: Client, role: PersonKey): Promise<void> {
  const date = targetDate();
  const month = date.slice(0, 4) + date.slice(5, 7);
  const [year, monthNumber] = date.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0))
    .toISOString()
    .slice(0, 10);

  await db.query(
    `INSERT INTO rooms (id, name, kind, "updatedAt") VALUES
       ($1, '検査室', 'FREE', now()), ($2, '検査201', 'HOMEROOM', now()),
       ($3, '予備室', 'FREE', now())`,
    [ZAP_ID.room, ZAP_ID.homeRoom, ZAP_ID.spareRoom],
  );
  await db.query(
    `INSERT INTO classes (id, name, "homeRoomId", "startYear", "updatedAt")
     VALUES ($1, '検査クラス', $2, 2020, now())`,
    [ZAP_ID.classA, ZAP_ID.homeRoom],
  );
  // 全クラスが入力済みでないと、承認と代理入力ができない (ME201)
  await db.query(
    `INSERT INTO month_status ("classId", month, "lastInputDate", "importedAt")
     VALUES ($1, $2, $3, now())`,
    [ZAP_ID.classA, month, lastDay],
  );
  await db.query(
    `INSERT INTO teachers (id, "displayName", "tagId", "updatedAt")
     VALUES ($1, '検査先生', '90', now())`,
    [ZAP_ID.teacher],
  );
  await db.query(
    `INSERT INTO subjects (id, name, "updatedAt")
     VALUES ($1, '検査の教科', now()), ($2, '紐づけ済みの教科', now())`,
    [ZAP_ID.subject, ZAP_ID.linkedSubject],
  );
  await db.query(
    `INSERT INTO class_subjects ("classId", "subjectId") VALUES ($1, $2)`,
    [ZAP_ID.classA, ZAP_ID.linkedSubject],
  );
  await db.query(
    `INSERT INTO receivers (id, "receiverId", "roomId", "updatedAt")
     VALUES ($1, '390', $2, now())`,
    [ZAP_ID.receiver, ZAP_ID.room],
  );
  await db.query(
    `INSERT INTO devices (id, "espMac", "lastSeenAt", "updatedAt")
     VALUES ($1, 'AA:BB:CC:DD:EE:F1', now(), now()),
            ($2, 'AA:BB:CC:DD:EE:F2', now(), now())`,
    [ZAP_ID.device, ZAP_ID.oldDevice],
  );
  await db.query(
    `INSERT INTO monitors (id, name, passphrase, active)
     VALUES ($1, '停止する', $2, true), ($3, '変える', $4, true)`,
    [
      ZAP_ID.monitorToggle,
      PASSPHRASES[0],
      ZAP_ID.monitorRotate,
      PASSPHRASES[1],
    ],
  );
  // クラスの行事にする: 全校の行事は、申請の締め切りを動かすため
  await db.query(
    `INSERT INTO closures (id, "startDate", name, "classId", source, "updatedAt")
     VALUES ($1, $2, '消す行事', $3, 'SYSTEM', now())`,
    [ZAP_ID.closure, addDays(date, 7), ZAP_ID.classA],
  );
  await db.query(
    `INSERT INTO room_blocks
       (id, "roomId", "startDate", "startPeriod", "endDate", "endPeriod", "setByName")
     VALUES ($1, $2, $3, 4, $3, 4, '検査')`,
    [ZAP_ID.block, ZAP_ID.spareRoom, date],
  );

  const userId = async (key: PersonKey) =>
    (
      await db.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [
        PEOPLE[key].email,
      ])
    ).rows[0].id;
  const student = await userId("student");
  // 取り下げは、ログイン中の本人の申請だけ。承認・却下・取消は、学生の申請を相手にする
  const reservations: [string, string, number, string][] = [
    [ZAP_ID.withdraw, await userId(role), 7, "PENDING"],
    [ZAP_ID.approve, student, 3, "PENDING"],
    [ZAP_ID.reject, student, 4, "PENDING"],
    [ZAP_ID.cancel, student, 6, "APPROVED"],
  ];
  for (const [id, applicant, slot, status] of reservations) {
    await db.query(
      `INSERT INTO reservations
         (id, "roomId", date, purpose, status, "applicantId", "applicantName")
       VALUES ($1, $2, $3, '自習', $4::reservation_status, $5, '検査')`,
      [id, ZAP_ID.room, date, status, applicant],
    );
    await db.query(
      `INSERT INTO reservation_slots ("reservationId", slot) VALUES ($1, $2)`,
      [id, slot],
    );
  }
}
