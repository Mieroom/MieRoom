import { describe, expect, it } from "vitest";
import { annotation, findings, summaryLines } from "@/scripts/zap/summary";

// ZAP の報告の要約 (テスト方針 段階 E)。公開のリポジトリに出すので、「出さないもの」も確かめる。

const ORIGIN = "http://localhost:3200";
const alert = (
  pluginid: string,
  riskcode: string,
  uris: string[],
  extra: object = {},
) => ({
  pluginid,
  alert: `規則 ${pluginid}`,
  riskcode,
  instances: uris.map((uri) => ({ uri, ...extra })),
});
const report = (alerts: unknown[], name = ORIGIN) => ({
  site: [{ "@name": name, alerts }],
});

describe("ZAP の要約", () => {
  it("重い順に並べ、件数と、パスの例(重なりを除いて 3 つまで)を出す", () => {
    const list = findings(
      report([
        alert("10027", "0", [`${ORIGIN}/a`]),
        alert("10038", "2", [
          `${ORIGIN}/a`,
          `${ORIGIN}/a`,
          `${ORIGIN}/b`,
          `${ORIGIN}/c`,
          `${ORIGIN}/d`,
        ]),
      ]),
      ORIGIN,
    );
    expect(summaryLines(list)).toEqual([
      "[中] 10038 規則 10038 (5 件) /a /b /c",
      "[情報] 10027 規則 10027 (1 件) /a",
    ]);
  });

  it("問い合わせの文字列と、応答の中身は、出さない", () => {
    const list = findings(
      report([
        alert("1", "1", [`${ORIGIN}/x?token=SECRET-QUERY#SECRET-HASH`], {
          evidence: "SECRET-EVIDENCE",
        }),
      ]),
      ORIGIN,
    );
    const text = summaryLines(list).join("\n");
    expect(text).toContain("/x");
    expect(text).not.toContain("SECRET");
  });

  it("説明文は、決めた規則(CSP)だけ出す。改行はつぶし、長いものは切る", () => {
    const info = (otherinfo: string) => ({ otherinfo });
    const [csp, other] = summaryLines(
      findings(
        report([
          alert(
            "10055",
            "2",
            [`${ORIGIN}/a`],
            info(`img-src
font-src ${"x".repeat(400)}`),
          ),
          alert("10031", "0", [`${ORIGIN}/b`], info("SECRET-VALUE")),
        ]),
        ORIGIN,
      ),
    );
    expect(csp).toContain("/a / img-src font-src x");
    expect(csp.split(" / ")[1]).toHaveLength(300);
    expect(other).not.toContain("SECRET");
  });

  it("対象の結果がない報告は、指摘 0 件にせず、失敗にする", () => {
    expect(() => findings({ site: [] }, ORIGIN)).toThrow("結果がありません");
    expect(() => findings(report([], "https://example.com"), ORIGIN)).toThrow(
      "結果がありません",
    );
    expect(() => findings({}, ORIGIN)).toThrow();
  });

  it("対象の結果があって指摘がなければ、「指摘はありません」", () => {
    expect(summaryLines(findings(report([]), ORIGIN))).toEqual([
      "指摘はありません",
    ]);
  });

  it("注記は 1 行にする(改行と % を置き換え、別の命令を差し込めない)", () => {
    const text = annotation("t", ["a 100%", "::error::x\r\ny"]);
    expect(text).toBe("::notice title=t::a 100%25%0A::error::x%0D%0Ay");
    expect(text).not.toContain("\n");
  });
});
