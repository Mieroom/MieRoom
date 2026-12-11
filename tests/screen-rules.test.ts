import { describe, expect, it } from "vitest";
import { closureNamesOn, nearestClosure } from "@/lib/domain/closures";
import { monthWindow } from "@/lib/domain/import-window";
import {
  parseSlotNo,
  parseSlotNos,
  periodAt,
  SLOTS,
  slotsOfPeriod,
  toMinutes,
  type SlotNo,
} from "@/lib/domain/periods";
import {
  checkApplicationDate,
  firstApplicableDate,
  isBusinessDay,
  neighborDates,
  previousBusinessDay,
} from "@/lib/domain/reservation-rules";
import { parseEntriesParam } from "@/lib/domain/room-picks";
import { reserveEntriesHref } from "@/lib/domain/room-select";
import {
  ALL_FREE,
  initialSlots,
  isPickable,
  isSelectable,
  slotStatusLabel,
} from "@/lib/domain/room-status";
import { activeItem, menuFor } from "@/lib/nav";
import { withQuery } from "@/lib/url";

describe("時限と枠 (R3-1)", () => {
  it("4つの時限と8つの枠", () => {
    expect(SLOTS).toHaveLength(8);
    expect(SLOTS.map((slot) => slot.no)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(SLOTS[0]).toMatchObject({
      label: "1限前半",
      start: "9:15",
      end: "10:00",
    });
    expect(SLOTS[7]).toMatchObject({
      label: "4限後半",
      start: "16:00",
      end: "16:45",
    });
    expect(slotsOfPeriod(2).map((slot) => slot.label)).toEqual([
      "2限前半",
      "2限後半",
    ]);
  });

  it("いまの時限: 終わりの時刻ちょうどは含まない", () => {
    expect(periodAt(toMinutes("9:14"))).toBeNull();
    expect(periodAt(toMinutes("9:15"))?.no).toBe(1);
    expect(periodAt(toMinutes("10:44"))?.no).toBe(1);
    expect(periodAt(toMinutes("10:45"))).toBeNull();
    expect(periodAt(toMinutes("12:45"))).toBeNull();
  });
});

describe("営業日と申請の締め切り (R4-2, R4-3)", () => {
  const holiday = { startDate: "2026-11-23", endDate: null }; // 月曜の祝日
  const festival = { startDate: "2026-11-12", endDate: "2026-11-13" };
  const jst = (date: string, time: string) =>
    new Date(`${date}T${time}:00+09:00`);

  it("土日と全校の休み・行事は営業日ではない", () => {
    expect(isBusinessDay("2026-11-20", [holiday])).toBe(true);
    expect(isBusinessDay("2026-11-21", [holiday])).toBe(false);
    expect(isBusinessDay("2026-11-22", [holiday])).toBe(false);
    expect(isBusinessDay("2026-11-23", [holiday])).toBe(false);
    expect(isBusinessDay("2026-11-13", [festival])).toBe(false);
  });

  it("月曜の枠は前の金曜。祝日のあとの火曜も前の金曜", () => {
    expect(previousBusinessDay("2026-11-16", [])).toBe("2026-11-13");
    expect(previousBusinessDay("2026-11-24", [holiday])).toBe("2026-11-20");
  });

  it("締め切りは前の営業日の12:00ちょうどまで(12:00は過ぎている)", () => {
    const date = "2026-11-16"; // 月曜。締め切りは金曜 11/13 12:00
    expect(checkApplicationDate(date, jst("2026-11-13", "11:59"), []).ok).toBe(
      true,
    );
    expect(
      checkApplicationDate(date, jst("2026-11-13", "12:00"), []),
    ).toMatchObject({ ok: false, code: "ME101" });
  });

  it("当日は必ず締め切りを過ぎている", () => {
    expect(
      checkApplicationDate("2026-11-16", jst("2026-11-16", "08:00"), []),
    ).toMatchObject({ ok: false, code: "ME101" });
  });

  it("過ぎた枠はME103、30日先を超えるとME102", () => {
    const now = jst("2026-11-05", "09:00");
    expect(checkApplicationDate("2026-11-04", now, [])).toMatchObject({
      ok: false,
      code: "ME103",
    });
    expect(checkApplicationDate("2026-12-05", now, []).ok).toBe(true);
    expect(checkApplicationDate("2026-12-06", now, [])).toMatchObject({
      ok: false,
      code: "ME102",
    });
  });

  it("日付が変わる前後も、日本時間で判定する", () => {
    // UTCでは 11/12 だが、日本時間では 11/13 の 8:59
    expect(
      checkApplicationDate("2026-11-16", new Date("2026-11-12T23:59:00Z"), [])
        .ok,
    ).toBe(true);
  });
});

describe("取り込める月 (R3-3, R3-5)", () => {
  it("当月は25日まで。26日の0時から締め", () => {
    expect(monthWindow("2026-11-25", "2026-11")).toBe("open");
    expect(monthWindow("2026-11-26", "2026-11")).toBe("closed");
  });

  it("翌月は締まらない。過去の月は不可", () => {
    expect(monthWindow("2026-11-26", "2026-12")).toBe("open");
    expect(monthWindow("2026-11-05", "2026-10")).toBe("past");
  });

  it("新しい年度の月は、4/1まで取り込めない", () => {
    expect(monthWindow("2027-03-10", "2027-04")).toBe("not-yet");
    expect(monthWindow("2027-02-10", "2027-05")).toBe("not-yet");
    expect(monthWindow("2027-04-01", "2027-04")).toBe("open");
  });
});

describe("休み・行事の名前", () => {
  const closures = [
    { startDate: "2026-11-12", endDate: "2026-11-13", name: "学園祭" },
    { startDate: "2026-11-13", endDate: null, name: "学園祭" },
    { startDate: "2026-11-13", endDate: null, name: "校外学習" },
  ];

  it("期間に入る日だけ。同じ名前は1回", () => {
    expect(closureNamesOn("2026-11-13", closures)).toEqual([
      "学園祭",
      "校外学習",
    ]);
    expect(closureNamesOn("2026-11-12", closures)).toEqual(["学園祭"]);
    expect(closureNamesOn("2026-11-14", closures)).toEqual([]);
  });
});

describe("直近の休み・行事 (S02)", () => {
  const item = (startDate: string, endDate: string | null, name: string) => ({
    startDate,
    endDate,
    name,
  });

  it("今日以降で、始まりがいちばん早いもの。予定がなければ null", () => {
    const closures = [
      item("2026-12-28", "2027-01-04", "冬休み"),
      item("2026-11-23", null, "勤労感謝の日"),
      item("2026-11-12", "2026-11-13", "学園祭"),
    ];
    expect(nearestClosure("2026-11-10", closures)?.name).toBe("学園祭");
    expect(nearestClosure("2026-11-14", closures)?.name).toBe("勤労感謝の日");
    expect(nearestClosure("2026-11-24", closures)?.name).toBe("冬休み");
    expect(nearestClosure("2027-01-05", closures)).toBeNull();
    expect(nearestClosure("2026-11-10", [])).toBeNull();
  });

  it("今日が期間に入っているものも出す。終わりの日までは出て、翌日から外れる", () => {
    const closures = [
      item("2026-12-28", "2027-01-04", "冬休み"),
      item("2027-01-06", null, "実力テスト"),
    ];
    expect(nearestClosure("2026-12-28", closures)?.name).toBe("冬休み");
    expect(nearestClosure("2027-01-02", closures)?.name).toBe("冬休み");
    expect(nearestClosure("2027-01-04", closures)?.name).toBe("冬休み");
    expect(nearestClosure("2027-01-05", closures)?.name).toBe("実力テスト");
    // 1 日だけ(終わりなし)は、その日まで
    expect(nearestClosure("2027-01-06", closures)?.name).toBe("実力テスト");
    expect(nearestClosure("2027-01-07", closures)).toBeNull();
  });

  it("始まりが同じなら、終わりの早いもの、同じなら名前の順(入力の並びに関わらず)", () => {
    const a = item("2026-11-12", "2026-11-14", "学園祭");
    const b = item("2026-11-12", null, "校外学習");
    const c = item("2026-11-12", null, "避難訓練");
    expect(nearestClosure("2026-11-01", [a, b, c])?.name).toBe("校外学習");
    expect(nearestClosure("2026-11-01", [c, b, a])?.name).toBe("校外学習");
    expect(nearestClosure("2026-11-01", [a, c])?.name).toBe("避難訓練");
  });

  it("終わりなしと、始まりと同じ日が終わりのものは、同じ 1 日として名前の順", () => {
    const a = item("2026-11-12", "2026-11-12", "あ");
    const b = item("2026-11-12", null, "い");
    expect(nearestClosure("2026-11-01", [b, a])?.name).toBe("あ");
    expect(nearestClosure("2026-11-01", [a, b])?.name).toBe("あ");
  });

  it("前から続いている長い休みが、あとから始まる行事より先に出る", () => {
    const closures = [
      item("2026-12-20", "2027-01-10", "冬休み"),
      item("2027-01-03", null, "新年会"),
    ];
    expect(nearestClosure("2027-01-03", closures)?.name).toBe("冬休み");
  });

  it("年をまたぐ", () => {
    const closures = [item("2026-12-31", "2027-01-02", "年末年始")];
    expect(nearestClosure("2026-12-30", closures)?.name).toBe("年末年始");
    expect(nearestClosure("2027-01-02", closures)?.name).toBe("年末年始");
    expect(nearestClosure("2027-01-03", closures)).toBeNull();
  });
});

describe("空き教室の状態の表示 (S04)", () => {
  const lesson = { kind: "lesson", className: "A" } as const;

  it("状態の表示名", () => {
    expect(slotStatusLabel({ kind: "free" })).toBe("空き");
    expect(slotStatusLabel({ kind: "pending" })).toBe("仮予約あり");
    expect(slotStatusLabel({ kind: "reserved" })).toBe("予約済み");
    expect(slotStatusLabel({ kind: "blocked" })).toBe("使用止め");
    expect(slotStatusLabel(lesson)).toBe("授業(A)");
  });
});

describe("メニュー (5-3)", () => {
  const ids = (role: Parameters<typeof menuFor>[0]) =>
    menuFor(role).flatMap((section) => section.items.map((item) => item.id));

  it("学生には、先生・管理の項目を出さない", () => {
    expect(ids("student")).toEqual(["s02", "s03", "s04", "s05", "s07"]);
  });

  it("予約の申請(S06)と代理入力(S12)は、メニューの項目にしない(S04「教室を予約」から開く)", () => {
    for (const role of ["student", "teacher", "admin"] as const) {
      expect(ids(role), role).not.toContain("s06");
      expect(ids(role), role).not.toContain("s12");
    }
    expect(
      menuFor("student")
        .flatMap((section) => section.items)
        .find((item) => item.id === "s04")?.label,
    ).toBe("教室を予約");
  });

  it("先生には、管理の項目を出さない", () => {
    expect(ids("teacher")).toContain("s13");
    expect(ids("teacher")).not.toContain("s20");
  });

  it("時間割管理者には、すべて出す", () => {
    expect(ids("admin")).toContain("s10");
    expect(ids("admin")).toContain("s27");
  });

  it("いまの画面: いちばん長く一致する項目", () => {
    expect(activeItem("/")?.id).toBe("s02");
    expect(activeItem("/reservations")?.id).toBe("s07");
    // 予約の申請と代理入力の画面は、「教室を予約」(S04)の中。「自分の予約」(S07)ではない
    expect(activeItem("/reservations/new")?.id).toBe("s04");
    expect(activeItem("/rooms")?.id).toBe("s04");
    expect(activeItem("/teacher")?.id).toBe("s10");
    expect(activeItem("/teacher/reservations/new")?.id).toBe("s04");
    expect(activeItem("/teacher/reservations")?.id).toBe("s11");
    expect(activeItem("/admin/masters/rooms")?.id).toBe("s21");
    expect(activeItem("/teachers")?.id).toBe("s05");
    expect(activeItem("/unknown")).toBeNull();
  });
});

describe("withQuery", () => {
  it("空の値は入れない", () => {
    expect(withQuery("/a", { x: 1, y: null, z: "", w: undefined })).toBe(
      "/a?x=1",
    );
    expect(withQuery("/a", {})).toBe("/a");
  });

  it("値を逃がす", () => {
    expect(withQuery("/a", { q: "a b&c" })).toBe("/a?q=a+b%26c");
  });
});

describe("全校の休みが終わったあと", () => {
  it("次の平日は、営業日", () => {
    // 1日だけの休み(月曜)の翌日
    expect(
      isBusinessDay("2026-11-24", [{ startDate: "2026-11-23", endDate: null }]),
    ).toBe(true);
    // 期間の休み(木・金)の次の月曜
    expect(
      isBusinessDay("2026-11-16", [
        { startDate: "2026-11-12", endDate: "2026-11-13" },
      ]),
    ).toBe(true);
  });
});

describe("予約画面の初期の枠 (S06。S04 の「空き」から来たとき)", () => {
  const free = { kind: "free" } as const;
  const lesson = { kind: "lesson", className: "A" } as const;
  const statuses = {
    ...ALL_FREE,
    2: { kind: "pending" },
    3: lesson,
    4: { kind: "blocked" },
    5: { kind: "reserved" },
  } as const;

  it("枠の番号は 1〜8 の整数だけ。ほかは、枠なし", () => {
    expect(["1", "5", "8"].map(parseSlotNo)).toEqual([1, 5, 8]);
    for (const bad of ["0", "9", "-1", "1.5", "abc", "", undefined, null]) {
      expect(parseSlotNo(bad), String(bad)).toBeNull();
    }
  });

  it("S04 でチェックした枠だけにチェックが入る(空き・仮予約あり・予約済みは申請できる)", () => {
    expect(initialSlots(statuses, [1])).toEqual([1]);
    expect(initialSlots(statuses, [2])).toEqual([2]);
    expect(initialSlots(statuses, [5])).toEqual([5]);
    expect(initialSlots({ ...ALL_FREE, 6: free }, [6])).toEqual([6]);
  });

  it("複数の枠: 全部にチェックが入る。順は小さい順、同じ枠は 1 回(続いていなくても、ここでは止めない)", () => {
    expect(initialSlots(statuses, [1, 2])).toEqual([1, 2]);
    expect(initialSlots(statuses, [6, 1, 6, 2])).toEqual([1, 2, 6]);
    expect(initialSlots(statuses, [1, 7])).toEqual([1, 7]);
  });

  it("授業・使用止めの枠は、チェックしない(URL を書き換えられても)。残りは入る", () => {
    expect(initialSlots(statuses, [3])).toEqual([]);
    expect(initialSlots(statuses, [4])).toEqual([]);
    expect(initialSlots(statuses, [1, 3, 4, 5])).toEqual([1, 5]);
  });

  it("枠の指定がない(教室名の下の「予約」から来た)・教室が未選択のときは、何もチェックしない", () => {
    expect(initialSlots(statuses, [])).toEqual([]);
    expect(initialSlots(null, [1])).toEqual([]);
    expect(initialSlots(null, [])).toEqual([]);
  });
});

describe("parseSlotNos (S06・S12 の ?slot=)", () => {
  it("「1,2,3」の形と、同じ名前を何回か付けた形の、どちらも読める", () => {
    expect(parseSlotNos("1,2,3")).toEqual([1, 2, 3]);
    expect(parseSlotNos(["1", "2"])).toEqual([1, 2]);
    expect(parseSlotNos(["1,2", "3"])).toEqual([1, 2, 3]);
    expect(parseSlotNos("5")).toEqual([5]);
  });

  it("小さい順で、同じ枠は 1 回。1〜8 以外・数でないものは、除く", () => {
    expect(parseSlotNos("8,1,1,3")).toEqual([1, 3, 8]);
    expect(parseSlotNos("0,9,-1,1.5,abc,,2")).toEqual([2]);
    expect(parseSlotNos(" 1 , 2 ")).toEqual([1, 2]);
    expect(parseSlotNos("1,2,3,4,5,6,7,8,9,10")).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);
  });

  it("指定がない・形が違うときは、空(何もチェックしない)", () => {
    for (const bad of [undefined, null, "", ",", 3, {}, [], [undefined]]) {
      expect(parseSlotNos(bad), String(bad)).toEqual([]);
    }
  });
});

describe("S04 のチェックを出す枠 (S06 で選べる枠と同じ)", () => {
  it("空き・仮予約あり・予約済みはチェックできる。授業・使用止めはできない", () => {
    for (const status of [
      { kind: "free" },
      { kind: "pending" },
      { kind: "reserved" },
    ] as const) {
      expect(isSelectable(status), status.kind).toBe(true);
    }
    for (const status of [
      { kind: "lesson", className: "A" },
      { kind: "blocked" },
    ] as const) {
      expect(isSelectable(status), status.kind).toBe(false);
    }
  });
});

describe("S04 のチェックを出す枠: 学生と、先生・管理者の違い", () => {
  it("学生は、予約済みを出さない。仮予約あり・空きは出す。授業・使用止めは出さない", () => {
    expect(isPickable({ kind: "free" }, false)).toBe(true);
    expect(isPickable({ kind: "pending" }, false)).toBe(true);
    expect(isPickable({ kind: "reserved" }, false)).toBe(false);
    expect(isPickable({ kind: "lesson", className: "A" }, false)).toBe(false);
    expect(isPickable({ kind: "blocked" }, false)).toBe(false);
  });

  it("先生・管理者は、予約済みも出す(S06 で選べる枠と同じ)。授業・使用止めは出さない", () => {
    for (const status of [
      { kind: "free" },
      { kind: "pending" },
      { kind: "reserved" },
    ] as const) {
      expect(isPickable(status, true), status.kind).toBe(true);
      expect(isPickable(status, true)).toBe(isSelectable(status));
    }
    expect(isPickable({ kind: "lesson", className: "A" }, true)).toBe(false);
    expect(isPickable({ kind: "blocked" }, true)).toBe(false);
  });
});

describe("予約画面の初めの日付 (S06・S12。日付がないとき)", () => {
  // 2026-12-09 は水曜。
  const at = (text: string) => new Date(`${text}+09:00`);
  const first = (
    text: string,
    closures: { startDate: string; endDate: string | null }[] = [],
  ) => firstApplicableDate(at(text), closures);

  it("水曜の 12:00 より前は木曜、12:00 以降は金曜(営業日の締めは、前の営業日の 12:00)", () => {
    expect(first("2026-12-09T11:59:00")).toBe("2026-12-10");
    expect(first("2026-12-09T12:00:00")).toBe("2026-12-11");
  });

  it("金曜の 12:00 以降は、土・日・月をとばして火曜。12:00 より前は、土日をとばして月曜", () => {
    expect(first("2026-12-11T12:00:00")).toBe("2026-12-15");
    expect(first("2026-12-11T11:59:00")).toBe("2026-12-14");
  });

  it("土曜・日曜に開いても、月曜の締めは金曜 12:00 なので、火曜", () => {
    expect(first("2026-12-12T09:00:00")).toBe("2026-12-15");
    expect(first("2026-12-13T09:00:00")).toBe("2026-12-15");
  });

  it("全校の休みの日は、営業日ではないので、とばす", () => {
    // 木曜・金曜が休み: 水曜の午前なら、月曜(締めは、休みの前の水曜 12:00)
    expect(
      first("2026-12-09T09:00:00", [
        { startDate: "2026-12-10", endDate: "2026-12-11" },
      ]),
    ).toBe("2026-12-14");
  });

  it("申請できる営業日が 30 日のうちにないときは null", () => {
    expect(
      first("2026-12-09T09:00:00", [
        { startDate: "2026-12-10", endDate: "2027-02-28" },
      ]),
    ).toBeNull();
  });

  it("返す日は、いつも申請できる日(checkApplicationDate が ok)", () => {
    for (const text of [
      "2026-12-09T09:00:00",
      "2026-12-09T13:00:00",
      "2026-12-11T13:00:00",
      "2026-12-12T09:00:00",
    ]) {
      const date = first(text);
      expect(date, text).not.toBeNull();
      expect(checkApplicationDate(date!, at(text), []).ok, text).toBe(true);
    }
  });
});

describe("空き教室の「前の日」「次の日」 (S04)", () => {
  // 今日は 2026-12-09。範囲は、今日〜30 日先(2027-01-08)。
  const today = "2026-12-09";

  it("1 日ずつ。土日や休みもとばさない", () => {
    expect(neighborDates("2026-12-11", today)).toEqual({
      prev: "2026-12-10",
      next: "2026-12-12",
    });
    expect(neighborDates("2026-12-14", today)).toEqual({
      prev: "2026-12-13",
      next: "2026-12-15",
    });
  });

  it("今日の「前の日」はなし、30 日先の「次の日」はなし(端)", () => {
    expect(neighborDates(today, today)).toEqual({
      prev: null,
      next: "2026-12-10",
    });
    expect(neighborDates("2027-01-08", today)).toEqual({
      prev: "2027-01-07",
      next: null,
    });
    expect(neighborDates("2027-01-07", today).next).toBe("2027-01-08");
    expect(neighborDates("2026-12-10", today).prev).toBe(today);
  });

  it("月・年をまたいでも 1 日ずつ", () => {
    expect(neighborDates("2026-12-31", today).next).toBe("2027-01-01");
    expect(neighborDates("2027-01-01", today).prev).toBe("2026-12-31");
  });
});

describe("S04 の「予約へ」の行き先 (room-select)", () => {
  const run = (roomId: string, date: string, ...slots: number[]) => ({
    roomId,
    date,
    slots: slots as SlotNo[],
  });

  it("選んだ件を ?e=教室.日付.枠,… で渡す。学生は申請 (S06)、先生・時間割管理者は代理入力 (S12)", () => {
    const runs = [run("r1", "2026-12-14", 1, 2), run("r2", "2026-12-16", 4)];
    expect(reserveEntriesHref({ runs, proxy: false })).toBe(
      "/reservations/new?e=r1.2026-12-14.12%2Cr2.2026-12-16.4",
    );
    expect(reserveEntriesHref({ runs, proxy: true })).toBe(
      "/teacher/reservations/new?e=r1.2026-12-14.12%2Cr2.2026-12-16.4",
    );
  });

  it("選んだ件がなければ、パラメータなし", () => {
    expect(reserveEntriesHref({ runs: [], proxy: false })).toBe(
      "/reservations/new",
    );
  });

  it("送ったものを、S06 の読み取りで戻すと、同じ件になる(往復)", () => {
    const runs = [run("r1", "2026-12-14", 1, 2), run("r2", "2026-12-16", 4)];
    const href = reserveEntriesHref({ runs, proxy: false });
    const e = new URL(href, "http://x").searchParams.get("e") ?? undefined;
    expect(parseEntriesParam(e)).toEqual(runs);
  });
});
