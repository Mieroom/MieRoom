import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_CASES } from "./index";
import type { TestCase } from "./schema";

// 台帳(tests/cases/*.cases.ts)と、結合テスト(tests/integration/*.it.ts)・画面を通すテスト(e2e/tests/*.e2e.ts)が、
// ずれていないか。結合テストは「結合」、画面を通すテストは「総合」のケースと、ID で結ぶ。
// 台帳に書いたのにテストがない、テストを足したのに台帳にない、を、CI の `npm test` で止める。
//
// 拾い方(制限): テスト名の先頭の ID は `it("T-APR-001 …")` の形から、ループで作る名前は
// `id: "T-APR-022"` の形から、文字列として拾う。1 つの名前に ID が複数あるとき(例: T-RSV-002/003)は、
// 先頭の 1 つだけ。台帳が扱う分野(台帳に 1 件でもある分野。いまは T-APR、T-IMP、T-BLK)のテストだけを調べる。
// 分野を広げるときは、その分野のケースを台帳に足す。足すまでは、その分野は調べない。

const CASES: readonly TestCase[] = ALL_CASES;
const INTEGRATION_DIR = path.join(process.cwd(), "tests", "integration");
const E2E_DIR = path.join(process.cwd(), "e2e", "tests");
/** 画面を通すテストで、ID をつけなくてよいファイル(仕組みの確認。台帳に載せない)。 */
const E2E_WITHOUT_ID = new Set(["smoke.e2e.ts"]);

const ID = "T-[A-Z]+-\\d{3}[a-z]?";
const FROM_TEST_NAME = new RegExp(
  `\\bit(?:\\.fails)?\\(\\s*[\`"'](${ID})(?![\\w])`,
  "g",
);
const FROM_TABLE = new RegExp(`\\bid:\\s*"(${ID})"`, "g");
/** 既知の不具合の印: it.fails("T-MST-001a [既知 #34] …")。it か it.fails か、ID、Issue の番号。 */
const MARKED = new RegExp(
  `\\b(it(?:\\.fails)?)\\(\\s*[\`"'](${ID})\\s*\\[既知 #(\\d+)\\]`,
  "g",
);
const area = (id: string) => id.replace(/-\d{3}[a-z]?$/, "");

function markedTests(): { fn: string; id: string; issue: number }[] {
  const found: { fn: string; id: string; issue: number }[] = [];
  for (const name of readdirSync(INTEGRATION_DIR)) {
    if (!name.endsWith(".it.ts")) continue;
    const source = readFileSync(path.join(INTEGRATION_DIR, name), "utf8");
    for (const match of source.matchAll(MARKED)) {
      found.push({ fn: match[1], id: match[2], issue: Number(match[3]) });
    }
  }
  return found;
}

/** 画面を通すテスト: test("T-SC-001 …") の形。describe の名前は見ない(各テストが、自分の ID を持つ)。 */
const E2E_TEST = /\btest\(\s*[`"']([^`"'$]*)/g;

function e2eTitles(): { file: string; title: string }[] {
  const found: { file: string; title: string }[] = [];
  for (const name of readdirSync(E2E_DIR)) {
    if (!name.endsWith(".e2e.ts")) continue;
    const source = readFileSync(path.join(E2E_DIR, name), "utf8");
    for (const match of source.matchAll(E2E_TEST)) {
      found.push({ file: name, title: match[1] });
    }
  }
  return found;
}

function idsInE2eTests(): Set<string> {
  const ids = new Set<string>();
  const start = new RegExp(`^(${ID})(?![\\w])`);
  for (const { title } of e2eTitles()) {
    const match = start.exec(title);
    if (match) ids.add(match[1]);
  }
  return ids;
}

function idsInIntegrationTests(): Set<string> {
  const ids = new Set<string>();
  for (const name of readdirSync(INTEGRATION_DIR)) {
    if (!name.endsWith(".it.ts")) continue;
    const source = readFileSync(path.join(INTEGRATION_DIR, name), "utf8");
    for (const pattern of [FROM_TEST_NAME, FROM_TABLE]) {
      for (const match of source.matchAll(pattern)) ids.add(match[1]);
    }
  }
  return ids;
}

describe("テストケース台帳と結合テストの照合", () => {
  const inTests = idsInIntegrationTests();
  const inE2e = idsInE2eTests();

  it("結合テストの名前から、ID を拾えている(拾い方の確認)", () => {
    expect(inTests.has("T-APR-001")).toBe(true); // it("T-APR-001 …") の形
    expect(inTests.has("T-APR-022")).toBe(true); // ループの表 id: "T-APR-022" の形
  });

  it("台帳の ID は、重複していない", () => {
    const ids = CASES.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("台帳の「結合」のケースは、どれも、結合テストの名前にある", () => {
    const missing = CASES.filter(
      (item) => item.kind === "結合" && !inTests.has(item.id),
    ).map((item) => item.id);
    expect(missing).toEqual([]);
  });

  it("台帳の「手動」のケースは、結合テストの名前にない(自動と手動を二重にしない)", () => {
    const doubled = CASES.filter(
      (item) => item.kind === "手動" && inTests.has(item.id),
    ).map((item) => item.id);
    expect(doubled).toEqual([]);
  });

  it("台帳の「総合」のケースは、どれも、画面を通すテスト(e2e)の名前にある", () => {
    const missing = CASES.filter(
      (item) => item.kind === "総合" && !inE2e.has(item.id),
    ).map((item) => item.id);
    expect(missing).toEqual([]);
  });

  it("画面を通すテスト(e2e)の ID は、どれも、台帳の「総合」にある", () => {
    const known = new Set(
      CASES.filter((item) => item.kind === "総合").map((item) => item.id),
    );
    const missing = [...inE2e].filter((id) => !known.has(id)).sort();
    expect(missing).toEqual([]);
  });

  it("画面を通すテスト(e2e)は、仕組みの確認(smoke)を除き、どれも、名前の先頭に ID がある", () => {
    const start = new RegExp(`^${ID}(?![\\w])`);
    const without = e2eTitles()
      .filter(({ file }) => !E2E_WITHOUT_ID.has(file))
      .filter(({ title }) => !start.test(title))
      .map(({ file, title }) => `${file}: ${title}`);
    expect(without).toEqual([]);
  });

  it("画面を通すテストの名前から、ID を拾えている(拾い方の確認)", () => {
    expect(inE2e.has("T-SC-001")).toBe(true); // test("T-SC-001 …") の形
    expect(inE2e.has("T-SC-010")).toBe(true); // test(`T-SC-010 ${label}: …`) の形
  });

  it("台帳の「結合」と「手動」のケースは、画面を通すテストの名前にない(種類を混ぜない)", () => {
    const mixed = CASES.filter(
      (item) => item.kind !== "総合" && inE2e.has(item.id),
    ).map((item) => item.id);
    expect(mixed).toEqual([]);
  });

  it("台帳が扱う分野の結合テストは、どれも、台帳にある", () => {
    const areas = new Set(CASES.map((item) => area(item.id)));
    const known = new Set(CASES.map((item) => item.id));
    const missing = [...inTests]
      .filter((id) => areas.has(area(id)) && !known.has(id))
      .sort();
    expect(missing).toEqual([]);
  });

  it("既知の不具合の印は、it.fails のテストにだけ付く(it に付けると、不具合のまま合格として見逃す)", () => {
    const wrong = markedTests()
      .filter((m) => m.fn !== "it.fails")
      .map((m) => m.id);
    expect(wrong).toEqual([]);
  });

  it("既知の不具合の印を、見本の文字列から拾えている(拾い方の確認。実際のテストに印があるかとは、別)", () => {
    const sample = `it.fails("T-MST-001a [既知 #34] 見本", async () => {});\n  it("T-MST-001b 印なし", () => {});`;
    const found = [...sample.matchAll(MARKED)].map((m) => [m[1], m[2], m[3]]);
    expect(found).toEqual([["it.fails", "T-MST-001a", "34"]]);
  });

  it("既知の不具合の印の Issue 番号は、台帳の同じケースの issues にある(印がなければ、0 件でよい)", () => {
    const marked = markedTests();
    const missing = marked
      .filter(
        (m) =>
          !CASES.find((item) => item.id === m.id)?.issues.includes(m.issue),
      )
      .map((m) => `${m.id} #${m.issue}`);
    expect(missing).toEqual([]);
  });
});
