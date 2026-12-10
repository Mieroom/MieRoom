// 時間割の月の表 (S03) を開いたとき、今日の列が、固定してある左の列のすぐ右に来るように、横にずらす量。
// 画面の部品 (components/screens/scroll-to-today.tsx) が、測った値を渡して、ここで計算する。I/O はしない。

export type ScrollMeasure = {
  /** いまの横スクロールの位置 */
  scrollLeft: number;
  /** 表を入れた枠の見える幅と、中身全体の幅 */
  clientWidth: number;
  scrollWidth: number;
  /** 画面の左端から見た、枠の左と、今日の列の左 */
  boxLeft: number;
  cellLeft: number;
  /** 固定してある左の列の幅。固定していない(PC の広い画面)ときは 0 */
  stickyWidth: number;
};

/**
 * 今日の列を、固定列のすぐ右に置く横スクロールの位置。横にずらす必要がないとき(中身が枠に収まる)は null。
 * 端を超えない(最後の方の日は、右端まで)。左へ戻らない値(負)は 0 にする。
 */
export function scrollLeftForToday(m: ScrollMeasure): number | null {
  const max = m.scrollWidth - m.clientWidth;
  if (max <= 0) return null;
  const wanted = m.scrollLeft + (m.cellLeft - m.boxLeft - m.stickyWidth);
  return Math.min(max, Math.max(0, Math.round(wanted)));
}
