import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  buildMasterData,
  MASTER_FILES,
  MASTER_HEADERS,
  type MasterData,
  type MasterFileKey,
  type MasterFileTexts,
} from "@/lib/domain/master-csv";
import {
  buildExport,
  masterExportRange,
  type ExportSource,
} from "@/lib/domain/master-export";
import {
  buildMasterZip,
  masterZipAsciiName,
  masterZipName,
} from "@/lib/domain/master-zip";
import { MESSAGES } from "@/lib/messages";
import { excelToolProblems, parseCsv } from "./support/excel-tool";
import { demoSource, demoTexts } from "./support/master-source";

const KEYS = Object.keys(MASTER_FILES) as MasterFileKey[];

function changed(edit: (source: ExportSource) => void): ExportSource {
  const source = structuredClone(demoSource());
  edit(source);
  return source;
}

const textsOf = (files: { key: MasterFileKey; content: string }[]) =>
  Object.fromEntries(files.map((f) => [f.key, f.content])) as MasterFileTexts;

const errorsOf = (source: ExportSource) =>
  buildExport(source).issues.filter((i) => i.level === "error");

const sorted = <T>(rows: T[]) => rows.map((r) => JSON.stringify(r)).sort();

describe("buildExport: 実際の形のマスタ(デモデータ)", () => {
  const result = buildExport(demoSource());

  it("確認に引っかからず、8つのファイルを作る", () => {
    expect(result.issues).toEqual([]);
    expect(result.files?.map((f) => f.name)).toEqual(
      KEYS.map((key) => MASTER_FILES[key]),
    );
  });

  it("書き出したものを読み直すと、元のデータと同じ(並びは問わない)", () => {
    const { data: original } = buildMasterData(demoTexts());
    const { data, issues } = buildMasterData(textsOf(result.files!));
    expect(issues).toEqual([]);
    for (const key of Object.keys(original!) as (keyof MasterData)[]) {
      expect(sorted(data![key] as unknown[]), key).toEqual(
        sorted(original![key] as unknown[]),
      );
    }
  });

  it("ツールの取り込み(ImportMasters と、そのあとの入力チェック)に通る", () => {
    expect(
      excelToolProblems(
        result.files!.map((f) => ({ name: f.name, text: f.content })),
      ),
    ).toEqual([]);
  });

  it("書式: BOM付き UTF-8、CRLF、見出しは仕様の順", () => {
    for (const file of result.files!) {
      expect(file.content.charCodeAt(0), file.name).toBe(0xfeff);
      expect(file.content.endsWith("\r\n"), file.name).toBe(true);
      expect(
        file.content.replaceAll("\r\n", "").includes("\n"),
        file.name,
      ).toBe(false);
      expect(parseCsv(file.content.slice(1))[0], file.name).toEqual(
        MASTER_HEADERS[file.key],
      );
      expect(parseCsv(file.content.slice(1)).length - 1, file.name).toBe(
        file.rows,
      );
    }
  });

  it("並びは名前の順(教室は数字の大きさ順)、紐づけはクラス・教科の順", () => {
    const rooms = parseCsv(
      result.files!.find((f) => f.key === "rooms")!.content.slice(1),
    )
      .slice(1)
      .map((r) => r[0]);
    expect(rooms).toEqual(
      [...rooms].sort((a, b) => a.localeCompare(b, "ja", { numeric: true })),
    );
    const links = parseCsv(
      result.files!.find((f) => f.key === "subjectTeachers")!.content.slice(1),
    ).slice(1);
    const classes = links.map((r) => r[0]);
    expect(classes).toEqual(
      [...classes].sort((a, b) => a.localeCompare(b, "ja", { numeric: true })),
    );
  });
});

describe("buildExport: 値の書き方", () => {
  it("講師なしは「各担当」、教室未定は「ー」、1日だけの休みは終了日を空にする", () => {
    const source = changed((s) => {
      s.classes[0].teachers[0].teacherName = null;
      s.classes[0].rooms[0].roomName = null;
      s.closures = [
        {
          startDate: "2026-11-03",
          endDate: null,
          name: "文化の日",
          className: null,
        },
        {
          startDate: "2026-11-23",
          endDate: "2026-11-23",
          name: "勤労感謝の日",
          className: null,
        },
        {
          startDate: "2026-12-28",
          endDate: "2027-01-04",
          name: "冬休み",
          className: s.classes[0].name,
        },
      ];
    });
    const files = buildExport(source).files!;
    const text = (key: MasterFileKey) =>
      files.find((f) => f.key === key)!.content;
    expect(text("subjectTeachers")).toContain(",各担当\r\n");
    expect(text("subjectRooms")).toContain(",ー\r\n");
    const closures = parseCsv(text("closures").slice(1)).slice(1);
    expect(closures).toEqual([
      ["2026-11-03", "", "文化の日", ""],
      ["2026-11-23", "", "勤労感謝の日", ""],
      ["2026-12-28", "2027-01-04", "冬休み", source.classes[0].name],
    ]);
  });

  it('「,」や「"」を含む欄は、囲んで書く。読み直しても同じ', () => {
    const source = changed((s) => {
      s.rooms[0].note = 'A,B "C"';
    });
    const result = buildExport(source);
    const content = result.files!.find((f) => f.key === "rooms")!.content;
    expect(content).toContain('"A,B ""C"""');
    const { data } = buildMasterData(textsOf(result.files!));
    expect(data!.rooms.find((r) => r.name === source.rooms[0].name)!.note).toBe(
      'A,B "C"',
    );
    expect(
      excelToolProblems(
        result.files!.map((f) => ({ name: f.name, text: f.content })),
      ),
    ).toEqual([]);
  });

  it("有効でないマスタは出さない。無効な講師は、紐づけに残っていなければ出ない", () => {
    const source = changed((s) => {
      s.teachers.push({ displayName: "退職者", active: false });
      s.subjects.push({ name: "廃止教科", active: false });
      s.rooms.push({
        name: "999",
        building: null,
        kind: "FREE",
        note: null,
        active: false,
      });
    });
    const result = buildExport(source);
    expect(result.issues).toEqual([]);
    const all = result.files!.map((f) => f.content).join("");
    expect(all).not.toContain("退職者");
    expect(all).not.toContain("廃止教科");
    expect(all).not.toContain("999");
  });

  it("書き出す範囲に入らないクラスの休み・行事は、何も言わずに外す", () => {
    const source = changed((s) => {
      s.closures.push({
        startDate: "2026-11-30",
        endDate: null,
        name: "終わったクラスの行事",
        className: "もうないクラス",
      });
    });
    const result = buildExport(source);
    expect(result.issues).toEqual([]);
    expect(result.files!.map((f) => f.content).join("")).not.toContain(
      "終わったクラスの行事",
    );
  });
});

describe("buildExport: 書き出し前の確認 (R5-6)", () => {
  it("1: ホームルーム教室が無効(または、教室マスタにない)", () => {
    const room = (s: ExportSource) =>
      s.rooms.find((r) => r.name === s.classes[0].homeRoom)!;
    const inactive = changed((s) => {
      room(s).active = false;
    });
    expect(errorsOf(inactive).map((i) => i.check)).toContain(1);
    const missing = changed((s) => {
      s.classes[0].homeRoom = "ない教室";
    });
    expect(errorsOf(missing).map((i) => i.check)).toContain(1);
    expect(buildExport(inactive).files).toBeNull();
  });

  it("2: 同じ年度のクラスで、ホームルーム教室が重なる", () => {
    const source = changed((s) => {
      s.classes[1].homeRoom = s.classes[0].homeRoom;
    });
    const errors = errorsOf(source).filter((i) => i.check === 2);
    expect(errors).toHaveLength(1);
    expect(errors[0].target).toContain(source.classes[0].name);
    expect(errors[0].target).toContain(source.classes[1].name);
  });

  it("3: クラスの教科に、講師の行がない(「各担当」の行でもよい)", () => {
    const source = changed((s) => {
      s.classes[0].teachers.pop();
    });
    const errors = errorsOf(source).filter((i) => i.check === 3);
    expect(errors).toHaveLength(1);
    expect(errors[0].target).toBe(source.classes[0].name);
  });

  it("4: 講師・教室の行の(クラス, 教科)が、クラスの教科にない", () => {
    const source = changed((s) => {
      s.classes[0].subjects.pop();
    });
    const checks = errorsOf(source).map((i) => i.check);
    expect(checks).toContain(4);
  });

  it("5: 紐づけが、無効な講師・教科・教室を指している", () => {
    const teacher = changed((s) => {
      const name = s.classes[0].teachers.find(
        (t) => t.teacherName,
      )!.teacherName;
      s.teachers.find((t) => t.displayName === name)!.active = false;
    });
    expect(errorsOf(teacher).map((i) => i.check)).toContain(5);
    const subject = changed((s) => {
      s.subjects.find((x) => x.name === s.classes[0].subjects[0])!.active =
        false;
    });
    expect(errorsOf(subject).map((i) => i.check)).toContain(5);
    const room = changed((s) => {
      const name = s.classes[0].rooms.find((r) => r.roomName)!.roomName;
      s.rooms.find((r) => r.name === name)!.active = false;
    });
    expect(errorsOf(room).map((i) => i.check)).toContain(5);
  });

  it("6: 休み・行事は200行まで。180行を超えたら警告だけ(書き出せる)", () => {
    const rows = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        startDate: `2026-${String(4 + Math.floor(i / 28)).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`,
        endDate: null,
        name: `行事${i}`,
        className: null,
      }));
    const warn = buildExport(
      changed((s) => {
        s.closures = rows(181);
      }),
    );
    expect(warn.issues.map((i) => [i.level, i.check])).toEqual([
      ["warning", 6],
    ]);
    expect(warn.files).not.toBeNull();
    const limit = buildExport(
      changed((s) => {
        s.closures = rows(200);
      }),
    );
    expect(limit.files).not.toBeNull();
    const over = buildExport(
      changed((s) => {
        s.closures = rows(201);
      }),
    );
    expect(
      over.issues.filter((i) => i.level === "error").map((i) => i.check),
    ).toEqual([6]);
    expect(over.files).toBeNull();
  });

  it("7: マスタは100行、紐づけは1,000行まで", () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        displayName: `講師${i}`,
        active: true,
      }));
    // Every subject gets one 各担当 row, so no teacher of the demo data is needed.
    const anyTeacher = (s: ExportSource) =>
      s.classes.forEach((c) => {
        c.teachers = c.subjects.map((subjectName) => ({
          subjectName,
          teacherName: null,
        }));
      });
    const ok = buildExport(
      changed((s) => {
        s.teachers = many(100);
        anyTeacher(s);
      }),
    );
    expect(ok.issues).toEqual([]);
    const over = errorsOf(
      changed((s) => {
        s.teachers = many(101);
        anyTeacher(s);
      }),
    );
    expect(over.map((i) => [i.check, i.target])).toEqual([
      [7, MASTER_FILES.teachers],
    ]);
    const links = errorsOf(
      changed((s) => {
        s.classes[0].rooms = Array.from({ length: 1001 }, (_, i) => ({
          subjectName: s.classes[0].subjects[0],
          roomName: `ない教室${i}`,
        }));
        s.rooms.push(
          ...Array.from({ length: 1001 }, (_, i) => ({
            name: `ない教室${i}`,
            building: null,
            kind: "FREE" as const,
            note: null,
            active: true,
          })),
        );
      }),
    );
    expect(
      links.some(
        (i) => i.check === 7 && i.target === MASTER_FILES.subjectRooms,
      ),
    ).toBe(true);
  });

  it("空のファイルは、ツールが受け付けないので止める", () => {
    const noClosures = errorsOf(
      changed((s) => {
        s.closures = [];
      }),
    );
    expect(noClosures.map((i) => [i.check, i.target])).toEqual([
      [null, MASTER_FILES.closures],
    ]);
  });

  it("同じ休み・行事が2行あれば、ツールが受け付けないので止める", () => {
    const source = changed((s) => {
      s.closures.push({ ...s.closures[0] });
    });
    expect(errorsOf(source).map((i) => i.check)).toEqual([null]);
  });

  it("書いたものを読み直して、まだ引っかかるものも止める(外部講師など)", () => {
    const source = changed((s) => {
      s.teachers.push({ displayName: "外部講師", active: true });
    });
    const errors = errorsOf(source);
    expect(errors).toHaveLength(1);
    expect(errors[0].check).toBeNull();
    expect(buildExport(source).files).toBeNull();
  });

  it("エラーがあっても、行数は出す(画面に見せるため)", () => {
    const result = buildExport(
      changed((s) => {
        s.classes[0].teachers.pop();
      }),
    );
    expect(result.files).toBeNull();
    expect(result.rowCounts.classes).toBe(12);
  });
});

describe("ツールの検査の写し(ここが緩いと、上のテストの意味がなくなる)", () => {
  const good = () =>
    buildExport(demoSource()).files!.map((f) => ({
      name: f.name,
      text: f.content,
    }));
  const edit = (key: MasterFileKey, change: (text: string) => string) =>
    good().map((f) =>
      f.name === MASTER_FILES[key] ? { ...f, text: change(f.text) } : f,
    );

  it("正しいファイルでは何も見つけない", () => {
    expect(excelToolProblems(good())).toEqual([]);
  });

  it("見出しだけのファイル、重複、ホームルーム教室の重なり、分類違いを見つける", () => {
    expect(
      excelToolProblems(
        edit("closures", (t) => t.split("\r\n")[0] + "\r\n"),
      ).join(),
    ).toContain("データの行がありません");
    expect(
      excelToolProblems(
        edit("subjects", (t) => t + t.split("\r\n")[1] + "\r\n"),
      ).join(),
    ).toContain("重複");
    expect(
      excelToolProblems(
        edit("classes", (t) =>
          t
            .replace(/,[^,\r\n]+\r\n/, ",201\r\n")
            .replace(/,[^,\r\n]+\r\n/g, ",201\r\n"),
        ),
      ).join(),
    ).toContain("ホームルーム教室");
    expect(
      excelToolProblems(
        edit("rooms", (t) => t.replace("ホームルーム", "HR")),
      ).join(),
    ).toContain("分類");
  });

  it("紐づけがクラスの教科にない行、講師の行がない教科を見つける", () => {
    expect(
      excelToolProblems(
        edit("subjectRooms", (t) => t + "大学併修1年,ない教科,201\r\n"),
      ).join(),
    ).toContain("ない教科");
    const dropFirstTeacherRow = edit("subjectTeachers", (t) => {
      const lines = t.split("\r\n");
      lines.splice(1, 1);
      return lines.join("\r\n");
    });
    expect(excelToolProblems(dropFirstTeacherRow).join()).toContain(
      "の講師が、教科の講師の表にありません",
    );
  });
});

describe("ZIP", () => {
  const files = buildExport(demoSource()).files!;
  const at = new Date("2026-11-06T09:00:00+09:00");

  it("名前は ミエルーム_マスタ_YYYYMMDD.zip", () => {
    expect(masterZipName("2026-11-06")).toBe("ミエルーム_マスタ_20261106.zip");
    expect(masterZipAsciiName("2026-11-06")).toBe(
      "mieroom_masters_20261106.zip",
    );
  });

  it("8つのファイルが、そのままの中身で入る。日本語のファイル名は UTF-8 の印が付く", () => {
    const zip = buildMasterZip(files, at);
    const entries = unzipSync(zip);
    expect(Object.keys(entries).sort()).toEqual(
      files.map((f) => f.name).sort(),
    );
    for (const file of files) {
      expect(
        Buffer.from(entries[file.name]).equals(
          Buffer.from(file.content, "utf8"),
        ),
        file.name,
      ).toBe(true);
      expect([...entries[file.name].slice(0, 3)], file.name).toEqual([
        0xef, 0xbb, 0xbf,
      ]);
    }
    // General purpose flag of the first entry, bit 11 = file names are UTF-8.
    expect((zip[6] | (zip[7] << 8)) & 0x800).toBe(0x800);
  });
});

describe("masterExportRange", () => {
  it("今年度の4/1から、翌年の4/11まで", () => {
    expect(masterExportRange(2026)).toEqual({
      start: "2026-04-01",
      end: "2027-04-11",
    });
    expect(masterExportRange(2027)).toEqual({
      start: "2027-04-01",
      end: "2028-04-11",
    });
  });
});

// 変異テスト(段階 F。2026-12-10)で、見逃した境目。文面・対象・直す場所、並び、行数の上限、
// マスタにない名前での落ち方。書き出しの規則は、外部設計書 R5-6、08章 8-3。
describe("buildExport: 検出できなかった境目 (段階 F)", () => {
  const collator = new Intl.Collator("ja", { numeric: true });
  const issuesOf = (source: ExportSource, check: number | null) =>
    buildExport(source).issues.filter((i) => i.check === check);
  const NAME = (key: MasterFileKey) => MASTER_FILES[key];

  it("1: 文面・対象・直す場所(マスタにない / 無効)", () => {
    const missing = issuesOf(
      changed((s) => {
        s.classes[0].homeRoom = "ない教室";
      }),
      1,
    );
    expect(missing).toEqual([
      {
        level: "error",
        check: 1,
        message: "ホームルーム教室「ない教室」が教室マスタにありません",
        target: demoSource().classes[0].name,
        fixPath: "/admin/masters/classes",
      },
    ]);
    const inactive = issuesOf(
      changed((s) => {
        s.rooms.find((r) => r.name === s.classes[0].homeRoom)!.active = false;
      }),
      1,
    );
    expect(inactive.map((i) => i.message)).toEqual([
      `ホームルーム教室「${demoSource().classes[0].homeRoom}」が無効です`,
    ]);
  });

  it("2: 文面・直す場所。対象のクラス名は、元の並びに関わらず名前の順", () => {
    const source = changed((s) => {
      s.classes[1].homeRoom = s.classes[0].homeRoom;
      s.classes.reverse();
    });
    const room = source.classes.find(
      (c) => c.name === demoSource().classes[0].name,
    )!.homeRoom;
    const names = [
      demoSource().classes[0].name,
      demoSource().classes[1].name,
    ].sort(collator.compare);
    expect(issuesOf(source, 2)).toEqual([
      {
        level: "error",
        check: 2,
        message: `ホームルーム教室「${room}」が、同じ年度の複数のクラスで重なっています`,
        target: names.join("、"),
        fixPath: "/admin/masters/classes",
      },
    ]);
  });

  it("3・4: 文面・対象・直す場所。講師の行と教室の行は別々に見つける", () => {
    const no3 = issuesOf(
      changed((s) => {
        s.classes[0].teachers.pop();
      }),
      3,
    );
    const lost = demoSource().classes[0];
    expect(no3).toEqual([
      {
        level: "error",
        check: 3,
        message: `「${lost.subjects[lost.subjects.length - 1]}」に、講師の行がありません(「各担当」でもよい)`,
        target: lost.name,
        fixPath: "/admin/links?tab=teachers",
      },
    ]);
    const teacherRow = issuesOf(
      changed((s) => {
        s.classes[0].teachers.push({
          subjectName: "ない教科",
          teacherName: null,
        });
      }),
      4,
    );
    expect(teacherRow).toEqual([
      {
        level: "error",
        check: 4,
        message: "「ない教科」の講師の行があるのに、クラスの教科にありません",
        target: lost.name,
        fixPath: "/admin/links?tab=teachers",
      },
    ]);
    const roomRow = issuesOf(
      changed((s) => {
        s.classes[0].rooms.push({ subjectName: "ない教科", roomName: null });
      }),
      4,
    );
    expect(roomRow).toEqual([
      {
        level: "error",
        check: 4,
        message: "「ない教科」の教室の行があるのに、クラスの教科にありません",
        target: lost.name,
        fixPath: "/admin/links?tab=rooms",
      },
    ]);
  });

  it("5: 文面・対象・直す場所(無効な教科・講師・教室)", () => {
    const first = demoSource().classes[0];
    const subject = first.subjects[0];
    const teacherRow = first.teachers.find((t) => t.teacherName)!;
    const roomRow = first.rooms.find((r) => r.roomName)!;
    const bySubject = issuesOf(
      changed((s) => {
        s.subjects.find((x) => x.name === subject)!.active = false;
      }),
      5,
    ).filter((i) => i.target === first.name);
    expect(bySubject).toContainEqual({
      level: "error",
      check: 5,
      message: `無効な教科「${subject}」が、クラスの教科に残っています`,
      target: first.name,
      fixPath: "/admin/links?tab=subjects",
    });
    const byTeacher = issuesOf(
      changed((s) => {
        s.teachers.find(
          (t) => t.displayName === teacherRow.teacherName,
        )!.active = false;
      }),
      5,
    ).filter((i) => i.target === first.name);
    expect(byTeacher).toContainEqual({
      level: "error",
      check: 5,
      message: `無効な講師「${teacherRow.teacherName}」が、「${teacherRow.subjectName}」の講師に残っています`,
      target: first.name,
      fixPath: "/admin/links?tab=teachers",
    });
    const byRoom = issuesOf(
      changed((s) => {
        s.rooms.find((r) => r.name === roomRow.roomName)!.active = false;
      }),
      5,
    ).filter((i) => i.target === first.name);
    expect(byRoom).toContainEqual({
      level: "error",
      check: 5,
      message: `無効な教室「${roomRow.roomName}」が、「${roomRow.subjectName}」の教室に残っています`,
      target: first.name,
      fixPath: "/admin/links?tab=rooms",
    });
  });

  it("5: 名前がマスタに全くない教科・講師・教室でも、落ちずに 5 で止める", () => {
    const first = demoSource().classes[0];
    const teacherName = first.teachers.find((t) => t.teacherName)!.teacherName;
    const roomName = first.rooms.find((r) => r.roomName)!.roomName;
    const cases = [
      changed((s) => {
        s.subjects = s.subjects.filter((x) => x.name !== first.subjects[0]);
      }),
      changed((s) => {
        s.teachers = s.teachers.filter((t) => t.displayName !== teacherName);
      }),
      changed((s) => {
        s.rooms = s.rooms.filter((r) => r.name !== roomName);
      }),
    ];
    for (const source of cases) {
      const result = buildExport(source);
      expect(result.issues.map((i) => i.check)).toContain(5);
      expect(result.files).toBeNull();
    }
  });

  it("同じ休み・行事の重複: 文面と対象(全校は「全校」、クラスの分はクラス名)。1日だけの休みの 2 通りの書き方も同じ行", () => {
    const className = demoSource().classes[0].name;
    const whole = issuesOf(
      changed((s) => {
        s.closures = [
          {
            startDate: "2026-11-03",
            endDate: null,
            name: "文化の日",
            className: null,
          },
          {
            startDate: "2026-11-03",
            endDate: "2026-11-03",
            name: "文化の日",
            className: null,
          },
        ];
      }),
      null,
    );
    expect(whole).toEqual([
      {
        level: "error",
        check: null,
        message:
          "同じ休み・行事が重複しています(2026-11-03 文化の日)。ツールは、同じ行を受け付けません",
        target: "全校",
        fixPath: "/admin/closures",
      },
    ]);
    const ofClass = issuesOf(
      changed((s) => {
        s.closures = [
          { startDate: "2026-11-03", endDate: null, name: "遠足", className },
          { startDate: "2026-11-03", endDate: null, name: "遠足", className },
        ];
      }),
      null,
    );
    expect(ofClass.map((i) => i.target)).toEqual([className]);
  });

  it("休み・行事の重複の判定は、欄の切れ目を見る(「ab」+「c」と「a」+「bc」は別の行)", () => {
    const source = changed((s) => {
      s.classes = s.classes.slice(0, 2);
      s.classes[0].name = "c";
      s.classes[1].name = "bc";
      s.closures = [
        { startDate: "2026-11-03", endDate: null, name: "ab", className: "c" },
        { startDate: "2026-11-03", endDate: null, name: "a", className: "bc" },
      ];
    });
    const result = buildExport(source);
    expect(result.issues).toEqual([]);
    expect(result.rowCounts.closures).toBe(2);
  });

  it("休み・行事は、日付・名前・クラスの順に並べる(元の並びに関わらず)", () => {
    const [c0, c1] = [
      demoSource().classes[0].name,
      demoSource().classes[1].name,
    ].sort(collator.compare);
    const closure = (
      startDate: string,
      name: string,
      className: string | null,
    ) => ({
      startDate,
      endDate: null,
      name,
      className,
    });
    const source = changed((s) => {
      s.closures = [
        closure("2026-11-04", "あ", null),
        closure("2026-11-03", "ぼ", null),
        closure("2026-11-03", "あ", c1),
        closure("2026-11-03", "あ", c0),
        closure("2026-11-03", "あ", null),
      ];
    });
    const files = buildExport(source).files!;
    const rows = parseCsv(
      files.find((f) => f.key === "closures")!.content.slice(1),
    )
      .slice(1)
      .map((r) => [r[0], r[2], r[3]]);
    expect(rows).toEqual([
      ["2026-11-03", "あ", ""],
      ["2026-11-03", "あ", c0],
      ["2026-11-03", "あ", c1],
      ["2026-11-03", "ぼ", ""],
      ["2026-11-04", "あ", ""],
    ]);
  });

  it("元の並びを逆にしても、8 つのファイルは同じ中身(並びは名前の順で決まる)", () => {
    const base = buildExport(demoSource()).files!;
    const reversed = buildExport(
      changed((s) => {
        s.rooms.reverse();
        s.teachers.reverse();
        s.subjects.reverse();
        s.closures.reverse();
        s.classes.reverse();
        for (const c of s.classes) {
          c.subjects.reverse();
          c.teachers.reverse();
          c.rooms.reverse();
        }
      }),
    ).files!;
    for (const file of base) {
      expect(reversed.find((f) => f.key === file.key)!.content, file.name).toBe(
        file.content,
      );
    }
  });

  it("同じクラス・教科に講師や教室が 2 つあれば、名前の順(3 列目で決める)", () => {
    const first = demoSource().classes[0];
    const subject = first.subjects[0];
    const source = changed((s) => {
      const [lo, hi] = s.teachers
        .map((t) => t.displayName)
        .sort(collator.compare)
        .filter((_, i, all) => i === 0 || i === all.length - 1);
      const [loRoom, hiRoom] = s.rooms
        .map((r) => r.name)
        .sort(collator.compare)
        .filter((_, i, all) => i === 0 || i === all.length - 1);
      const c = s.classes[0];
      c.teachers = c.teachers.filter((t) => t.subjectName !== subject);
      c.teachers.push(
        { subjectName: subject, teacherName: hi },
        { subjectName: subject, teacherName: lo },
      );
      c.rooms = c.rooms.filter((r) => r.subjectName !== subject);
      c.rooms.push(
        { subjectName: subject, roomName: hiRoom },
        { subjectName: subject, roomName: loRoom },
      );
    });
    const files = buildExport(source).files!;
    const pick = (key: MasterFileKey) =>
      parseCsv(files.find((f) => f.key === key)!.content.slice(1))
        .slice(1)
        .filter((r) => r[0] === first.name && r[1] === subject)
        .map((r) => r[2]);
    const teachers = pick("subjectTeachers");
    const rooms = pick("subjectRooms");
    expect(teachers).toHaveLength(2);
    expect(rooms).toHaveLength(2);
    expect(teachers).toEqual([...teachers].sort(collator.compare));
    expect(rooms).toEqual([...rooms].sort(collator.compare));
  });

  it("教室の並びは、数字を大きさで比べる(教室2 の次が 教室10)", () => {
    const source = changed((s) => {
      for (const name of ["教室10", "教室2", "教室1"]) {
        s.rooms.push({
          name,
          building: null,
          kind: "FREE",
          note: null,
          active: true,
        });
      }
    });
    const rooms = parseCsv(
      buildExport(source)
        .files!.find((f) => f.key === "rooms")!
        .content.slice(1),
    )
      .slice(1)
      .map((r) => r[0]);
    expect(rooms.indexOf("教室1")).toBeLessThan(rooms.indexOf("教室2"));
    expect(rooms.indexOf("教室2")).toBeLessThan(rooms.indexOf("教室10"));
  });

  it("教室の棟・備考が空(null)なら、空の欄で書く。種別は日本語", () => {
    const source = changed((s) => {
      s.rooms.push({
        name: "予備室",
        building: null,
        kind: "FREE",
        note: null,
        active: true,
      });
    });
    const rooms = parseCsv(
      buildExport(source)
        .files!.find((f) => f.key === "rooms")!
        .content.slice(1),
    ).slice(1);
    expect(rooms.find((r) => r[0] === "予備室")).toEqual([
      "予備室",
      "",
      "空き教室",
      "",
    ]);
  });

  it("行数の上限: マスタ 100・紐づけ 1,000 の 7 つ全部で、文面と直す場所が出る。ちょうどの行数は止めない", () => {
    const rule: Record<string, [MasterFileKey, number, string]> = {
      classes: ["classes", 100, "/admin/masters/classes"],
      teachers: ["teachers", 100, "/admin/masters/teachers"],
      subjects: ["subjects", 100, "/admin/masters/subjects"],
      rooms: ["rooms", 100, "/admin/masters/rooms"],
      classSubjects: ["classSubjects", 1000, "/admin/links?tab=subjects"],
      subjectTeachers: ["subjectTeachers", 1000, "/admin/links?tab=teachers"],
      subjectRooms: ["subjectRooms", 1000, "/admin/links?tab=rooms"],
    };
    const fill = (key: MasterFileKey, total: number) =>
      changed((s) => {
        const add = (have: number) =>
          Array.from({ length: Math.max(0, total - have) }, (_, i) => i);
        if (key === "classes") {
          s.classes.push(
            ...add(s.classes.length).map((i) => ({
              name: `追加${i}`,
              homeRoom: s.rooms[0].name,
              subjects: [],
              teachers: [],
              rooms: [],
            })),
          );
        } else if (key === "teachers") {
          s.teachers.push(
            ...add(s.teachers.length).map((i) => ({
              displayName: `講師${i}`,
              active: true,
            })),
          );
        } else if (key === "subjects") {
          s.subjects.push(
            ...add(s.subjects.length).map((i) => ({
              name: `教科${i}`,
              active: true,
            })),
          );
        } else if (key === "rooms") {
          s.rooms.push(
            ...add(s.rooms.length).map((i) => ({
              name: `追加室${i}`,
              building: null,
              kind: "FREE" as const,
              note: null,
              active: true,
            })),
          );
        } else {
          const c = s.classes[0];
          const sub = c.subjects[0];
          const have = s.classes.reduce(
            (n, x) =>
              n +
              (key === "classSubjects"
                ? x.subjects.length
                : key === "subjectTeachers"
                  ? x.teachers.length
                  : x.rooms.length),
            0,
          );
          const extra = add(have);
          if (key === "classSubjects")
            c.subjects.push(...extra.map((i) => `追加教科${i}`));
          if (key === "subjectTeachers")
            c.teachers.push(
              ...extra.map(() => ({ subjectName: sub, teacherName: null })),
            );
          if (key === "subjectRooms")
            c.rooms.push(
              ...extra.map(() => ({ subjectName: sub, roomName: null })),
            );
        }
      });
    for (const [key, limit, fixPath] of Object.values(rule)) {
      const over = issuesOf(fill(key, limit + 1), 7).filter(
        (i) => i.target === NAME(key),
      );
      expect(over, key).toEqual([
        {
          level: "error",
          check: 7,
          message: `${limit}行までです(${limit + 1}行)。ツールの表の上限です`,
          target: NAME(key),
          fixPath,
        },
      ]);
      expect(
        issuesOf(fill(key, limit), 7).filter((i) => i.target === NAME(key)),
        `${key} ちょうど`,
      ).toEqual([]);
    }
  });

  it("休み・行事の上限と警告: 200 行まで・180 行ちょうどは警告なし・文面と直す場所", () => {
    const rows = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        startDate: `2026-${String(4 + Math.floor(i / 28)).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`,
        endDate: null,
        name: `行事${i}`,
        className: null,
      }));
    const at = (count: number) =>
      buildExport(
        changed((s) => {
          s.closures = rows(count);
        }),
      );
    expect(at(180).issues).toEqual([]);
    expect(at(181).issues).toEqual([
      {
        level: "warning",
        check: 6,
        message: MESSAGES.MW503(181),
        target: NAME("closures"),
        fixPath: "/admin/closures",
      },
    ]);
    expect(at(201).issues).toContainEqual({
      level: "error",
      check: 6,
      message: "200行までです(201行)。ツールの表の上限です",
      target: NAME("closures"),
      fixPath: "/admin/closures",
    });
  });

  it("紐づけが 180 行を超えても、休み・行事の警告は出ない(警告は休み・行事だけ)", () => {
    const result = buildExport(
      changed((s) => {
        const c = s.classes[0];
        c.rooms.push(
          ...Array.from({ length: 300 }, () => ({
            subjectName: c.subjects[0],
            roomName: null,
          })),
        );
      }),
    );
    expect(result.issues.filter((i) => i.level === "warning")).toEqual([]);
  });

  it("空のファイル: 文面と直す場所(休み・行事と講師)", () => {
    const closures = issuesOf(
      changed((s) => {
        s.closures = [];
      }),
      null,
    );
    expect(closures).toEqual([
      {
        level: "error",
        check: null,
        message:
          "データの行がありません。ツールは、空のファイルを受け付けません",
        target: NAME("closures"),
        fixPath: "/admin/closures",
      },
    ]);
    const teachers = issuesOf(
      changed((s) => {
        s.teachers = [];
      }),
      null,
    ).filter((i) => i.target === NAME("teachers"));
    expect(teachers.map((i) => i.fixPath)).toEqual(["/admin/masters/teachers"]);
  });

  it("書いたものの読み直しで見つけたもの: 対象は「書き出すファイル」、直す場所は空", () => {
    const issues = buildExport(
      changed((s) => {
        s.teachers.push({ displayName: "外部講師", active: true });
      }),
    ).issues;
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      level: "error",
      check: null,
      target: "書き出すファイル",
      fixPath: "",
    });
    expect(issues[0].message.length).toBeGreaterThan(0);
  });
});
