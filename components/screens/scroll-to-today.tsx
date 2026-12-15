"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { scrollLeftForToday } from "@/lib/domain/scroll-to-today";

// S03 の月の表: 開いたとき、今日の列が見える位置まで、表の中だけを横にずらす (2026-12-10)。
// 表が上下 2 段 (1〜15 日、16 日〜) に分かれているので、今日を含む段だけが動く (今日の列の見出しに
// data-today が付いている)。今日がその月にない月は、何も動かさず、左端から。ページ全体は動かさない。

export function ScrollToToday({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const cell = root.current?.querySelector<HTMLElement>("th[data-today]");
    const box = cell?.closest<HTMLElement>(".overflow-auto");
    if (!cell || !box) return;
    const side = box.querySelector<HTMLElement>('th[scope="row"]');
    const sticky =
      side !== null && getComputedStyle(side).position === "sticky";
    const next = scrollLeftForToday({
      scrollLeft: box.scrollLeft,
      clientWidth: box.clientWidth,
      scrollWidth: box.scrollWidth,
      boxLeft: box.getBoundingClientRect().left,
      cellLeft: cell.getBoundingClientRect().left,
      stickyWidth: sticky && side ? side.getBoundingClientRect().width : 0,
    });
    if (next !== null) box.scrollLeft = next;
  }, []);

  return <div ref={root}>{children}</div>;
}
