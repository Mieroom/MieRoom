import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MESSAGES } from "@/lib/messages";
import { buildMasterData } from "@/lib/domain/master-csv";
import { addDays, weekdayOf } from "@/lib/domain/school-date";
import {
  checkTimetableImport,
  MAX_FILE_BYTES,
  MAX_TOTAL_BYTES,
  planWrite,
  unlockKey,
  type ImportContext,
  type ImportItem,
} from "@/lib/domain/timetable-import";
import {
  MAX_FILE_ROWS,
  parseTimetableFile,
  type ImportMasters,
} from "@/lib/domain/timetable-csv";
import { demoTexts } from "./support/master-source";

const HEAD =
  "クラス,日付,曜日,時限,開始,終了,科目,講師,教室,区分,当月の最終入力日,翌月の最終入力日,対象年月,ホームルーム教室";
const enc = (text: string) => new TextEncoder().encode(text);

const MASTERS: ImportMasters = {
  classes: [
    {
      name: "A1年",
      homeRoom: "A101",
      startYear: 2026,
      endYear: null,
      active: true,
    },
  ],
  subjects: [
    { name: "英語", active: true },
    { name: "旧教科", active: false },
  ],
  teachers: [
    { name: "岸本", active: true },
    { name: "石原", active: true },
    { name: "退職者", active: false },
  ],
  rooms: [
    { name: "A101", active: true },
    { name: "E101", active: true },
    { name: "旧教室", active: false },
  ],
};

const CONTEXT: ImportContext = {
  today: "2026-11-06",
  masters: MASTERS,
  unlocked: new Set(),
};

/** One row of the file; every column can be replaced by its heading. */
function row(
  date: string,
  over: Record<string, string> = {},
  month = "2026-11",
) {
  const end = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0))
    .toISOString()
    .slice(0, 10);
  const cells: Record<string, string> = {
    クラス: "A1年",
    日付: date,
    曜日: "月",
    時限: "1限",
    開始: "9:15",
    終了: "10:45",
    科目: "英語",
    講師: "岸本",
    教室: "A101",
    区分: "固定",
    当月の最終入力日: end,
    翌月の最終入力日: "",
    対象年月: month.replace("-", ""),
    ホームルーム教室: "A101",
    ...over,
  };
  return HEAD.split(",").map((h) => cells[h]);
}

function weekdays(month: string): string[] {
  const days: string[] = [];
  for (let d = `${month}-01`; d.startsWith(month); d = addDays(d, 1)) {
    if (weekdayOf(d) >= 1 && weekdayOf(d) <= 5) days.push(d);
  }
  return days;
}

const csv = (rows: string[][], head = HEAD) =>
  [head, ...rows.map((r) => r.join(","))].join("\r\n") + "\r\n";

/** A file that passes: a lesson on every weekday of the month. */
function goodRows(month = "2026-11", over: Record<string, string> = {}) {
  return weekdays(month).map((d) => row(d, over, month));
}

function check(
  files: Record<string, string | Uint8Array>,
  context: Partial<ImportContext> = {},
) {
  return checkTimetableImport(
    Object.entries(files).map(([name, content]) => ({
      name,
      bytes: typeof content === "string" ? enc(content) : content,
    })),
    { ...CONTEXT, ...context },
  );
}

function codes(result: ReturnType<typeof check>, level?: string) {
  return result.files
    .flatMap((f) => f.issues)
    .filter((i) => level === undefined || i.level === level)
    .map((i) => i.code);
}

const one = (text: string, context: Partial<ImportContext> = {}) =>
  check({ "a.csv": text }, context);

describe("デモの取込用CSV(60ファイル)", () => {
  const { data } = buildMasterData(demoTexts());
  const masters: ImportMasters = {
    classes: data!.classes.map((c) => ({
      ...c,
      startYear: 2026,
      endYear: null,
      active: true,
    })),
    subjects: data!.subjects.map((s) => ({ name: s.name, active: true })),
    teachers: data!.teachers.map((t) => ({
      name: t.displayName,
      active: true,
    })),
    rooms: data!.rooms.map((r) => ({ name: r.name, active: true })),
  };
  const root = join(process.cwd(), "demo-data", "timetable");
  const files = readdirSync(root).flatMap((month) =>
    readdirSync(join(root, month)).map((name) => ({
      name,
      bytes: new Uint8Array(readFileSync(join(root, month, name))),
    })),
  );

  it("60ファイルが、エラーなしで通る", () => {
    expect(files).toHaveLength(60);
    // 50 files at a time (S20). Two rounds.
    for (const part of [files.slice(0, 30), files.slice(30)]) {
      const result = checkTimetableImport(part, { ...CONTEXT, masters });
      const problems = result.files.flatMap((f) =>
        f.issues
          .filter((i) => i.level === "error")
          .map((i) => `${f.name}: ${i.message}`),
      );
      expect(problems).toEqual([]);
      expect(result.ok).toBe(true);
      expect(result.items).toHaveLength(part.length);
    }
  });

  it("授業と休み・行事の数が、ファイルの行と合う", () => {
    const sample = files.find(
      (f) => f.name === "大学併修1年_202611_取込用.csv",
    )!;
    const result = checkTimetableImport([sample], { ...CONTEXT, masters });
    const text = new TextDecoder().decode(sample.bytes);
    const kinds = text
      .split("\r\n")
      .slice(1)
      .map((l) => l.split(",")[9]);
    expect(result.files[0].lessonCount).toBe(
      kinds.filter((k) => k === "固定" || k === "教室未定").length,
    );
    expect(result.files[0].closureCount).toBe(
      kinds.filter((k) => k === "休み・行事").length,
    );
    expect(result.items[0].className).toBe("大学併修1年");
    expect(result.items[0].month).toBe("2026-11");
  });
});

describe("正しいファイル", () => {
  it("BOM があってもなくても読める。授業の中身を取り出す", () => {
    const text = csv([
      row("2026-11-02", { 講師: "岸本、石原" }),
      row("2026-11-03", {
        時限: "2限",
        開始: "11:00",
        終了: "12:30",
        講師: "",
        教室: "ー",
        区分: "教室未定",
      }),
      row("2026-11-04", {
        区分: "休み・行事",
        科目: "学園祭",
        開始: "",
        終了: "",
        講師: "",
        教室: "",
      }),
      ...weekdays("2026-11")
        .filter((d) => d > "2026-11-04")
        .map((d) => row(d)),
    ]);
    for (const content of [text, `﻿${text}`]) {
      const result = one(content);
      expect(codes(result)).toEqual([]);
      expect(result.ok).toBe(true);
      const [item] = result.items;
      expect(item.lessons[0]).toMatchObject({
        date: "2026-11-02",
        periodNo: 1,
        startMinutes: 555,
        endMinutes: 645,
        subject: "英語",
        teachers: ["岸本", "石原"],
        room: "A101",
      });
      expect(item.lessons[1]).toMatchObject({
        teachers: [],
        room: null,
        periodNo: 2,
      });
      expect(item.closures).toEqual([{ date: "2026-11-04", name: "学園祭" }]);
      expect(item.lastInputDate).toBe("2026-11-30");
    }
  });

  it("列の順序は問わず、余分な列は無視する", () => {
    const head = [...HEAD.split(",").reverse(), "メモ"].join(",");
    const rows = goodRows().map((r) => [...r.slice().reverse(), "メモの内容"]);
    const result = one(csv(rows, head));
    expect(codes(result, "error")).toEqual([]);
    expect(result.items[0].lessons).toHaveLength(rows.length);
  });

  it("前後の空白(全角も)と、全角数字の教室名を整える", () => {
    const padded = goodRows().map((r) => r.map((cell) => `　${cell}　`));
    expect(codes(one(csv(padded)), "error")).toEqual([]);
    const full = one(
      csv(
        goodRows("2026-11", { 教室: "E１０１", ホームルーム教室: "A１０１" }),
      ),
    );
    expect(codes(full, "error")).toEqual([]);
    expect(full.items[0].lessons[0].room).toBe("E101");
  });

  it("授業が1つもない月は、「授業なし」の1行で入れられる(平日の確認はしない)", () => {
    const result = one(
      csv([
        row("2026-11-01", {
          区分: "授業なし",
          時限: "",
          開始: "",
          終了: "",
          科目: "",
          講師: "",
          教室: "",
        }),
      ]),
    );
    expect(codes(result, "error")).toEqual([]);
    expect(result.items[0].lessons).toEqual([]);
  });

  it("翌月1〜11日の仮の時間割を読む。翌月の最終入力日まで平日を確かめる", () => {
    const next = ["2026-12-01", "2026-12-02", "2026-12-03"].map((d) =>
      row(d, { 翌月の最終入力日: "2026-12-03" }),
    );
    const rows = [
      ...goodRows("2026-11", { 翌月の最終入力日: "2026-12-03" }),
      ...next,
    ];
    const ok = one(csv(rows));
    expect(codes(ok, "error")).toEqual([]);
    expect(ok.items[0].nextLastInputDate).toBe("2026-12-03");
    expect(
      ok.items[0].lessons.filter((l) => l.date.startsWith("2026-12")),
    ).toHaveLength(3);
    // 12/3 is the last input day but 12/2 has nothing: ME412
    const gap = one(
      csv([
        ...goodRows("2026-11", { 翌月の最終入力日: "2026-12-03" }),
        row("2026-12-01", { 翌月の最終入力日: "2026-12-03" }),
        row("2026-12-03", { 翌月の最終入力日: "2026-12-03" }),
      ]),
    );
    expect(codes(gap, "error")).toEqual(["ME412"]);
    expect(gap.files[0].issues[0].message).toContain("12/2");
  });
});

describe("ファイルの読み取り (ME401〜ME403, ME414〜ME419)", () => {
  it("ME401: UTF-8 で読めない", () => {
    expect(
      codes(
        check({ "a.csv": new Uint8Array([0x83, 0x4e, 0xff, 0xfe]) }),
        "error",
      ),
    ).toEqual(["ME401"]);
  });

  it("ME401: NUL 文字が入っているファイルは、読めない。どの欄に入っていても、ファイル全体を断る(DB が NUL を受け付けず 500 になっていた)", () => {
    const nul = "\u0000";
    // 行事名・科目・教室・講師・日付のどこに入っても、同じ
    const variants: Record<string, string>[] = [
      { 科目: `文化${nul}の日`, 区分: "休み・行事" },
      { 科目: `プログラ${nul}ミング` },
      { 教室: `10${nul}1` },
      { 講師: `田${nul}村` },
    ];
    for (const over of variants) {
      expect(codes(one(csv(goodRows("2026-11", over))), "error")).toEqual([
        "ME401",
      ]);
    }
    // 欄の外 (見出しの行) でも、ファイル全体を断る
    expect(
      codes(one(csv(goodRows(), HEAD.replace("日付", `日${nul}付`))), "error"),
    ).toEqual(["ME401"]);
    // 比較: NUL を含まない同じファイルは、通る
    expect(codes(one(csv(goodRows())), "error")).toEqual([]);
  });

  it("ME402: 必要な列がない", () => {
    const result = one(
      csv(
        goodRows().map((r) => r.slice(0, 13)),
        HEAD.split(",").slice(0, 13).join(","),
      ),
    );
    expect(codes(result, "error")).toEqual(["ME402"]);
    expect(result.files[0].issues[0].message).toContain("ホームルーム教室");
  });

  it("ME403: 1つのファイルに複数のクラス・月・最終入力日", () => {
    const variants: Record<string, string>[] = [
      { クラス: "B1年" },
      { 対象年月: "202612" },
      { 当月の最終入力日: "2026-11-29" },
    ];
    for (const over of variants) {
      const rows = goodRows();
      rows[3] = row(rows[3][1], over);
      expect(codes(one(csv(rows)), "error"), JSON.stringify(over)).toContain(
        "ME403",
      );
    }
  });

  it("ME414: 日付・区分・時刻・月・最終入力日の形", () => {
    const bad = (over: Record<string, string>) => {
      const rows = goodRows();
      rows[0] = row(rows[0][1], over);
      return codes(one(csv(rows)), "error");
    };
    expect(bad({ 日付: "2026/11/02" })).toContain("ME414");
    expect(bad({ 日付: "2026-11-31" })).toContain("ME414");
    expect(bad({ 区分: "仮押さえ" })).toContain("ME414");
    expect(bad({ 開始: "9時15分" })).toContain("ME414");
    expect(bad({ 終了: "25:00" })).toContain("ME414");
    expect(bad({ 科目: "" })).toContain("ME414");
    expect(bad({ 教室: "ー" })).toContain("ME414"); // 固定 needs a room name
    expect(bad({ 区分: "教室未定" })).toContain("ME414"); // 教室未定 needs ー
    expect(
      bad({
        区分: "休み・行事",
        科目: "あ".repeat(21),
        開始: "",
        終了: "",
        講師: "",
        教室: "",
      }),
    ).toContain("ME414");
    const month = goodRows();
    expect(
      codes(
        one(
          csv(
            month.map((r) => {
              r[12] = "2026-11";
              return r;
            }),
          ),
        ),
        "error",
      ),
    ).toContain("ME414");
    expect(
      codes(
        one(
          csv(
            month.map((r) => {
              r[10] = "11/30";
              return r;
            }),
          ),
        ),
        "error",
      ),
    ).toContain("ME414");
    expect(
      codes(
        one(csv(goodRows("2026-11", { 翌月の最終入力日: "2026-12-20" }))),
        "error",
      ),
    ).toContain("ME414");
  });

  it("ME415: 同じ日・同じ開始時刻の授業が2つ", () => {
    const rows = goodRows();
    rows.push(row(rows[0][1], { 科目: "英語", 講師: "石原", 教室: "E101" }));
    expect(codes(one(csv(rows)), "error")).toContain("ME415");
  });

  it("ME416: 開始が終了と同じか後", () => {
    const rows = goodRows();
    rows[0] = row(rows[0][1], { 開始: "10:45", 終了: "9:15" });
    expect(codes(one(csv(rows)), "error")).toContain("ME416");
  });

  it("ME417: 対象月と翌月11日までの外", () => {
    for (const date of ["2026-10-30", "2026-12-12"]) {
      const rows = goodRows();
      rows.push(row(date));
      expect(codes(one(csv(rows)), "error"), date).toContain("ME417");
    }
  });

  it("ME418: 1,000行を超える。1ファイル1MBを超える。51ファイル。合計4MB", () => {
    const many = Array.from({ length: 1001 }, () => row("2026-11-02"));
    expect(codes(one(csv(many)), "error")).toEqual(["ME418"]);
    const big = check({ "big.csv": new Uint8Array(MAX_FILE_BYTES + 1) });
    expect(codes(big, "error")).toEqual(["ME418"]);
    const files: Record<string, string> = {};
    for (let i = 0; i < 51; i++) files[`f${i}.csv`] = csv(goodRows());
    expect(check(files).general.map((i) => i.code)).toEqual(["ME418"]);
    expect(check(files).ok).toBe(false);
    const half = new Uint8Array(MAX_FILE_BYTES - 1);
    expect(
      check({ a: half, b: half, c: half, d: half, e: half }).general.map(
        (i) => i.code,
      ),
    ).toEqual(["ME418"]);
  });

  it("メッセージが多いファイルは、30件までにして、残りは件数で示す(エラーは先)", () => {
    const rows = goodRows();
    for (let i = 0; i < 100; i++)
      rows.push(row("2026/11/02", { 日付: `2026/11/${i}` }));
    const result = one(csv(rows));
    const issues = result.files[0].issues;
    expect(result.files[0].verdict).toBe("error");
    expect(issues).toHaveLength(31);
    expect(issues[30]).toMatchObject({ level: "info", message: "…ほか70件" });
    expect(issues.slice(0, 30).every((i) => i.level === "error")).toBe(true);
  });

  it("ME419: 時限と合わない時刻", () => {
    const rows = goodRows();
    rows[0] = row(rows[0][1], { 開始: "9:30", 終了: "10:45" });
    expect(codes(one(csv(rows)), "error")).toContain("ME419");
    rows[0] = row(rows[0][1], { 開始: "9:15", 終了: "10:00" });
    expect(codes(one(csv(rows)), "error")).toContain("ME419");
  });
});

describe("マスタとの照合 (ME408〜ME413, MW401)", () => {
  it("ME409: クラス・教科・講師・教室がマスタにない(同じ名前は1回だけ)", () => {
    const rows = goodRows();
    rows[0] = row(rows[0][1], { 科目: "ない教科" });
    rows[1] = row(rows[1][1], { 講師: "いない先生" });
    rows[2] = row(rows[2][1], { 教室: "Z999" });
    rows[3] = row(rows[3][1], { 科目: "ない教科" });
    const result = one(csv(rows));
    expect(codes(result, "error")).toEqual(["ME409", "ME409", "ME409"]);
    const unknownClass = one(csv(goodRows("2026-11", { クラス: "Z9年" })));
    expect(codes(unknownClass, "error")).toContain("ME409");
  });

  it("MW401: 無効なマスタは警告だけ。取り込める", () => {
    const rows = goodRows();
    rows[0] = row(rows[0][1], {
      科目: "旧教科",
      講師: "退職者",
      教室: "旧教室",
    });
    const result = one(csv(rows));
    expect(codes(result, "warning")).toEqual(["MW401", "MW401", "MW401"]);
    expect(result.files[0].verdict).toBe("warning");
    expect(result.ok).toBe(true);
    const inactiveClass = one(csv(goodRows()), {
      masters: {
        ...MASTERS,
        classes: [{ ...MASTERS.classes[0], active: false }],
      },
    });
    expect(codes(inactiveClass, "warning")).toEqual(["MW401"]);
    expect(inactiveClass.ok).toBe(true);
  });

  it("ME410: ホームルーム教室がクラスマスタと違う", () => {
    expect(
      codes(
        one(csv(goodRows("2026-11", { ホームルーム教室: "E101" }))),
        "error",
      ),
    ).toEqual(["ME410"]);
  });

  it("ME411: 当月の最終入力日が月末ではない", () => {
    expect(
      codes(
        one(csv(goodRows("2026-11", { 当月の最終入力日: "2026-11-29" }))),
        "error",
      ),
    ).toEqual(["ME411"]);
  });

  it("ME412: 授業も名目もない平日。休み・行事の行があれば名目になる", () => {
    const rows = goodRows();
    const day = rows[5][1];
    const without = rows.filter((_, i) => i !== 5);
    const result = one(csv(without));
    expect(codes(result, "error")).toEqual(["ME412"]);
    expect(result.files[0].issues[0].message).toContain(
      `${+day.slice(5, 7)}/${+day.slice(8)}`,
    );
    const named = [
      ...without,
      row(day, {
        区分: "休み・行事",
        科目: "創立記念日",
        開始: "",
        終了: "",
        講師: "",
        教室: "",
      }),
    ];
    expect(codes(one(csv(named)), "error")).toEqual([]);
    // 10 days without anything: the list is cut
    const sparse = rows.slice(0, 5);
    expect(one(csv(sparse)).files[0].issues[0].message).toContain("ほか");
  });

  it("ME413: 外部講師", () => {
    const rows = goodRows();
    rows[0] = row(rows[0][1], { 講師: "外部講師" });
    expect(codes(one(csv(rows)), "error")).toEqual(["ME413"]);
  });
});

describe("月と、まとめて選んだファイル (ME404〜ME408)", () => {
  const nov = csv(goodRows());

  it("ME404: 同じクラス・同じ月が2つ", () => {
    const result = check({ "a.csv": nov, "b.csv": nov });
    expect(
      result.files.map((f) =>
        f.issues.filter((i) => i.level === "error").map((i) => i.code),
      ),
    ).toEqual([["ME404"], ["ME404"]]);
    expect(result.ok).toBe(false);
    expect(result.items).toEqual([]);
  });

  it("ME405: 過去の月", () => {
    expect(codes(one(nov, { today: "2026-12-10" }), "error")).toEqual([
      "ME405",
    ]);
  });

  it("ME405: 文言に、ファイルの年と月が入る", () => {
    const issue = one(nov, { today: "2026-12-10" }).files[0].issues.find(
      (i) => i.code === "ME405",
    );
    expect(issue?.message).toBe(MESSAGES.ME405(2026, 11));
    expect(issue?.message).not.toContain("NaN");
  });

  it("ME406: 新しい年度の月(3月中は4月の分を取り込めない)", () => {
    const april = csv(goodRows("2027-04"));
    expect(codes(one(april, { today: "2027-03-15" }), "error")).toEqual([
      "ME406",
    ]);
    expect(codes(one(april, { today: "2027-04-01" }), "error")).toEqual([]);
    expect(codes(one(april, { today: "2027-03-31" }), "error")).toEqual([
      "ME406",
    ]);
  });

  it("ME407: 26日の0時から当月は締め。例外解除したクラス×月は通る。翌月は締めない", () => {
    expect(codes(one(nov, { today: "2026-11-25" }), "error")).toEqual([]);
    expect(codes(one(nov, { today: "2026-11-26" }), "error")).toEqual([
      "ME407",
    ]);
    const unlocked = new Set([unlockKey("A1年", "2026-11")]);
    expect(codes(one(nov, { today: "2026-11-30", unlocked }), "error")).toEqual(
      [],
    );
    expect(
      codes(one(csv(goodRows("2026-12")), { today: "2026-11-30" }), "error"),
    ).toEqual([]);
  });

  it("ME408: その月の年度にクラスが存在しない", () => {
    const ended: ImportMasters = {
      ...MASTERS,
      classes: [{ ...MASTERS.classes[0], endYear: 2025 }],
    };
    expect(codes(one(nov, { masters: ended }), "error")).toEqual(["ME408"]);
    const starts2027: ImportMasters = {
      ...MASTERS,
      classes: [{ ...MASTERS.classes[0], startYear: 2027 }],
    };
    expect(codes(one(nov, { masters: starts2027 }), "error")).toEqual([
      "ME408",
    ]);
  });

  it("エラーのファイルが1つでもあれば、取り込めない(items は空)", () => {
    const result = check({
      "ok.csv": nov,
      "ng.csv": csv(goodRows("2026-12", { 当月の最終入力日: "2026-12-30" })),
    });
    expect(result.ok).toBe(false);
    expect(result.items).toEqual([]);
    expect(result.files.map((f) => f.verdict)).toEqual(["ok", "error"]);
    expect(check({}).ok).toBe(false);
  });
});

describe("3月のファイル (R3-4)", () => {
  it("4月の行は読み飛ばす(確認もしない)。お知らせ(MI401)を出す", () => {
    const rows = [
      ...goodRows("2027-03", { 翌月の最終入力日: "2027-04-05" }),
      row(
        "2027-04-01",
        { 翌月の最終入力日: "2027-04-05", 科目: "ない教科" },
        "2027-03",
      ),
      row(
        "2027-04-02",
        { 翌月の最終入力日: "2027-04-05", 開始: "9時" },
        "2027-03",
      ),
    ];
    const result = one(csv(rows), { today: "2027-03-10" });
    expect(codes(result, "error")).toEqual([]);
    expect(codes(result, "info")).toEqual(["MI401"]);
    expect(
      result.items[0].lessons.every((l) => l.date.startsWith("2027-03")),
    ).toBe(true);
    expect(result.items[0].nextLastInputDate).toBeNull();
    expect(result.items[0].skippedRows).toBe(2);
  });
});

describe("planWrite: 書き込みの計画 (R3-2, R3-6, R3-10)", () => {
  const lesson = (date: string) => ({
    date,
    startMinutes: 555,
    endMinutes: 645,
    periodNo: 1 as const,
    subject: "英語",
    teachers: [],
    room: null,
  });
  const item: ImportItem = {
    className: "A1年",
    month: "2026-11",
    lastInputDate: "2026-11-30",
    nextLastInputDate: "2026-12-03",
    lessons: [lesson("2026-11-02"), lesson("2026-12-01")],
    closures: [
      { date: "2026-11-23", name: "勤労感謝の日" },
      { date: "2026-12-02", name: "校内行事" },
    ],
    skippedRows: 0,
  };

  it("その月と、(翌月のファイルがなければ)翌月1〜11日を入れ替える。翌月の仮の行も保存する", () => {
    const plan = planWrite(item, {
      nextMonthImported: false,
      schoolClosures: [],
    });
    expect(plan.replace).toEqual([
      { from: "2026-11-01", to: "2026-11-30" },
      { from: "2026-12-01", to: "2026-12-11" },
    ]);
    expect(plan.lessons.map((l) => l.date)).toEqual([
      "2026-11-02",
      "2026-12-01",
    ]);
    expect(plan.closures).toHaveLength(2);
    expect(plan.status).toEqual({
      month: "2026-11",
      lastInputDate: "2026-11-30",
      nextLastInputDate: "2026-12-03",
    });
  });

  it("翌月のファイルが取り込み済みなら、翌月には触らない(R3-6)", () => {
    const plan = planWrite(item, {
      nextMonthImported: true,
      schoolClosures: [],
    });
    expect(plan.replace).toEqual([{ from: "2026-11-01", to: "2026-11-30" }]);
    expect(plan.lessons.map((l) => l.date)).toEqual(["2026-11-02"]);
    expect(plan.closures.map((c) => c.date)).toEqual(["2026-11-23"]);
  });

  it("3月のファイルは、4月に触らない", () => {
    const march: ImportItem = {
      ...item,
      month: "2027-03",
      lastInputDate: "2027-03-31",
      nextLastInputDate: null,
      lessons: [lesson("2027-03-01")],
      closures: [],
    };
    const plan = planWrite(march, {
      nextMonthImported: false,
      schoolClosures: [],
    });
    expect(plan.replace).toEqual([{ from: "2027-03-01", to: "2027-03-31" }]);
  });

  it("全校の休み・行事と、同じ日付・同じ名称なら保存しない。名称が違えば、そのクラスの行事にする", () => {
    const plan = planWrite(item, {
      nextMonthImported: false,
      schoolClosures: [
        {
          startDate: "2026-11-22",
          endDate: "2026-11-24",
          name: "勤労感謝の日",
        },
        { startDate: "2026-12-02", endDate: null, name: "学園祭" },
      ],
    });
    expect(plan.closures).toEqual([{ date: "2026-12-02", name: "校内行事" }]);
  });
});

// 段階 F (変異テスト) で、検出できなかった境目を足す (2026-12-09)。

describe("planWrite: 入れ替える範囲の端と、全校の休みの端 (R3-6, R3-10)", () => {
  const lesson = (date: string) => ({
    date,
    startMinutes: 555,
    endMinutes: 645,
    periodNo: 1 as const,
    subject: "英語",
    teachers: [],
    room: null,
  });
  const dates = [
    "2026-10-31",
    "2026-11-01",
    "2026-11-30",
    "2026-12-01",
    "2026-12-11",
    "2026-12-12",
  ];
  const item: ImportItem = {
    className: "A1年",
    month: "2026-11",
    lastInputDate: "2026-11-30",
    nextLastInputDate: null,
    lessons: dates.map(lesson),
    closures: dates.map((date) => ({ date, name: "行事" })),
    skippedRows: 0,
  };

  it("範囲の最初の日と最後の日は保存する。範囲の前の日と後の日は保存しない(授業も休み・行事も)", () => {
    const plan = planWrite(item, {
      nextMonthImported: false,
      schoolClosures: [],
    });
    const kept = ["2026-11-01", "2026-11-30", "2026-12-01", "2026-12-11"];
    expect(plan.lessons.map((l) => l.date)).toEqual(kept);
    expect(plan.closures.map((c) => c.date)).toEqual(kept);
  });

  it("翌月のファイルがあれば、その月の最初の日と最後の日だけ。翌月の1日は保存しない", () => {
    const plan = planWrite(item, {
      nextMonthImported: true,
      schoolClosures: [],
    });
    const kept = ["2026-11-01", "2026-11-30"];
    expect(plan.lessons.map((l) => l.date)).toEqual(kept);
    expect(plan.closures.map((c) => c.date)).toEqual(kept);
  });

  it("全校の休みと同じ名称は、全校の休みの最初の日と最後の日も保存しない。前の日と後の日は保存する", () => {
    const named = (date: string, name = "勤労感謝の日") => ({ date, name });
    const plan = planWrite(
      {
        ...item,
        lessons: [],
        closures: [
          named("2026-11-19"),
          named("2026-11-20"),
          named("2026-11-22"),
          named("2026-11-24"),
          named("2026-11-25"),
          named("2026-11-22", "別の行事"),
        ],
      },
      {
        nextMonthImported: false,
        schoolClosures: [
          {
            startDate: "2026-11-20",
            endDate: "2026-11-24",
            name: "勤労感謝の日",
          },
        ],
      },
    );
    expect(plan.closures).toEqual([
      named("2026-11-19"),
      named("2026-11-25"),
      named("2026-11-22", "別の行事"),
    ]);
  });

  it("全校の休みの終わりの日がないときは、その1日だけ", () => {
    const named = (date: string) => ({ date, name: "学園祭" });
    const plan = planWrite(
      {
        ...item,
        lessons: [],
        closures: [
          named("2026-11-22"),
          named("2026-11-23"),
          named("2026-11-24"),
        ],
      },
      {
        nextMonthImported: false,
        schoolClosures: [
          { startDate: "2026-11-23", endDate: null, name: "学園祭" },
        ],
      },
    );
    expect(plan.closures).toEqual([named("2026-11-22"), named("2026-11-24")]);
  });
});

describe("確認の結果: 取り込めるかどうかと、取り込む中身 (段階 F)", () => {
  /** n classes, each with one good file of November. */
  const manyClasses = (n: number) => {
    const names = Array.from({ length: n }, (_, i) => `C${i}年`);
    const masters: ImportMasters = {
      ...MASTERS,
      classes: names.map((name) => ({
        name,
        homeRoom: "A101",
        startYear: 2026,
        endYear: null,
        active: true,
      })),
    };
    const files = Object.fromEntries(
      names.map((name) => [
        `${name}.csv`,
        csv(goodRows("2026-11", { クラス: name })),
      ]),
    );
    return { masters, files };
  };

  it("問題のないファイルは、確認の結果が ok で、取り込む中身が入る", () => {
    const result = check({ "a.csv": csv(goodRows()) });
    expect(result.files[0].verdict).toBe("ok");
    expect(result.general).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].className).toBe("A1年");
  });

  it("ファイルが50個ちょうどなら取り込める。51個なら、ファイルごとは ok でも、取り込めず、中身は空", () => {
    const fifty = manyClasses(50);
    const okResult = check(fifty.files, { masters: fifty.masters });
    expect(okResult.general).toEqual([]);
    expect(okResult.ok).toBe(true);
    expect(okResult.items).toHaveLength(50);

    const fiftyOne = manyClasses(51);
    const result = check(fiftyOne.files, { masters: fiftyOne.masters });
    expect(result.general.map((i) => i.code)).toEqual(["ME418"]);
    expect(result.files.every((f) => f.verdict === "ok")).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.items).toEqual([]);
  });

  it("1ファイルちょうど1MB、合計ちょうど4MBは、大きすぎない。合計が1バイトでも超えると、全体のエラー", () => {
    expect(4 * MAX_FILE_BYTES).toBe(MAX_TOTAL_BYTES);
    const exact = new Uint8Array(MAX_FILE_BYTES);
    const four = check({ a: exact, b: exact, c: exact, d: exact });
    expect(four.general).toEqual([]);
    expect(codes(four)).not.toContain("ME418");
    const over = check({
      a: exact,
      b: exact,
      c: exact,
      d: exact,
      e: new Uint8Array(1),
    });
    expect(over.general.map((i) => i.code)).toEqual(["ME418"]);
  });

  it("メッセージがちょうど30件なら、残りの件数の行は付けない。31件なら「ほか1件」", () => {
    const withBad = (count: number) => {
      const rows = goodRows();
      for (let i = 0; i < count; i++) {
        rows.push(row("2026/11/02", { 日付: `2026/11/${i}` }));
      }
      return one(csv(rows)).files[0].issues;
    };
    const thirty = withBad(30);
    expect(thirty).toHaveLength(30);
    expect(thirty.every((i) => i.level === "error")).toBe(true);
    const thirtyOne = withBad(31);
    expect(thirtyOne).toHaveLength(31);
    expect(thirtyOne[30]).toMatchObject({ level: "info", message: "…ほか1件" });
  });

  it("警告が先に出ても、一覧の最初の30件はエラー(エラーが一覧から消えない)", () => {
    const rows = goodRows();
    rows[0] = row(rows[0][1], { 科目: "旧教科" }); // 警告 MW401 が、先に出る
    for (let i = 0; i < 35; i++) {
      rows.push(row("2026/11/02", { 日付: `2026/11/${i}` }));
    }
    const issues = one(csv(rows)).files[0].issues;
    expect(issues).toHaveLength(31);
    expect(issues.slice(0, 30).every((i) => i.level === "error")).toBe(true);
  });

  it("読めないファイルでも、止まらずに確認の結果を返す(クラス・月のどちらかが読めない場合も)", () => {
    const head = HEAD + "\r\n";
    const line = (over: Record<string, string>) =>
      csv([row("2026-11-02", over)]).slice(HEAD.length + 2);
    const files = {
      "でたらめ.csv": "でたらめ",
      "月なし.csv": head + line({ 対象年月: "" }),
      "クラスなし.csv": head + line({ クラス: "" }),
    };
    for (const [name, content] of Object.entries(files)) {
      const result = check({ [name]: content });
      expect(result.files[0].verdict, name).toBe("error");
      expect(result.ok, name).toBe(false);
    }
    expect(check({ "a.csv": files["月なし.csv"] }).files[0]).toMatchObject({
      className: "A1年",
      month: null,
    });
    expect(check({ "a.csv": files["クラスなし.csv"] }).files[0]).toMatchObject({
      className: null,
      month: "2026-11",
    });
  });

  it("ME404: クラスか月が読めないファイルどうしを、同じクラス・同じ月とは見なさない", () => {
    const head = HEAD + "\r\n";
    const line = (over: Record<string, string>) =>
      csv([row("2026-11-02", over)]).slice(HEAD.length + 2);
    for (const content of [
      "でたらめ",
      head + line({ 対象年月: "" }),
      head + line({ クラス: "" }),
    ]) {
      const result = check({ "a.csv": content, "b.csv": content });
      expect(codes(result)).not.toContain("ME404");
    }
  });

  it("ME404: 重なったファイルの名前を、両方の文言に入れる", () => {
    const nov = csv(goodRows());
    const message = check({ "a.csv": nov, "b.csv": nov }).files[0].issues.find(
      (i) => i.code === "ME404",
    )!.message;
    expect(message).toContain("a.csv");
    expect(message).toContain("b.csv");
  });

  it("お知らせ(情報)だけのファイルは、警告ではなく ok", () => {
    const rows = [
      ...goodRows("2027-03", { 翌月の最終入力日: "2027-04-05" }),
      row("2027-04-01", { 翌月の最終入力日: "2027-04-05" }, "2027-03"),
    ];
    const result = one(csv(rows), { today: "2027-03-10" });
    expect(codes(result)).toEqual(["MI401"]);
    expect(result.files[0].verdict).toBe("ok");
    expect(result.ok).toBe(true);
  });

  it("クラスが読めないファイルには、月の判定(過去・締め・まだ先)のエラーを付けない", () => {
    const noClass =
      HEAD +
      "\r\n" +
      csv([row("2026-11-02", { クラス: "" })]).slice(HEAD.length + 2);
    const nov = (today: string) => check({ "a.csv": noClass }, { today });
    expect(codes(nov("2026-11-06"))).toEqual(["ME414"]);
    expect(codes(nov("2026-11-26"))).toEqual(["ME414"]); // 締め (ME407) を付けない
    expect(codes(nov("2026-12-10"))).toEqual(["ME414"]); // 過去 (ME405) を付けない
    expect(codes(nov("2026-09-01"))).toEqual(["ME414"]); // まだ先 (ME406) を付けない
  });

  describe("ME408: クラスの年度の範囲 (外部設計書 R3-3)", () => {
    const klass = (
      name: string,
      startYear: number,
      endYear: number | null,
    ) => ({ name, homeRoom: "A101", startYear, endYear, active: true });
    const withClasses = (...classes: ImportMasters["classes"]) => ({
      masters: { ...MASTERS, classes },
    });
    const nov = (name: string) => csv(goodRows("2026-11", { クラス: name }));

    it("ファイルのクラスの年度で判定する(先頭のクラスではない)", () => {
      // 先頭は終了済みのクラス。A1年は続いている。
      expect(
        codes(
          one(
            nov("A1年"),
            withClasses(klass("B1年", 2020, 2025), klass("A1年", 2026, null)),
          ),
          "error",
        ),
      ).toEqual([]);
      // 先頭は続いているクラス。B1年は終了済み。
      expect(
        codes(
          one(
            nov("B1年"),
            withClasses(klass("A1年", 2026, null), klass("B1年", 2020, 2025)),
          ),
          "error",
        ),
      ).toEqual(["ME408"]);
    });

    it("終了年度の最後の月(年度の3月)は通り、次の年度の4月は通らない", () => {
      const ended = withClasses(klass("A1年", 2026, 2026));
      expect(codes(one(nov("A1年"), ended), "error")).toEqual([]);
      const march = csv(
        goodRows("2027-03", { 翌月の最終入力日: "2027-04-05" }),
      );
      expect(
        codes(one(march, { ...ended, today: "2027-03-01" }), "error"),
      ).toEqual([]);
      const april = csv(goodRows("2027-04"));
      expect(
        codes(one(april, { ...ended, today: "2027-04-01" }), "error"),
      ).toEqual(["ME408"]);
    });

    it("開始年度の4月から通り、その前の3月は通らない", () => {
      const starts = withClasses(klass("A1年", 2027, null));
      const march = csv(
        goodRows("2027-03", { 翌月の最終入力日: "2027-04-05" }),
      );
      expect(
        codes(one(march, { ...starts, today: "2027-03-01" }), "error"),
      ).toEqual(["ME408"]);
      const april = csv(goodRows("2027-04"));
      expect(
        codes(one(april, { ...starts, today: "2027-04-01" }), "error"),
      ).toEqual([]);
    });
  });
});

describe("CSV の読み込み: 検出できなかった境目 (段階 F)", () => {
  const parse = (rows: string[][], masters: ImportMasters = MASTERS) =>
    parseTimetableFile(enc(csv(rows)), masters);
  type Parsed = ReturnType<typeof parse>;
  // 1 行だけ壊した表では、その日が空になって ME412 も付く。ここでは見ない。
  const core = (p: Parsed) => errs(p).filter((c) => c !== "ME412");
  const errs = (p: Parsed) =>
    p.issues.filter((i) => i.level === "error").map((i) => i.code);
  /** goodRows の最初の行だけを、変える。 */
  const withFirst = (over: Record<string, string>, month = "2026-11") => {
    const rows = goodRows(month);
    rows[0] = row(rows[0][1], over, month);
    return rows;
  };

  it("時刻は、時 0〜23 と 分 00〜59 の形だけ。前後に文字がついたもの・桁が違うものは、読めない(ME414)", () => {
    for (const bad of [
      "24:00",
      "9:60",
      "99:99",
      "x9:15",
      "9:15x",
      "915",
      "9:5",
    ]) {
      expect(errs(parse(withFirst({ 開始: bad }))), `開始 ${bad}`).toContain(
        "ME414",
      );
      expect(errs(parse(withFirst({ 終了: bad }))), `終了 ${bad}`).toContain(
        "ME414",
      );
    }
    // 時は 1 桁でも 2 桁でもよい
    expect(errs(parse(withFirst({ 開始: "09:15" })))).toEqual([]);
  });

  it("引用符が閉じていないファイルは、文字として読めない(ME401)。何も取り出さない", () => {
    const result = parseTimetableFile(enc(HEAD + '\r\n"abc'), MASTERS);
    expect(errs(result)).toEqual(["ME401"]);
    expect(result.parsed).toBeNull();
  });

  it("行番号は、見出しを 1 行目として数える。空行も 1 行に数える", () => {
    const rows = goodRows();
    rows[2] = row(rows[2][1], { 区分: "でたらめ" });
    const issue = parse(rows).issues.find((i) => i.code === "ME414");
    expect(issue?.line).toBe(4);
    const lines = csv(goodRows()).split("\r\n");
    lines.splice(3, 0, ""); // 見出し + 2 行の後に、空行
    lines[4] = row("2026-11-04", { 区分: "でたらめ" }).join(",");
    const result = parseTimetableFile(enc(lines.join("\r\n")), MASTERS);
    expect(result.issues.find((i) => i.code === "ME414")?.line).toBe(5);
  });

  it("ちょうど 1,000 行までは、多すぎにならない", () => {
    const rows = Array.from({ length: MAX_FILE_ROWS }, () => row("2026-11-02"));
    expect(errs(parse(rows))).not.toContain("ME418");
  });

  it("ME403: 翌月の最終入力日が、行によって違う", () => {
    const rows = goodRows();
    rows[0] = row(rows[0][1], { 翌月の最終入力日: "2026-12-03" });
    rows[1] = row(rows[1][1], { 翌月の最終入力日: "2026-12-04" });
    expect(errs(parse(rows))).toContain("ME403");
  });

  it("見出しだけで、データの行がない(ME414)。止まらない", () => {
    const result = parseTimetableFile(enc(HEAD + "\r\n"), MASTERS);
    expect(errs(result)).toEqual(["ME414"]);
    expect(result.issues[0].line).toBe(2);
    expect(result.parsed).toBeNull();
  });

  it("対象年月は、6 桁の数字で、月が 01〜12 のときだけ。ほかは月を読めない(ME414)", () => {
    for (const bad of [
      "202613",
      "202600",
      "20261",
      "2026110",
      "x202611",
      "202611x",
      "2026-11",
    ]) {
      const result = parse(withFirst({ 対象年月: bad }));
      expect(result.month, bad).toBeNull();
      expect(errs(result), bad).toContain("ME414");
    }
    expect(parse(goodRows("2026-12")).month).toBe("2026-12");
    expect(parse(goodRows("2026-01")).month).toBe("2026-01");
  });

  it("当月の最終入力日: 日付として読めなければ ME414、読めても月末でなければ ME411", () => {
    for (const bad of ["abc", "2026-11-3", "2026/11/30"]) {
      const codes = errs(parse(goodRows("2026-11", { 当月の最終入力日: bad })));
      expect(codes, bad).toContain("ME414");
      expect(codes, bad).not.toContain("ME411");
    }
    const codes = errs(
      parse(goodRows("2026-11", { 当月の最終入力日: "2026-11-29" })),
    );
    expect(codes).toContain("ME411");
    expect(codes).not.toContain("ME414");
  });

  it("翌月の最終入力日は、翌月の 1 日から 11 日まで。形が違うものは ME414", () => {
    const codesFor = (value: string) =>
      errs(parse(goodRows("2026-11", { 翌月の最終入力日: value })));
    for (const ok of ["2026-12-01", "2026-12-11"]) {
      expect(codesFor(ok), ok).not.toContain("ME414");
    }
    for (const bad of ["2026-11-30", "2026-12-12", "2026-12-1", "abc"]) {
      expect(codesFor(bad), bad).toContain("ME414");
    }
  });

  it("MW401: 無効なマスタは、同じ名前を何度使っても、警告は 1 回", () => {
    const rows = goodRows();
    for (const i of [0, 1, 2]) {
      rows[i] = row(rows[i][1], {
        科目: "旧教科",
        講師: "退職者",
        教室: "旧教室",
      });
    }
    const warnings = parse(rows).issues.filter((i) => i.code === "MW401");
    expect(warnings).toHaveLength(3); // 教科・講師・教室 が 1 回ずつ
  });

  it("3月のファイル: 4月 11 日までは読み飛ばし、4月 12 日からは範囲外(ME417)", () => {
    const march = (date: string) => [
      ...goodRows("2027-03", { 翌月の最終入力日: "2027-04-05" }),
      row(date, { 翌月の最終入力日: "2027-04-05" }, "2027-03"),
    ];
    const skipped = parse(march("2027-04-11"));
    expect(errs(skipped)).toEqual([]);
    expect(skipped.parsed?.skippedRows).toBe(1);
    expect(
      skipped.parsed?.lessons.every((l) => l.date.startsWith("2027-03")),
    ).toBe(true);
    const outside = parse(march("2027-04-12"));
    expect(errs(outside)).toEqual(["ME417"]);
    expect(outside.issues.find((i) => i.code === "ME417")?.line).toBe(
      goodRows("2027-03").length + 2,
    );
  });

  it("休み・行事の名前: 空はだめ(ME414)。20 文字までは通り、21 文字はだめ", () => {
    const closure = (name: string) =>
      withFirst({
        区分: "休み・行事",
        科目: name,
        開始: "",
        終了: "",
        講師: "",
        教室: "",
      });
    const ok = parse(closure("あ".repeat(20)));
    expect(errs(ok)).toEqual([]);
    expect(ok.parsed?.closures).toEqual([
      { date: "2026-11-02", name: "あ".repeat(20) },
    ]);
    expect(core(parse(closure("あ".repeat(21))))).toEqual(["ME414"]);
    expect(core(parse(closure("")))).toEqual(["ME414"]);
  });

  it("終了が開始と同じか前なら ME416(ME419 ではない)", () => {
    for (const [start, end] of [
      ["9:15", "9:15"],
      ["10:45", "9:15"],
    ]) {
      expect(core(parse(withFirst({ 開始: start, 終了: end })))).toEqual([
        "ME416",
      ]);
    }
  });

  it("開始が読めない行どうしを、同じ日の同じ時刻とは見なさない(ME415 を付けない)", () => {
    const rows = goodRows();
    rows[0] = row(rows[0][1], { 開始: "x" });
    rows.push(row(rows[0][1], { 開始: "y", 時限: "2限" }));
    const codes = core(parse(rows));
    expect(codes).toEqual(["ME414", "ME414"]);
  });

  it("同じ講師を何度書いても、1 人として保存する", () => {
    const result = parse(withFirst({ 講師: "岸本、岸本、石原、岸本" }));
    expect(errs(result)).toEqual([]);
    expect(result.parsed?.lessons[0].teachers).toEqual(["岸本", "石原"]);
  });

  it("固定の授業で教室が空なら、教室の欄の誤り(ME414)。マスタにない教室(ME409)ではない", () => {
    const codes = errs(parse(withFirst({ 教室: "" })));
    expect(codes).toContain("ME414");
    expect(codes).not.toContain("ME409");
  });

  it("エラーが 1 つでもあれば、取り込む中身(parsed)は返さない。クラスと月は返す", () => {
    const result = parse(withFirst({ 開始: "9:30" }));
    expect(errs(result)).toContain("ME419");
    expect(result.parsed).toBeNull();
    expect(result.className).toBe("A1年");
    expect(result.month).toBe("2026-11");
  });

  describe("ME412: 授業も休み・行事もない平日 (R3-8)", () => {
    const issueText = (rows: string[][]) =>
      parse(rows).issues.find((i) => i.code === "ME412")?.message;

    it("翌月の最終入力日の当日まで確かめる(その日が空なら、エラー)", () => {
      const rows = [
        ...goodRows("2026-11", { 翌月の最終入力日: "2026-12-03" }),
        row("2026-12-01", { 翌月の最終入力日: "2026-12-03" }),
        row("2026-12-02", { 翌月の最終入力日: "2026-12-03" }),
      ];
      const text = issueText(rows);
      expect(text).toBe(MESSAGES.ME412("12/3"));
    });

    it("金曜日も確かめる。土日は確かめない", () => {
      const rows = goodRows().filter((r) => r[1] !== "2026-11-06"); // 金
      expect(issueText(rows)).toBe(MESSAGES.ME412("11/6"));
      expect(issueText(goodRows())).toBeUndefined(); // 土日の行がなくても、エラーにならない
    });

    it("空の日は 8 日まで書き、9 日以上は「ほか○日」にする", () => {
      const days = goodRows().map((r) => r[1]);
      const shown = (count: number) =>
        days
          .slice(0, count)
          .map((d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`)
          .join("、");
      const without = (count: number) =>
        goodRows().filter((r) => !days.slice(0, count).includes(r[1]));
      expect(issueText(without(8))).toBe(MESSAGES.ME412(shown(8)));
      expect(issueText(without(9))).toBe(
        MESSAGES.ME412(`${shown(8)}、ほか1日`),
      );
      expect(issueText(without(12))).toBe(
        MESSAGES.ME412(`${shown(8)}、ほか4日`),
      );
    });
  });
});

describe("CSV の読み込み: 対象年月と空白の扱い (変異テストで見逃した所)", () => {
  const parse = (rows: string[][], head = HEAD) =>
    parseTimetableFile(enc(csv(rows, head)), MASTERS);
  const errs = (p: ReturnType<typeof parse>) =>
    p.issues.filter((i) => i.level === "error").map((i) => i.code);
  const withMonth = (value: string) => {
    const rows = goodRows();
    return rows.map((r) => row(r[1], { 対象年月: value }));
  };

  it("対象年月は、ちょうど 6 桁の数字だけ。桁が違うもの・前後に文字がついたものは、読めない(ME414)", () => {
    for (const bad of ["20261", "2026110", "x202611", "202611x", "2026-11"]) {
      const result = parse(withMonth(bad));
      expect(errs(result), `対象年月 ${bad}`).toContain("ME414");
      // 前後に文字がついた値を、年月として読んでしまわない(月が決まらない)
      expect(result.month, `対象年月 ${bad}`).toBeNull();
    }
    const good = parse(withMonth("202611"));
    expect(errs(good)).toEqual([]);
    expect(good.month).toBe("2026-11");
  });

  it("対象年月の月は 01〜12 だけ(00 と 13 は読めない)", () => {
    for (const bad of ["202600", "202613"]) {
      expect(errs(parse(withMonth(bad))), `対象年月 ${bad}`).toContain("ME414");
    }
    for (const good of ["202601", "202612"]) {
      const rows = goodRows("2026-01").map((r) =>
        row(r[1], { 対象年月: good }, "2026-01"),
      );
      expect(errs(parse(rows)), `対象年月 ${good}`).not.toContain("ME414");
    }
  });

  it("値の途中にある全角スペースは、半角スペース 1 つとして読む(取り除かない)", () => {
    const rows = goodRows().map((r) => row(r[1], { 科目: "英　語" }));
    const result = parse(rows);
    const issue = result.issues.find((i) => i.message.includes("英"));
    expect(issue?.message).toContain("英 語");
    expect(issue?.message).not.toContain("英語");
  });

  it("見出しと値の前後にある全角スペース・改行なしスペースは、取り除いて読む", () => {
    const head = HEAD.split(",")
      .map((h) => (h === "科目" ? " 科目　" : h))
      .join(",");
    const rows = goodRows().map((r) => row(r[1], { 科目: " 英語　" }));
    const result = parse(rows, head);
    expect(errs(result)).toEqual([]);
    expect(result.parsed?.lessons[0].subject).toBe("英語");
  });
});
