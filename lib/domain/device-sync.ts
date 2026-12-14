import { z } from "zod";
import { normalizeEspMac } from "./device";
import { hasControl } from "./text";

// 中継 (校内 PC) が 1 分ごとに送る「機器の生存通知」の本文 (外部設計書 14-17)。
// POST /api/gateway/device-sync。No I/O here.

/** 本文の大きさの上限 (位置のイベントと同じ)。 */
export const MAX_SYNC_BYTES = 16 * 1024;
/** 1 回に送れる機器の数。 */
export const MAX_SYNC_DEVICES = 100;
/** 1 回に送れる「いま教室にいる先生」の数。 */
export const MAX_SYNC_PRESENT = 200;

const espMac = z
  .string()
  .max(17)
  .transform((value, context) => {
    const mac = normalizeEspMac(value);
    if (mac === null) {
      context.addIssue({ code: "custom", message: "invalid_mac" });
      return z.NEVER;
    }
    return mac;
  });

/**
 * 機器ごとに、直近の 1 件だけを送る。seenAt は、親機の行を受け取った時刻。
 * 同じ機器が 2 回あれば、新しいほうを使う (サーバー側でまとめる)。
 * present は、いま教室にいる (detected か unknown で、教室が決まっている) 先生の一覧 (14-23)。
 * 位置は、変わったときだけ届くので、これで「まだいる」と知らせる。状態は載せない: 教室が合えば足りる。
 * 任意: 付けない中継 (古い版) の同期も、これまでどおり受ける。
 * 数は数、文字は文字として受ける。知らない項目は、受け付けない。
 */
export const deviceSyncSchema = z.strictObject({
  gatewayId: z.string().min(1).max(64),
  devices: z
    .array(
      z.strictObject({
        senderMac: espMac,
        seenAt: z.iso.datetime({ offset: true }),
      }),
    )
    .max(MAX_SYNC_DEVICES),
  present: z
    .array(
      z.strictObject({
        // ビーコンの minor は 16 ビット (位置のイベントと同じ)。
        minor: z.number().int().min(0).max(65535),
        // NUL などの制御文字が入った ID は、DB が受け付けず 500 になるので、ここで断る (400)。
        roomId: z
          .string()
          .min(1)
          .max(64)
          .refine((value) => !hasControl(value)),
      }),
    )
    .max(MAX_SYNC_PRESENT)
    .optional(),
});

export type DeviceSync = z.infer<typeof deviceSyncSchema>;
