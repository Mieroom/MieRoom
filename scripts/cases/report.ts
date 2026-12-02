// 台帳と、1 回の実行の結果から、報告書(CSV)を作る(npm run cases:report)。
//
//   npm run cases:report                         種類(suite)ごとの、いちばん新しい結果のファイルを合わせる
//                                                (結合は integration、総合は e2e。ケースごとに、結果のある実行の行を使う)
//   npm run cases:report -- <結果のファイル名>   選んだ結果のファイル(tests/cases/results/ の中)
//
// 台帳の全ケースが 1 行ずつ。結果がないケース(手動、まだ実行していないもの)は「未実施」。
// 出力は tests/cases/reports/ (Git には入れない)。

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ALL_CASES } from "../../tests/cases/index";
import { buildRows, runFileSchema, summarize, toCsv } from "./lib";

const ROOT = process.cwd();
const RESULTS_DIR = path.join(ROOT, "tests", "cases", "results");
const REPORTS_DIR = path.join(ROOT, "tests", "cases", "reports");

/** 種類(suite)ごとに、いちばん新しい結果のファイル(ファイル名は、日時の昇順に並んでいる前提)。 */
function latestPerSuite<T extends { run: { run: { suite: string } } }>(
  loaded: T[],
): T[] {
  const bySuite = new Map<string, T>();
  for (const item of loaded) bySuite.set(item.run.run.suite, item);
  return [...bySuite.values()].reverse();
}

function main() {
  const wanted = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
  const files = readdirSync(RESULTS_DIR)
    .filter((name) => name.endsWith(".json"))
    .sort();
  if (files.length === 0) {
    throw new Error(
      "結果のファイルがありません。先に cases:collect を実行してください",
    );
  }
  if (wanted && !files.includes(path.basename(wanted)))
    throw new Error(`結果のファイルが見つかりません: ${path.basename(wanted)}`);

  const load = (file: string) => ({
    file,
    run: runFileSchema.parse(
      JSON.parse(readFileSync(path.join(RESULTS_DIR, file), "utf8")),
    ),
  });
  // 選んだファイル 1 つ、または、種類ごとに、いちばん新しいもの(新しい順)。
  const runs = wanted
    ? [load(path.basename(wanted))]
    : latestPerSuite(files.map(load));
  const rows = ALL_CASES.map(
    (item) =>
      buildRows(
        [item],
        runs.find((r) => r.run.results.some((x) => x.id === item.id))?.run ??
          null,
      )[0],
  );
  const count = { 合格: 0, 失敗: 0, スキップ: 0, 既知の不具合: 0, 未実施: 0 };
  for (const item of ALL_CASES) {
    const one = summarize(
      [item],
      runs.find((r) => r.run.results.some((x) => x.id === item.id))?.run ??
        null,
    );
    for (const key of Object.keys(count) as (keyof typeof count)[])
      count[key] += one[key];
  }

  const name = runs.length === 1 ? runs[0].file : files[files.length - 1];
  mkdirSync(REPORTS_DIR, { recursive: true });
  const target = path.join(REPORTS_DIR, name.replace(/\.json$/, ".csv"));
  writeFileSync(target, toCsv(rows), "utf8");

  console.log(`作成: ${path.relative(ROOT, target)}`);
  for (const { file, run } of runs) {
    console.log(
      `結果のファイル: ${file}(${run.run.suite}。実行 ${run.run.at}、コミット ${run.run.commit}${run.run.dirty ? "・コミット前の変更あり" : ""})`,
    );
  }
  console.log(
    `台帳 ${ALL_CASES.length} 件: 合格 ${count.合格}、失敗 ${count.失敗}、既知の不具合 ${count.既知の不具合}、スキップ ${count.スキップ}、未実施 ${count.未実施}`,
  );
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
