import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import type { Client } from "pg";
import { PEOPLE, type PersonKey } from "./session";
import { WORLD_NAMES } from "./world";

// 予約の状態を、画面を通さず、DB に直接作る部品 (申請の画面操作は、T-SC-001 が確かめる)。
// 申請者・対応した先生は、globalSetup で作った利用者 (PEOPLE)。

type Status = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED" | "WITHDRAWN";

async function userOf(db: Client, key: PersonKey) {
  const { rows } = await db.query<{ id: string; name: string }>(
    "SELECT id, name FROM users WHERE email = $1",
    [PEOPLE[key].email],
  );
  return rows[0];
}

export async function seedReservation(
  db: Client,
  options: {
    date: string;
    slots: number[];
    status: Status;
    applicant?: PersonKey;
    /** 承認済み・却下・取消のとき、対応した先生 */
    handledBy?: PersonKey;
    purpose?: string;
  },
): Promise<string> {
  const room = await db.query<{ id: string }>(
    "SELECT id FROM rooms WHERE name = $1",
    [WORLD_NAMES.room],
  );
  const applicant = await userOf(db, options.applicant ?? "student");
  const handler = options.handledBy
    ? await userOf(db, options.handledBy)
    : null;
  const id = randomUUID();
  await db.query(
    `INSERT INTO reservations
       (id, "roomId", date, purpose, note, status, proxy, "applicantId", "applicantName",
        "handledById", "handledByName", "handledAt")
     VALUES ($1, $2, $3, $4, '', $5::reservation_status, false, $6, $7, $8, $9, $10)`,
    [
      id,
      room.rows[0].id,
      options.date,
      options.purpose ?? "自習",
      options.status,
      applicant.id,
      applicant.name,
      handler?.id ?? null,
      handler?.name ?? null,
      handler ? new Date().toISOString() : null, // UTC の文字列 (e2e/support/session.ts の注意を参照)
    ],
  );
  for (const slot of options.slots) {
    await db.query(
      'INSERT INTO reservation_slots ("reservationId", slot) VALUES ($1, $2)',
      [id, slot],
    );
  }
  return id;
}

/** 空き教室 (S04, 時限表) の、1 つの教室の、1限の前半・後半 (2 つのマス) の状態の文字の数を確かめる。 */
export async function expectRoomSlots(
  page: Page,
  date: string,
  roomName: string,
  expected: { text: string; count: number },
): Promise<void> {
  await page.goto(`/rooms?date=${date}&period=1&all=1`);
  const cells = page
    .getByRole("row")
    .filter({ has: page.getByText(roomName, { exact: true }) })
    .locator("td:nth-child(2), td:nth-child(3)");
  await expect(cells.getByText(expected.text, { exact: true })).toHaveCount(
    expected.count,
  );
}
