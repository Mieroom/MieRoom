// ゲートウェイ (校内 PC の中継) の生存の規則 (外部設計書 14-12 の未決、14-17 #19、14-23). No I/O here.
//
// 先生の位置 (E17) は、位置が変わったときだけ届く。同じ教室に何時間もいる先生からは、何も届かない。
// そのため、「先生ごとに、N 分届かなければ、検知エリア外」にはできない。代わりに、
//  1. 中継が 1 分ごとに送る機器の同期 (IF03) を心拍に使い、中継全体が止まったかを見る (isGatewayStale)。
//  2. その同期に、「いま教室にいる先生」の一覧 (present) を載せて、先生ごとの「まだいる」を知らせる。
//     3 分より長く確認できない detected・unknown は、検知エリア外にする (isLocationExpired)。
//     中継がなくても (疑似の行など)、行の更新時刻から 3 分で、検知エリア外になる。

/** 最後の同期からこれより長く来なければ、中継が止まったとみなす (同期の間隔 1 分の 3 回ぶん)。 */
export const GATEWAY_STALE_MS = 3 * 60 * 1000;

/** 最後に「いる」と確認してからこれより長ければ、detected・unknown でも、検知エリア外にする。 */
export const LOCATION_EXPIRE_MS = 3 * 60 * 1000;

/**
 * 中継が止まったとみなすか。一度も同期が来ていない (null) ときは、止まったとはみなさない:
 * 機器の同期を送らない中継 (古い版、TS 版) のとき、全員を誤って「検知エリア外」にしないため。
 */
export function isGatewayStale(lastSyncAt: Date | null, now: Date): boolean {
  if (lastSyncAt === null) return false;
  return now.getTime() - lastSyncAt.getTime() > GATEWAY_STALE_MS;
}

/**
 * 位置の行を、最後に確認した時刻: 位置のイベントを受けた時刻 (updatedAt) と、「まだいる」と知らせを
 * 受けた時刻 (lastSeenAt。空可) の、新しいほう。疑似の行 (DB に直接入れたもの) は lastSeenAt が空なので、
 * updatedAt になる。
 */
export function lastConfirmedAt(row: {
  updatedAt: Date;
  lastSeenAt: Date | null;
}): Date {
  return row.lastSeenAt !== null && row.lastSeenAt > row.updatedAt
    ? row.lastSeenAt
    : row.updatedAt;
}

/**
 * 最後に確認してから 3 分より長いか (ちょうど 3 分は、まだ有効)。サーバーの時刻より先の時刻は、
 * 期限切れではない (時計のずれで、誤って消さない)。
 */
export function isLocationExpired(confirmedAt: Date, now: Date): boolean {
  return now.getTime() - confirmedAt.getTime() > LOCATION_EXPIRE_MS;
}
