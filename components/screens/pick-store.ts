// S04 で選んだ枠の保存場所: このブラウザのタブの中(sessionStorage)だけ。サーバーには送らない。タブを閉じると消える。
// S04 の表と、S06・S12(申請が通ったら消す)が使う。ブラウザの部品からだけ使う。

import {
  parsePicks,
  serializePicks,
  type Picks,
} from "@/lib/domain/room-picks";

const STORAGE_KEY = "mieroom.picks";

const listeners = new Set<() => void>();
// 保存できないとき(プライベートモードなど)に、この画面を読み込み直すまで持つ。
let unsaved: string | null = null;

/** 保存してある文字(まだ読んでいない形)。useSyncExternalStore の snapshot に使う(同じ値なら同じ文字)。 */
export function readStored(): string {
  if (unsaved !== null) return unsaved;
  try {
    return sessionStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function readPicks(): Picks {
  return parsePicks(readStored());
}

export function writePicks(picks: Picks) {
  const text = Object.keys(picks).length === 0 ? "" : serializePicks(picks);
  try {
    if (text === "") sessionStorage.removeItem(STORAGE_KEY);
    else sessionStorage.setItem(STORAGE_KEY, text);
    unsaved = null;
  } catch {
    unsaved = text;
  }
  listeners.forEach((listener) => listener());
}

/** 申請が通ったとき(S06・S12)。選んだ枠を、全部消す。 */
export function clearPicks() {
  writePicks({});
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener); // changed in another tab
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
