// ZAP の JSON 報告を読んで、要約を CI の画面 (ジョブの要約と注記) に出す。
//
//   npx tsx scripts/zap/report.ts <報告の JSON> <見出し>

import { appendFileSync, readFileSync } from "node:fs";
import { E2E_BASE_URL } from "../../e2e/support/env";
import { annotation, findings, summaryLines } from "./summary";

const [file, title] = process.argv.slice(2);
if (!file || !title) {
  throw new Error("使い方: tsx scripts/zap/report.ts <報告の JSON> <見出し>");
}

const report: unknown = JSON.parse(readFileSync(file, "utf8"));
const lines = summaryLines(findings(report, E2E_BASE_URL));

console.log(annotation(`ZAP ${title}`, lines));
const summaryFile = process.env.GITHUB_STEP_SUMMARY;
if (summaryFile) {
  appendFileSync(
    summaryFile,
    `## ZAP ${title}\n\n\`\`\`\n${lines.join("\n")}\n\`\`\`\n`,
  );
}
