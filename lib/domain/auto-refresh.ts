import { schoolMinutes } from "./school-date";

// 画面の自動更新の決まり (外部設計書 14-1 #12、14-22)。無料枠(Vercel の関数の呼び出し 月 100 万回、
// Neon の計算時間 月 100 CU 時間)に収めるため、3 つの歯止めをかける。I/O はしない。
//
//  1. 見えている間だけ (別のタブにいる間は止める)
//  2. 操作がない状態が IDLE_LIMIT_MS 続いたら止める (放置したタブが、夜通し DB を起こし続けない)
//  3. 日本時間の 7:00〜20:00 だけ (授業の時間帯。20:00 ちょうどは、含めない)

/** 更新の間隔。先生一覧(S05)は 1 分、先生ホーム(S10)は 5 分。 */
export const AUTO_REFRESH_MS = {
  teachers: 60 * 1000,
  approvals: 5 * 60 * 1000,
} as const;

/** 操作がない状態が、これだけ続いたら、更新を止める(操作すると、すぐ再開する)。 */
export const IDLE_LIMIT_MS = 10 * 60 * 1000;

const REFRESH_FROM_MINUTES = 7 * 60;
const REFRESH_UNTIL_MINUTES = 20 * 60;

/** 日本時間の 7:00 以上 20:00 より前か。 */
export function inRefreshHours(now: Date): boolean {
  const minutes = schoolMinutes(now);
  return minutes >= REFRESH_FROM_MINUTES && minutes < REFRESH_UNTIL_MINUTES;
}

/** いま、自動で更新してよいか(3 つの歯止めのすべてを満たすとき)。 */
export function shouldAutoRefresh(input: {
  now: Date;
  /** 画面が見えているか (document.visibilityState === "visible") */
  visible: boolean;
  /** 最後の操作から、何ミリ秒たったか */
  idleMs: number;
}): boolean {
  return (
    input.visible && input.idleMs < IDLE_LIMIT_MS && inRefreshHours(input.now)
  );
}
