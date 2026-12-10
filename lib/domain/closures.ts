// 休み・行事 of a date (外部設計書 R3-10). No I/O here.

export type ClosureItem = {
  startDate: string;
  endDate: string | null;
  name: string;
};

/** The names on a date. The same name is shown once (e.g. a class and the school). */
export function closureNamesOn(
  date: string,
  closures: readonly ClosureItem[],
): string[] {
  const names = closures
    .filter(
      (closure) =>
        date >= closure.startDate &&
        date <= (closure.endDate ?? closure.startDate),
    )
    .map((closure) => closure.name);
  return [...new Set(names)];
}

const collator = new Intl.Collator("ja", { numeric: true });

/**
 * 直近の休み・行事 1 つ (S02 ホーム)。今日が期間に入っているものも含む(終わりが今日以降)。
 * いくつかあるときは、始まりが早いもの、同じなら終わりが早いもの、同じなら名前の順。
 */
export function nearestClosure(
  today: string,
  closures: readonly ClosureItem[],
): ClosureItem | null {
  const upcoming = closures.filter(
    (closure) => (closure.endDate ?? closure.startDate) >= today,
  );
  upcoming.sort(
    (a, b) =>
      a.startDate.localeCompare(b.startDate) ||
      (a.endDate ?? a.startDate).localeCompare(b.endDate ?? b.startDate) ||
      collator.compare(a.name, b.name),
  );
  return upcoming[0] ?? null;
}
