// ZAP の報告 (JSON) を、短い要約にする。公開のリポジトリなので、出すのは、規則の番号・名前・重さ・件数と、
// パスの例だけ。応答の中身 (evidence)、問い合わせの文字列、cookie は、出さない。
//
// 検査が空振りしていないことも、ここで確かめる: 対象のサイトの結果がなければ、失敗にする
// (指摘が 0 件に見えて、実は何も検査していない、を防ぐ)。

import { z } from "zod";

const alertSchema = z.object({
  pluginid: z.string(),
  alert: z.string(),
  riskcode: z.string(),
  instances: z
    .array(z.object({ uri: z.string(), otherinfo: z.string().optional() }))
    .default([]),
});

const reportSchema = z.object({
  site: z.array(
    z.object({ "@name": z.string(), alerts: z.array(alertSchema) }),
  ),
});

const RISK = ["情報", "低", "中", "高"] as const;
const MAX_PATHS = 3;
// ZAP の説明文 (どの CSP の指令か、など) を出してよい規則。ほかの規則の説明文には、送った値などが入ることがある。
const DETAIL_RULES = new Set(["10055"]);
const MAX_DETAIL = 300;

export type Finding = {
  id: string;
  name: string;
  risk: number;
  count: number;
  paths: string[];
  detail: string;
};

/** 対象 (origin) の指摘を、重い順に返す。対象の結果がなければ、例外。 */
export function findings(report: unknown, origin: string): Finding[] {
  const sites = reportSchema
    .parse(report)
    .site.filter((site) => site["@name"] === origin);
  if (sites.length === 0) {
    throw new Error(`ZAP の報告に、対象 ${origin} の結果がありません`);
  }
  return sites
    .flatMap((site) => site.alerts)
    .map((alert) => ({
      id: alert.pluginid,
      name: alert.alert,
      risk: Number(alert.riskcode),
      count: alert.instances.length,
      paths: [
        ...new Set(alert.instances.map((i) => new URL(i.uri).pathname)),
      ].slice(0, MAX_PATHS),
      detail: DETAIL_RULES.has(alert.pluginid)
        ? (alert.instances[0]?.otherinfo ?? "")
            .replace(/\s+/g, " ")
            .slice(0, MAX_DETAIL)
        : "",
    }))
    .sort((a, b) => b.risk - a.risk || a.id.localeCompare(b.id));
}

export function summaryLines(list: Finding[]): string[] {
  if (list.length === 0) return ["指摘はありません"];
  return list.map(
    (f) =>
      `[${RISK[f.risk] ?? "不明"}] ${f.id} ${f.name} (${f.count} 件) ${f.paths.join(" ")}${f.detail ? ` / ${f.detail}` : ""}`,
  );
}

/** GitHub Actions の注記 1 つにまとめる (注記は、1 つの手順で 10 件までなので、分けない)。 */
export function annotation(title: string, lines: string[]): string {
  const escape = (text: string) =>
    text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
  return `::notice title=${escape(title)}::${escape(lines.join("\n"))}`;
}
