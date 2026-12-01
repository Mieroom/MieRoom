import "server-only";
import {
  UNREGISTERED_MAX,
  UNREGISTERED_TTL_MS,
  effectiveSeenAt,
  isUnregisteredStale,
} from "@/lib/domain/device";
import type { DeviceSync } from "@/lib/domain/device-sync";
import { normalizeReceiverId } from "@/lib/domain/access";
import { MESSAGES } from "@/lib/messages";
import { getDb } from "./db";
import { UUID } from "./reservations";

// 機器 (教室側の ESP32。外部設計書 14-17)。機器には何も書き込まない。どの教室の機器かは、
// この表 (devices) の receiverId で決め、中継は 1 分ごとの device-sync でその対応表をもらう。

const isDuplicate = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  (error as { code: unknown }).code === "P2002";

// ---- 中継 (device-sync) ---------------------------------------------------------------------

export type DeviceMapping = { senderMac: string; receiverId: string };

/**
 * 中継から届いた機器の最新の時刻を保存して、登録済みの機器の対応表 (espMac → 受信機ID) を返す。
 * 中継は、この表にない機器のイベントを捨てる。
 *
 * - 同じ機器が複数あれば、新しい時刻を使う。時刻は、戻らない (遅れて届いた古い行で、新しい時刻を
 *   上書きしない)。サーバーの時刻より先の時刻は、「いま」にする。
 * - 未登録の機器は、初めて見たときに行を作る。ただし、件数が上限 (50) に達していれば作らない
 *   (偽の MAC で一覧を膨らませない)。10 分来ない未登録の行は、ここで消す (Cron は使わない)。
 */
export async function applyDeviceSync(
  sync: DeviceSync,
  now: Date,
): Promise<{ registered: DeviceMapping[]; refreshed: number }> {
  const db = getDb();

  const latest = new Map<string, Date>();
  for (const device of sync.devices) {
    const seenAt = effectiveSeenAt(new Date(device.seenAt), now);
    const known = latest.get(device.senderMac);
    if (known === undefined || seenAt > known) {
      latest.set(device.senderMac, seenAt);
    }
  }

  // 0. 中継が生きている印 (心拍)。最後の同期の時刻だけを持つ。時刻は戻さない。1 分に 1 回、
  //    通常は 1 つの文で済む (まだ行がないときだけ、作る)。
  const touched = await db.gatewayStatus.updateMany({
    where: { gatewayId: sync.gatewayId, lastSyncAt: { lt: now } },
    data: { lastSyncAt: now },
  });
  if (touched.count === 0) {
    await db.gatewayStatus.createMany({
      data: [{ gatewayId: sync.gatewayId, lastSyncAt: now }],
      skipDuplicates: true, // 同時に届いても、1 つの行
    });
  }

  // 0b. 「いま教室にいる先生」(present) の、最後に確認した時刻を、サーバーの時計で更新する (14-23)。
  //     位置 (教室と状態) は変えない。教室が、いまの位置と一致する行だけ。offline の行は、期限切れの
  //     対象ではないので触らない。1 つの文で、何人分でも (往復を増やさない)。時刻は戻さない。
  const refreshed = await refreshPresent(sync.present ?? [], now);

  // 1. 10 分来ない未登録の行を消す。
  await db.device.deleteMany({
    where: {
      receiverId: null,
      lastSeenAt: { lt: new Date(now.getTime() - UNREGISTERED_TTL_MS) },
    },
  });

  // 2. すでにある機器は、時刻が新しいときだけ更新する (1 つの文で、競合しても戻らない)。
  const macs = [...latest.keys()];
  const existing = new Set(
    (
      await db.device.findMany({
        where: { espMac: { in: macs } },
        select: { espMac: true },
      })
    ).map((row) => row.espMac),
  );
  for (const [mac, seenAt] of latest) {
    if (!existing.has(mac)) continue;
    await db.device.updateMany({
      where: { espMac: mac, lastSeenAt: { lt: seenAt } },
      data: { lastSeenAt: seenAt },
    });
  }

  // 3. 新しい機器は、未登録として作る。一覧に出す時間を過ぎた古い行は作らない。件数の上限まで。
  const fresh = [...latest]
    .filter(
      ([mac, seenAt]) =>
        !existing.has(mac) && !isUnregisteredStale(seenAt, now),
    )
    .sort(
      ([macA, a], [macB, b]) =>
        b.getTime() - a.getTime() || macA.localeCompare(macB),
    );
  if (fresh.length > 0) {
    const unregistered = await db.device.count({ where: { receiverId: null } });
    const room = Math.max(0, UNREGISTERED_MAX - unregistered);
    const toCreate = fresh.slice(0, room);
    if (toCreate.length > 0) {
      await db.device.createMany({
        data: toCreate.map(([espMac, lastSeenAt]) => ({ espMac, lastSeenAt })),
        skipDuplicates: true, // 同時に届いても、同じ機器の行は 1 つ
      });
    }
  }

  // 4. 登録済みの機器の対応表。
  const rows = await db.device.findMany({
    where: { receiverId: { not: null } },
    select: { espMac: true, receiver: { select: { receiverId: true } } },
    orderBy: { espMac: "asc" },
  });
  return {
    registered: rows.flatMap((row) =>
      row.receiver === null
        ? []
        : [{ senderMac: row.espMac, receiverId: row.receiver.receiverId }],
    ),
    refreshed,
  };
}

/**
 * 中継が「まだいる」と知らせた先生の、位置の行の lastSeenAt を、`now` にする。タグ (minor) の講師が
 * 有効で、受信機ID の教室が、いまの位置の教室と同じで、状態が offline でない行だけ。登録のない先生・
 * 教室、別の教室に移った先生は、何もしない (位置を決めるのは、イベントだけ)。更新した行の数を返す。
 */
async function refreshPresent(
  present: NonNullable<DeviceSync["present"]>,
  now: Date,
): Promise<number> {
  if (present.length === 0) return 0;
  const tags = present.map((entry) => String(entry.minor));
  const receivers = present.map((entry) => entry.roomId);
  return getDb().$executeRaw`
    UPDATE "locations" AS l
    SET "lastSeenAt" = ${now}
    FROM unnest(${tags}::text[], ${receivers}::text[]) AS p("tag", "receiver")
    JOIN "teachers" AS t ON t."tagId" = p."tag" AND t."active"
    JOIN "receivers" AS r ON r."receiverId" = p."receiver"
    WHERE l."teacherId" = t."id"
      AND l."roomId" = r."roomId"
      AND l."status" <> 'OFFLINE'::"location_status"
      AND (l."lastSeenAt" IS NULL OR l."lastSeenAt" < ${now})`;
}

// ---- 管理画面 (S25 の「機器」) ----------------------------------------------------------------

export type DeviceResult =
  | { kind: "done"; notice: "MI501" }
  | { kind: "invalid"; message: string }
  | { kind: "not_found" };

/**
 * 機器を、教室の受信機ID に結びつける (登録も、付け替えも、同じ操作)。受信機ID の文字列は、
 * その教室にすでにあればそれを使い、なければ、同じ処理で S25 の受信機にも登録する。ほかの教室の
 * 受信機ID なら、ME509。効くのは、中継が次に対応表を受け取ったとき (最大 1 分)。
 */
export async function assignDevice(
  id: unknown,
  roomId: unknown,
  raw: unknown,
): Promise<DeviceResult> {
  if (typeof id !== "string" || !UUID.test(id)) return { kind: "not_found" };
  if (typeof roomId !== "string" || !UUID.test(roomId)) {
    return { kind: "not_found" };
  }
  if (typeof raw !== "string") return { kind: "not_found" };
  const checked = normalizeReceiverId(raw);
  if (!checked.ok) return { kind: "invalid", message: MESSAGES[checked.code] };

  try {
    return await getDb().$transaction(async (tx): Promise<DeviceResult> => {
      const [device, room, receiver] = await Promise.all([
        tx.device.findUnique({
          where: { id },
          select: { id: true, receiverId: true },
        }),
        tx.room.findFirst({
          where: { id: roomId, active: true },
          select: { id: true },
        }),
        tx.receiver.findUnique({
          where: { receiverId: checked.value },
          select: { id: true, roomId: true },
        }),
      ]);
      if (device === null || room === null) return { kind: "not_found" };
      if (receiver !== null && receiver.roomId !== roomId) {
        return { kind: "invalid", message: MESSAGES.ME509 };
      }
      const receiverRowId =
        receiver?.id ??
        (
          await tx.receiver.create({
            data: { receiverId: checked.value, roomId },
            select: { id: true },
          })
        ).id;
      const updated = await tx.device.updateMany({
        where: { id },
        data: { receiverId: receiverRowId },
      });
      if (updated.count !== 1) return { kind: "not_found" };
      // 付け替えで使われなくなった古い受信機は、同じ操作の中で消す。
      if (device.receiverId !== null && device.receiverId !== receiverRowId) {
        await removeUnusedReceiver(tx, device.receiverId);
      }
      return { kind: "done", notice: "MI501" };
    });
  } catch (error) {
    // 同時に、同じ受信機ID が別の操作で登録された。
    if (isDuplicate(error)) return { kind: "invalid", message: MESSAGES.ME509 };
    throw error;
  }
}

/**
 * ほかの機器が結びついていない受信機だけを消す (1 つの教室に機器が 2 台あれば、残す)。
 * 受信機を作るのは機器の登録だけなので、機器がなくなった受信機は、ここで消えるようにする。
 */
async function removeUnusedReceiver(
  tx: Pick<ReturnType<typeof getDb>, "receiver">,
  receiverRowId: string,
) {
  await tx.receiver.deleteMany({
    where: { id: receiverRowId, devices: { none: {} } },
  });
}

/**
 * 機器の行を消す。結びついていた受信機に、ほかの機器がなければ、受信機も同じ操作で消す。
 * heartbeat が続けば、中継の次の送信で、また未登録として現れる。
 */
export async function removeDevice(id: unknown): Promise<DeviceResult> {
  if (typeof id !== "string" || !UUID.test(id)) return { kind: "not_found" };
  return getDb().$transaction(async (tx): Promise<DeviceResult> => {
    const device = await tx.device.findUnique({
      where: { id },
      select: { receiverId: true },
    });
    if (device === null) return { kind: "not_found" };
    const removed = await tx.device.deleteMany({ where: { id } });
    if (removed.count !== 1) return { kind: "not_found" };
    if (device.receiverId !== null) {
      await removeUnusedReceiver(tx, device.receiverId);
    }
    return { kind: "done", notice: "MI501" };
  });
}
