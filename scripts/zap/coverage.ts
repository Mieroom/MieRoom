// 中継の記録から、「教えた入り口のうち、攻撃が届いたのはどれか」を数える (テスト方針 10 章の計画 2)。
// 届いた = 攻撃の印 (X-ZAP-Scan-ID) のついた要求が、その入り口の URL と HTTP の種類で、アプリまで来たこと。
// 返答の状態は問わない(ログインなしの回は、権限の確認の手前で止まるが、そこまでは届いている)。
// I/O はしない。

import type { RequestRecord } from "./recorder";

export type EntryRef = { url: string; method: "get" | "post" };

export type EntryCoverage = {
  total: number;
  /** 攻撃が届いた入り口。「POST /reservations/apply」の形。 */
  reached: string[];
  /** 攻撃が 1 件も届かなかった入り口。 */
  missing: string[];
};

const label = (entry: EntryRef) => `${entry.method.toUpperCase()} ${entry.url}`;

/** [name] は 1 つ分のパス。それ以外の文字は、そのまま。 */
function patternOf(url: string): RegExp {
  const escaped = url
    .split(/(\[\w+\])/)
    .map((part) =>
      /^\[\w+\]$/.test(part)
        ? "[^/]+"
        : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("");
  return new RegExp(`^${escaped}/?$`);
}

export function entryCoverage(
  records: readonly RequestRecord[],
  entries: readonly EntryRef[],
): EntryCoverage {
  const attacks = records.filter((record) => record.rule !== "");
  const reached: string[] = [];
  const missing: string[] = [];
  for (const entry of entries) {
    const pattern = patternOf(entry.url);
    const hit = attacks.some(
      (record) =>
        record.method.toLowerCase() === entry.method &&
        pattern.test(record.url.split("?")[0]),
    );
    (hit ? reached : missing).push(label(entry));
  }
  return { total: entries.length, reached, missing };
}

/**
 * モニターの本物の(検査用の)合言葉の入り口に、攻撃が届いたか。合言葉が合ったときの返答 (200) の側に、
 * 攻撃の印のついた要求が何件届いたか。合言葉が違うときの返答 (404) だけでは、データを返す側を攻撃していない。
 */
export function monitorValidAttacks(
  records: readonly RequestRecord[],
  passphrase: string,
): { attacks: number; ok: number } {
  const path = `/api/monitor/${passphrase}`;
  const mine = records.filter(
    (record) => record.rule !== "" && record.url.split("?")[0] === path,
  );
  return {
    attacks: mine.length,
    ok: mine.filter((record) => record.status === 200).length,
  };
}
