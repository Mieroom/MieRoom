import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// ZAP の規則ファイル (テスト方針 段階 E)。うっかり守りを外したり、ZAP が読めない形にしたりするのを防ぐ。
// ZAP は、# で始まる行のほかは「番号<TAB>扱い<TAB>名前」の 3 つに分けて読む (空の行も入れない)。

const lines = readFileSync(".zap/baseline.conf", "utf8")
  .replaceAll("\r\n", "\n")
  .replace(/\n$/, "")
  .split("\n");
const rules = lines
  .filter((line) => !line.startsWith("#"))
  .map((line) => line.split("\t"));
const idsOf = (action: string) =>
  rules.filter((r) => r[1] === action).map((r) => r[0]);

describe("ZAP の規則ファイル", () => {
  it("どの行も、ZAP が読める形。番号は重ならない", () => {
    for (const rule of rules) {
      expect(rule, rule.join(" ")).toHaveLength(3);
      expect(rule[0]).toMatch(/^\d+$/);
      expect(["FAIL", "IGNORE", "INFO", "WARN"]).toContain(rule[1]);
    }
    expect(new Set(rules.map((r) => r[0])).size).toBe(rules.length);
  });

  it("大事な守りは FAIL。外すときは、このテストも変える", () => {
    const required = [
      ["3", "10010", "10011", "10017", "10020", "10021", "10023", "10024"],
      ["10037", "10038", "10040", "10054", "10062", "10098", "10105"],
      ["90022", "90033"],
    ].flat();
    expect(idsOf("FAIL")).toEqual(expect.arrayContaining(required));
  });

  it("無視するのは、理由を書いた 1 つだけ(CSRF トークン)", () => {
    expect(idsOf("IGNORE")).toEqual(["10202"]);
  });
});
