import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  fiscalYearOfDate,
  formatMonth,
  formatDate,
  formatLongDate,
  isSchoolDate,
  monthOf,
  monthDates,
  schoolDateTimeText,
  schoolMinutes,
  schoolToday,
  WEEKDAY_NAMES,
  weekdayOf,
} from "@/lib/domain/school-date";

// The tests run in UTC (vitest.config.mts), so these also prove the answers do not
// depend on the server's own time zone.
describe("schoolToday / schoolMinutes", () => {
  it("日本時間の日付を返す(UTCではまだ前の日でも)", () => {
    expect(schoolToday(new Date("2026-11-04T14:59:59Z"))).toBe("2026-11-04");
    expect(schoolToday(new Date("2026-11-04T15:00:00Z"))).toBe("2026-11-05");
  });

  it("年またぎ", () => {
    expect(schoolToday(new Date("2026-12-31T15:00:00Z"))).toBe("2027-01-01");
  });

  it("日本時間の0時からの分を返す", () => {
    expect(schoolMinutes(new Date("2026-11-05T00:15:00Z"))).toBe(9 * 60 + 15);
  });
});

describe("isSchoolDate", () => {
  it("実在する日付だけを通す", () => {
    expect(isSchoolDate("2026-11-05")).toBe(true);
    expect(isSchoolDate("2028-02-29")).toBe(true);
    expect(isSchoolDate("2026-02-30")).toBe(false);
    expect(isSchoolDate("2026/11/05")).toBe(false);
    expect(isSchoolDate("2026-11-5")).toBe(false);
    expect(isSchoolDate(undefined)).toBe(false);
  });
});

describe("日付の計算", () => {
  it("月・年をまたいで足し引きできる", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2027-01", -1)).toBe("2026-12");
  });

  it("曜日(0 = 日曜)と、曜日の名前", () => {
    expect(weekdayOf("2026-11-05")).toBe(4); // 木曜
    expect(weekdayOf("2026-11-08")).toBe(0); // 日曜
    expect(weekdayOf("2026-11-07")).toBe(6); // 土曜
    expect([...WEEKDAY_NAMES]).toEqual([
      "日",
      "月",
      "火",
      "水",
      "木",
      "金",
      "土",
    ]);
    expect(WEEKDAY_NAMES[weekdayOf("2026-11-05")]).toBe("木");
  });

  it("月の日付: 月の 1 日から末日まで、順に。前後の月の日は入れない", () => {
    const november = monthDates("2026-11");
    expect(november).toHaveLength(30);
    expect(november[0]).toBe("2026-11-01");
    expect(november.at(-1)).toBe("2026-11-30");
    expect(monthDates("2026-12").at(-1)).toBe("2026-12-31");
    expect(monthDates("2027-01")[0]).toBe("2027-01-01"); // 年をまたぐ月の始まり
  });

  it("月の日付: 30 日・31 日・うるう年の 2 月・うるう年でない 2 月", () => {
    expect(monthDates("2026-04")).toHaveLength(30);
    expect(monthDates("2026-05")).toHaveLength(31);
    expect(monthDates("2028-02")).toHaveLength(29);
    expect(monthDates("2027-02")).toHaveLength(28);
    expect(monthDates("2027-02").at(-1)).toBe("2027-02-28");
  });

  it("月の日付: 全部がその月で、1 日ずつ増える", () => {
    for (const month of ["2026-11", "2027-03", "2027-12"]) {
      const dates = monthDates(month);
      expect(
        dates.every((date) => monthOf(date) === month),
        month,
      ).toBe(true);
      expect(
        dates.every((date, i) => i === 0 || date === addDays(dates[i - 1], 1)),
        month,
      ).toBe(true);
    }
  });
});

describe("fiscalYearOfDate (R2-2)", () => {
  it("4月からが新しい年度", () => {
    expect(fiscalYearOfDate("2027-03-31")).toBe(2026);
    expect(fiscalYearOfDate("2027-04-01")).toBe(2027);
  });
});

describe("表示の形式 (6-1)", () => {
  it("今年の日付は年を省く", () => {
    expect(formatDate("2026-11-20", "2026-11-05")).toBe("11/20(金)");
    expect(formatDate("2027-01-04", "2026-11-05")).toBe("2027/1/4(月)");
  });

  it("年つき", () => {
    expect(formatLongDate("2026-11-20")).toBe("2026/11/20(金)");
  });
});

describe("日付の入力の形と、月・日時の表示", () => {
  it("日付の形が違う値は、例外を出さずに断る", () => {
    for (const value of [["2026-11-05"], "x2026-11-05", "2026-11-05x"]) {
      expect(isSchoolDate(value), String(value)).toBe(false);
    }
  });

  it("月の取り出しと表示、日時の表示は日本時間", () => {
    expect(monthOf("2026-11-05")).toBe("2026-11");
    expect(formatMonth("2026-04")).toBe("2026年4月");
    expect(schoolDateTimeText(new Date("2026-11-04T15:05:00Z"))).toBe(
      "11/5 0:05",
    );
  });
});
