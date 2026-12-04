import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { MESSAGES } from "@/lib/messages";
import { testDb, closeDatabase, resetDatabase } from "./support/db";
import { USERS, seedBase, type TestRole } from "./support/fixtures";

// 時間割の取り込み (T-IMP) 第 3 回: ファイルの中身のエラーを、入り口(取り込む)から確かめる
// (テスト設計書 4-5 の T-IMP-009・010・015〜019・021・028)。CSV の形そのものの検査は単体テスト
// (tests/timetable-import.test.ts)にある。ここでは、エラーのときに、入り口が 400 でなく
// 「取り込めない」と返し(kind が invalid)、DB に何も書かないことを確かめる。
// 基準の「いま」は 2026-11-10(火)10:00 JST。期待値は、外部設計書(規則 R3-8、R3-10、メッセージ ME411〜ME419)から書いた。

vi.mock("server-only", () => ({}));
type TestUser = { id: string; name: string; role: TestRole };
const session = vi.hoisted(() => ({ user: null as null | TestUser }));
vi.mock("@/lib/server/session", async () => {
  const { hasRole } = await import("./support/session");
  return { getCurrentUser: async () => session.user, hasRole };
});
vi.mock("@/lib/server/db", async () => {
  const { testDb } = await import("./support/db");
  return { getDb: () => testDb() };
});

import { POST as apply } from "@/app/(main)/admin/import/apply/route";
import {
  CLOSURES,
  EMPTY,
  FIRST_LESSON_LINE,
  counts,
  csvFile,
  issueOf,
  monthRows,
  upload,
  type ApplyBody,
  type Cells,
} from "./support/timetable-csv";

const runApply = async (rows: Cells[]) => {
  const response = await apply(
    await upload("/admin/import/apply", [csvFile("a.csv", rows)]),
  );
  return { response, body: (await response.json()) as ApplyBody };
};

/** 1 行目の授業だけを、書き換える。 */
const first = (rows: Cells[], over: Cells): Cells[] => [
  { ...rows[0], ...over },
  ...rows.slice(1),
];

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-10T10:00:00+09:00"));
  await resetDatabase();
  await seedBase();
  await testDb().subject.create({ data: { name: "プログラミング" } });
  session.user = USERS.admin;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await closeDatabase();
});

/** エラーになり、何も取り込まれない(授業・月の状況・休み・行事が 0 件のまま)。 */
async function expectRejected(
  rows: Cells[],
  code: string,
  message: string,
  line: number | null,
) {
  const { response, body } = await runApply(rows);
  expect(response.status).toBe(200);
  expect(body.kind).toBe("invalid");
  expect(body.view.ok).toBe(false);
  const file = body.view.files[0];
  expect(file.verdict).toBe("error");
  expect(issueOf(file, code)).toMatchObject({ level: "error", line, message });
  expect(await counts()).toEqual(EMPTY);
}

describe("取り込み時の入力の確認(R3-8)", () => {
  it("T-IMP-009 当月の最終入力日が月末でなければ ME411。取り込まれない", async () => {
    const rows = monthRows({ closures: CLOSURES }).map((row) => ({
      ...row,
      当月の最終入力日: "2026-11-27",
    }));
    await expectRejected(rows, "ME411", MESSAGES.ME411("11/27"), null);
  });

  it("T-IMP-010 授業も名目もない平日があれば ME412(日付の一覧)。取り込まれない", async () => {
    // 11/4(水)の行を抜く(授業も休み・行事もない平日になる)
    const rows = monthRows({ closures: CLOSURES }).filter(
      (row) => row["日付"] !== "2026-11-04",
    );
    await expectRejected(rows, "ME412", MESSAGES.ME412("11/4"), null);
  });
});

describe("ファイルの中身のエラー(ME413〜ME419)", () => {
  const rows = () => monthRows({ closures: CLOSURES });

  it("T-IMP-015 講師が「外部講師」なら ME413。取り込まれない", async () => {
    await expectRejected(
      first(rows(), { 講師: "外部講師" }),
      "ME413",
      MESSAGES.ME413(FIRST_LESSON_LINE),
      FIRST_LESSON_LINE,
    );
  });

  it("T-IMP-016 日付や時刻の形が正しくなければ ME414(行・列・値つき)。取り込まれない", async () => {
    await expectRejected(
      first(rows(), { 日付: "2026/11/02" }),
      "ME414",
      MESSAGES.ME414(FIRST_LESSON_LINE, "日付", "2026/11/02"),
      FIRST_LESSON_LINE,
    );
    await expectRejected(
      first(rows(), { 開始: "9時15分" }),
      "ME414",
      MESSAGES.ME414(FIRST_LESSON_LINE, "開始", "9時15分"),
      FIRST_LESSON_LINE,
    );
  });

  it("T-IMP-017 同じ日・同じ開始時刻の授業が 2 つあれば ME415。取り込まれない", async () => {
    const [head, ...rest] = rows();
    const duplicated = [head, { ...head }, ...rest];
    await expectRejected(
      duplicated,
      "ME415",
      MESSAGES.ME415(FIRST_LESSON_LINE + 1),
      FIRST_LESSON_LINE + 1,
    );
  });

  it("T-IMP-018 開始が終了より後なら ME416。取り込まれない", async () => {
    await expectRejected(
      first(rows(), { 開始: "10:45", 終了: "9:15" }),
      "ME416",
      MESSAGES.ME416(FIRST_LESSON_LINE),
      FIRST_LESSON_LINE,
    );
  });

  it("T-IMP-019 日付が、対象月と翌月 11 日の範囲の外なら ME417。取り込まれない", async () => {
    const all = rows();
    const outside = { ...all[0], 日付: "2026-12-20", 曜日: "日" };
    await expectRejected(
      [...all, outside],
      "ME417",
      MESSAGES.ME417(all.length + FIRST_LESSON_LINE),
      all.length + FIRST_LESSON_LINE,
    );
  });

  it("T-IMP-021 授業の時刻が時限と合わなければ ME419。取り込まれない", async () => {
    await expectRejected(
      first(rows(), { 開始: "9:20" }),
      "ME419",
      MESSAGES.ME419(FIRST_LESSON_LINE),
      FIRST_LESSON_LINE,
    );
  });
});

describe("休み・行事の重複(R3-10)", () => {
  it("T-IMP-028 全校の行と同じ日付・同じ名称は保存しない。名称が違えば、そのクラスだけの行事として保存する", async () => {
    // 全校の休み・行事(seedBase): 11/12〜13 学園祭、11/23 勤労感謝の日。
    const { body } = await runApply(
      monthRows({
        closures: {
          "2026-11-03": "文化の日", // 全校にない → 保存する
          "2026-11-12": "学園祭準備", // 日付は全校の期間内だが、名称が違う → 保存する
          "2026-11-13": "学園祭", // 同じ日付・同じ名称 → 保存しない
          "2026-11-23": "勤労感謝の日", // 同じ日付・同じ名称 → 保存しない
        },
      }),
    );
    expect(body.kind).toBe("imported");
    const saved = await testDb().closure.findMany({
      where: { source: "TOOL" },
      select: { name: true },
      orderBy: { name: "asc" },
    });
    expect(saved.map((row) => row.name).sort()).toEqual(
      ["学園祭準備", "文化の日"].sort(),
    );
    // 全校の行(システム)は、そのまま 3 件
    expect(await testDb().closure.count({ where: { source: "SYSTEM" } })).toBe(
      3,
    );
  });
});
