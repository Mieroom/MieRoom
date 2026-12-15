// 先生一覧 (S05) の「上に固定」: kept in this browser only, never on the server, like
// 自分のクラス. What is kept is a list of teacher ids; names and locations are not.

/** More than the school's teachers. Past it, the oldest pins drop out. */
export const MAX_PINNED_TEACHERS = 200;
const MAX_ID_LENGTH = 64;

/** The stored text, read back. Anything unexpected counts as nothing pinned. */
export function parsePins(raw: string | null): string[] {
  if (raw === null) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const ids = value.filter(
    (item): item is string =>
      typeof item === "string" &&
      item.length > 0 &&
      item.length <= MAX_ID_LENGTH,
  );
  return [...new Set(ids)].slice(-MAX_PINNED_TEACHERS);
}

export function togglePin(pins: readonly string[], id: string): string[] {
  return pins.includes(id)
    ? pins.filter((item) => item !== id)
    : [...pins, id].slice(-MAX_PINNED_TEACHERS);
}

/** Pinned first. Inside each group the given order (表記の順) is kept. */
export function pinnedFirst<T extends { id: string }>(
  items: readonly T[],
  pins: readonly string[],
): T[] {
  const pinned = new Set(pins);
  return [
    ...items.filter((item) => pinned.has(item.id)),
    ...items.filter((item) => !pinned.has(item.id)),
  ];
}

/** Only the pinned ones, in the given order (表記の順). Pins of teachers that are gone are ignored. */
export function pinnedOnly<T extends { id: string }>(
  items: readonly T[],
  pins: readonly string[],
): T[] {
  const pinned = new Set(pins);
  return items.filter((item) => pinned.has(item.id));
}
