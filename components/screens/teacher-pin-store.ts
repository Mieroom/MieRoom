// 先生の「上に固定」(☆)の保存場所: このブラウザの localStorage だけ。サーバーには送らない。
// 先生一覧 (S05) とホーム (S02) の両方が、同じものを読む。ブラウザの部品からだけ使う。

const STORAGE_KEY = "mieroom.pinnedTeachers";

const listeners = new Set<() => void>();
// Used when storage cannot be written: the pins then last until the page is reloaded.
let unsaved: string | null = null;

export function readStored(): string | null {
  if (unsaved !== null) return unsaved;
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function writeStored(value: string) {
  try {
    localStorage.setItem(STORAGE_KEY, value);
    unsaved = null;
  } catch {
    unsaved = value;
  }
  listeners.forEach((listener) => listener());
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener); // changed in another tab
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
