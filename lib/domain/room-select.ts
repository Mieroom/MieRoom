// S04 の「予約へ」の行き先 (2026-12-11)。I/O はしない。

import { withQuery } from "../url";
import { entriesParam, type Run } from "./room-picks";

/**
 * 選んだ予約(続いた枠ごとの件)を、まとめて S06 に渡す。先生・時間割管理者は、代理入力 (S12)。
 * 渡し方は ?e=教室.日付.枠,教室.日付.枠 (S06・S12 が読み、形・教室・枠の状態を確かめてから使う)。
 */
export function reserveEntriesHref(input: {
  runs: readonly Run[];
  proxy: boolean;
}): string {
  return withQuery(
    input.proxy ? "/teacher/reservations/new" : "/reservations/new",
    { e: input.runs.length > 0 ? entriesParam(input.runs) : null },
  );
}
