import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { textToDateColumn } from "@/lib/domain/school-date";
import { testDb, closeDatabase, resetDatabase } from "./support/db";
import { ID, USERS, seedBase } from "./support/fixtures";

// 承認画面の警告 MW201〜MW203(T-APR-014。R4-8)と、期限切れの表示(T-APR-018。R4-6)。
// 本物の DB で、承認の判定に使う事実(loadApprovalFacts)と、「自分の予約」の読み取りを確かめる。
// 基準の「いま」は 2026-11-10(火)10:00 JST。枠の日は 11/16(月)。1限前半は 09:15 に始まる。
// 期待値は、外部設計書(規則 R4-6・R4-8、メッセージ MW201〜MW203)から書いた。

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/db", async () => {
  const { testDb } = await import("./support/db");
  return { getDb: () => testDb() };
});

import { listMyReservations } from "@/lib/server/queries/reservations";
import { loadApprovalFacts } from "@/lib/server/queries/review";

const DAY = "2026-11-16";
const NOW = new Date("2026-11-10T10:00:00+09:00");
const at = (jst: string) => new Date(`${jst}:00+09:00`);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetDatabase();
  await seedBase();
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await closeDatabase();
});

async function reserve(
  status: "PENDING" | "APPROVED",
  slots: number[],
  extra: { roomId?: string; date?: string } = {},
): Promise<string> {
  const row = await testDb().reservation.create({
    data: {
      roomId: extra.roomId ?? ID.roomFree,
      date: textToDateColumn(extra.date ?? DAY),
      purpose: "自習",
      status,
      applicantId: USERS.student.id,
      applicantName: USERS.student.name,
      slots: { create: slots.map((slot) => ({ slot })) },
    },
    select: { id: true },
  });
  return row.id;
}

/** 展示室の 11/16 の、指定の枠(と、その申請自身)について、承認の判定に使う事実を読む。 */
async function factsFor(
  slots: (1 | 2 | 3 | 4 | 5 | 6 | 7 | 8)[],
  options: { selfId?: string; roomId?: string; now?: Date } = {},
) {
  const facts = await loadApprovalFacts(
    [
      {
        key: "k",
        roomId: options.roomId ?? ID.roomFree,
        date: DAY,
        slots,
        selfId: options.selfId,
      },
    ],
    options.now ?? NOW,
  );
  return facts.get("k")!;
}

describe("承認画面の警告(R4-8)", () => {
  it("T-APR-014a 同じ教室・重なる枠の、ほかの承認待ちの数を出す(MW201)。自分自身・重ならない枠・別の日・別の教室・期限切れは数えない", async () => {
    const self = await reserve("PENDING", [1, 2]);
    await reserve("PENDING", [2, 3]); // 枠 2 が重なる
    await reserve("PENDING", [1]); // 枠 1 が重なる(始まる前)
    await reserve("PENDING", [3, 4]); // 重ならない枠
    await reserve("PENDING", [1], { date: "2026-11-17" }); // 別の日
    await reserve("PENDING", [1], { roomId: ID.roomHome }); // 別の教室
    const facts = await factsFor([1, 2], { selfId: self });
    expect(facts.otherPending).toBe(2);
    expect(facts.otherApproved).toBe(false);
    // 11/16 09:30: 枠 1 から始まる申請は、最初の枠が始まったので期限切れ(数えない)。枠 2(10:00)からのものは、まだ数える
    const later = await factsFor([1, 2], {
      selfId: self,
      now: at("2026-11-16T09:30"),
    });
    expect(later.otherPending).toBe(1);
  });

  it("T-APR-014b 同じ教室・重なる枠に、承認済みの予約があれば、そのことを出す(MW202)。重ならない枠のものは出さない", async () => {
    const self = await reserve("PENDING", [1, 2]);
    await reserve("APPROVED", [3, 4]); // 重ならない枠
    expect((await factsFor([1, 2], { selfId: self })).otherApproved).toBe(
      false,
    );
    await reserve("APPROVED", [2]); // 枠 2 が重なる
    const facts = await factsFor([1, 2], { selfId: self });
    expect(facts.otherApproved).toBe(true);
    expect(facts.otherPending).toBe(0);
  });

  it("T-APR-014c ホームルーム教室で、そのクラスの教室未定の授業が重なる時刻にあれば、クラス名を出す(MW203)", async () => {
    // クラス「システム専攻1年」(ホームルーム教室 101)の 11/16 1限(9:15〜10:45)は、教室未定
    await testDb().lesson.create({
      data: {
        classId: ID.classA,
        date: textToDateColumn(DAY),
        startMinutes: 9 * 60 + 15,
        endMinutes: 10 * 60 + 45,
        subjectName: "習熟別",
        roomId: null,
        roomName: null,
        kind: "ROOM_TBD",
      },
    });
    const home = await factsFor([1], { roomId: ID.roomHome });
    expect(home.homeroomClassesWithUndecidedLesson).toEqual([
      "システム専攻1年",
    ]);
    // 授業と重ならない時刻(3限)は出ない。ホームルーム教室でない教室(展示室)も出ない
    expect(
      (await factsFor([5], { roomId: ID.roomHome }))
        .homeroomClassesWithUndecidedLesson,
    ).toEqual([]);
    expect(
      (await factsFor([1], { roomId: ID.roomFree }))
        .homeroomClassesWithUndecidedLesson,
    ).toEqual([]);
  });
});

describe("期限切れの表示(R4-6)", () => {
  it("T-APR-018 承認待ちのまま最初の枠が始まると、「期限切れ」と表示する。保存はしない", async () => {
    const id = await reserve("PENDING", [1, 2]);
    const mine = (now: Date) =>
      listMyReservations(USERS.student.id, "2026-11-10", now, 1);
    expect((await mine(at("2026-11-16T09:14"))).rows[0].status).toBe("pending");
    expect((await mine(at("2026-11-16T09:15"))).rows[0].status).toBe("expired");
    // 保存した状態は、承認待ちのまま(期限切れは、読むときに計算する)
    expect(
      (
        await testDb().reservation.findUniqueOrThrow({
          where: { id },
          select: { status: true },
        })
      ).status,
    ).toBe("PENDING");
  });
});

describe("自分の予約の並び(S07)", () => {
  it("T-RSV-024 最後の枠の終了時刻ちょうどで「終わった予約」に移る。どの予約も 1 回だけ出る", async () => {
    const first = await reserve("APPROVED", [1]); // 1限前半 9:15〜10:00
    const next = await reserve("APPROVED", [3]); // 2限前半 11:00〜11:45
    const order = async (now: string) =>
      (await listMyReservations(USERS.student.id, DAY, at(now), 1)).rows.map(
        (row) => row.id,
      );
    expect(await order("2026-11-16T09:59")).toEqual([first, next]);
    expect(await order("2026-11-16T10:00")).toEqual([next, first]);
  });
});
