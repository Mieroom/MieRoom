// ゲートウェイ (校内 PC の中継) の生存の規則 (外部設計書 14-12 の未決、14-17 #19). No I/O here.
//
// 先生の位置 (E17) は、位置が変わったときだけ届く。同じ教室に何時間もいる先生からは、何も届かない。
// そのため、「先生ごとに、N 分届かなければ、検知エリア外」にはできない。代わりに、中継が 1 分ごとに
// 送る機器の同期 (IF03) を心拍に使い、中継全体が止まったかを見る。

/** 最後の同期からこれより長く来なければ、中継が止まったとみなす (同期の間隔 1 分の 3 回ぶん)。 */
export const GATEWAY_STALE_MS = 3 * 60 * 1000;

/**
 * 中継が止まったとみなすか。一度も同期が来ていない (null) ときは、止まったとはみなさない:
 * 機器の同期を送らない中継 (古い版、TS 版) のとき、全員を誤って「検知エリア外」にしないため。
 */
export function isGatewayStale(lastSyncAt: Date | null, now: Date): boolean {
  if (lastSyncAt === null) return false;
  return now.getTime() - lastSyncAt.getTime() > GATEWAY_STALE_MS;
}
