// カバレッジの下限(テスト方針 段階 C)。合算(単体 + 結合)の数字が、下限を下回ったら失敗にする。
//
// 下限は、決めた日の数字の少し下(0.2〜0.5 ポイント)。目的は、数字が「下がったら分かる」こと。
// テストを足して数字が上がったら、下限も上げる(下げるときは、理由を PR に書く)。
//
// 2026-12-07 に決定(段階 B を閉じたときの合算の数字。コミット feb22f5):
//   全体        文 93.06% / 分岐 91.59% / 関数 88.77%  → 92.7 / 91.2 / 88.4
//   lib/domain  文 98.24% / 分岐 96.28% / 関数 98.97%  → 98 / 96 / 98.6(規則の中心なので、別に守る)
// (前は、2026-11-25 に決めた 92 / 91 / 87 と 98 / 96 / 98。)
// lib/server/queries には、下限を付けない(2026-12-07 に決定)。画面を通すテスト(e2e)は、このカバレッジに
// 入らないので、段階 D を終えても、ここの数字は上がらないため。

import type { MergedSummary } from "./merge";

export type Metric = "statements" | "branches" | "functions";

export const METRIC_LABEL: Record<Metric, string> = {
  statements: "文",
  branches: "分岐",
  functions: "関数",
};

export type Floor = {
  name: string;
  // 対象のファイルのパスの先頭。空なら、すべて。
  prefix: string;
  min: Record<Metric, number>;
};

export const FLOORS: readonly Floor[] = [
  {
    name: "全体",
    prefix: "",
    min: { statements: 92.7, branches: 91.2, functions: 88.4 },
  },
  {
    name: "lib/domain",
    prefix: "lib/domain/",
    min: { statements: 98, branches: 96, functions: 98.6 },
  },
];

const METRICS: readonly Metric[] = ["statements", "branches", "functions"];

export type AreaResult = {
  name: string;
  fileCount: number;
  counts: Record<Metric, { covered: number; total: number }>;
};

export function summarizeArea(
  merged: MergedSummary,
  name: string,
  prefix: string,
): AreaResult {
  const counts = {
    statements: { covered: 0, total: 0 },
    branches: { covered: 0, total: 0 },
    functions: { covered: 0, total: 0 },
  };
  let fileCount = 0;
  for (const [file, s] of Object.entries(merged.files)) {
    if (!file.startsWith(prefix)) continue;
    fileCount++;
    for (const m of METRICS) {
      counts[m].covered += s[m].covered;
      counts[m].total += s[m].total;
    }
  }
  return { name, fileCount, counts };
}

// 下回ったものの説明を返す。空なら、すべて満たしている。
// 比べるときは、小数の誤差を避けるため、整数だけで比べる。下限は小数第 2 位までを 100 倍した整数にして、
// covered * 10000 < (下限 × 100) * total。
export function checkFloors(
  merged: MergedSummary,
  floors: readonly Floor[] = FLOORS,
): string[] {
  const problems: string[] = [];
  for (const floor of floors) {
    const area = summarizeArea(merged, floor.name, floor.prefix);
    if (area.fileCount === 0) {
      // パスの変更などで対象が空になると、何も測らずに通ってしまう。それを防ぐ。
      problems.push(
        `${floor.name}: 対象のファイルが 0 件です(${floor.prefix || "すべて"} に一致するファイルがない)`,
      );
      continue;
    }
    for (const m of METRICS) {
      const { covered, total } = area.counts[m];
      // 分母が 0 の指標は、0 < 0 で偽になり、失敗にならない(別に飛ばす必要はない)。
      if (covered * 10000 < Math.round(floor.min[m] * 100) * total) {
        problems.push(
          `${floor.name}の${METRIC_LABEL[m]}が下限を下回っています: ${(Math.round((covered / total) * 10000) / 100).toFixed(2)}% (${covered}/${total}) < ${floor.min[m]}%`,
        );
      }
    }
  }
  return problems;
}
