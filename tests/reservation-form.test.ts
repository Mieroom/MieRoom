import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SlotStatus } from "@/lib/domain/room-status";

// 予約の入力 (S06・S12) の、最初の表示 (2026-12-10)。「次の予約へ」「申請する」と、一覧(最初は出ない)。
// 操作(追加・×・まとめて送る)は、ブラウザで確かめた。ここでは、最初の形と、総合テストが頼る名前を守る。

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { ReservationForm } from "@/components/screens/reservation-form";

const TODAY = "2026-12-11";
const DATE = "2026-12-14";
const lesson: SlotStatus = { kind: "lesson", className: "医療情報1年" };

const render = (over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    createElement(ReservationForm, {
      mode: "apply",
      endpoint: "/reservations/apply",
      successPath: "/reservations",
      basePath: "/reservations/new",
      rooms: [
        { id: "r1", name: "201", building: "2階" },
        { id: "r2", name: "301", building: null },
      ],
      roomId: "r1",
      initialDate: DATE,
      today: TODAY,
      nowIso: "2026-12-11T00:00:00Z",
      closures: [],
      windows: { r1: { [DATE]: { 3: lesson, 4: lesson } }, r2: {} },
      slotNos: [],
      initialQueue: [],
      pickCount: 0,
      droppedSlots: 0,
      submitLabel: "申請する",
      applicantLabel: "山田 太郎",
      ...over,
    }),
  );

describe("ReservationForm の最初の表示", () => {
  it("入力欄は 1 つ。「次の予約へ」と「申請する」の 2 つのボタン。追加した予約の一覧は、まだ出ない", () => {
    const html = render();
    expect(html).toContain("次の予約へ");
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>申請する<\/button>/);
    expect(html).not.toContain("追加した予約");
    expect(html.match(/name="slots"/g)).toHaveLength(8);
    expect(html.match(/name="purpose"/g)).toHaveLength(1);
  });

  it("総合テストが頼る名前: 枠は「1限前半」を含む名前のチェック、用途は name=purpose、申請者の欄", () => {
    const html = render();
    expect(html).toContain("1限前半");
    expect(html).toContain('name="purpose"');
    expect(html).toContain("山田 太郎");
  });

  it("授業の枠は選べない(disabled)。空きの枠は選べる", () => {
    const html = render();
    const boxes = [...html.matchAll(/<input[^>]*name="slots"[^>]*>/g)].map(
      (m) => m[0],
    );
    expect(boxes.filter((b) => b.includes("disabled"))).toHaveLength(2);
    expect(boxes[2]).toContain("disabled"); // 2限前半 (slot 3)
    expect(boxes[0]).not.toContain("disabled");
  });

  it("日付は、今日から 30 日先まで。教室を選ぶ欄に、全部の教室が出る", () => {
    const html = render();
    expect(html).toContain('min="2026-12-11"');
    expect(html).toContain('max="2027-01-10"');
    expect(html).toContain("201(2階)");
    expect(html).toContain(">301<");
    expect(html).toContain('value="2026-12-14"');
  });

  it("枠の指定(S04 でチェックした枠)は、最初からチェックされる。授業の枠は除く", () => {
    const html = render({ slotNos: [1, 2, 3] });
    const boxes = [...html.matchAll(/<input[^>]*name="slots"[^>]*>/g)].map(
      (m) => m[0],
    );
    expect(boxes.filter((b) => b.includes("checked"))).toHaveLength(2);
    expect(boxes[0]).toContain("checked");
    expect(boxes[1]).toContain("checked");
    expect(boxes[2]).not.toContain("checked");
  });

  it("教室が未選択のときは、枠の代わりに案内。「申請する」は押せない(disabled)", () => {
    const html = render({ roomId: null, windows: null });
    expect(html).toContain("先に教室を選ぶと、枠の状態が出ます。");
    expect(html.match(/name="slots"/g)).toBeNull();
    expect(html).toMatch(
      /<button[^>]*disabled[^>]*type="submit"|<button[^>]*type="submit"[^>]*disabled/,
    );
  });

  it("代理入力: ボタンは「保存する」。依頼者の欄が出る。申請者の欄は出ない", () => {
    const html = render({
      mode: "proxy",
      endpoint: "/teacher/reservations/proxy",
      successPath: "/teacher/reservations",
      submitLabel: "保存する",
    });
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>保存する<\/button>/);
    expect(html).toContain("依頼者");
    expect(html).not.toContain("申請者");
  });

  it("締め切りの案内と、過ぎた日の確認(ME103)が、日付の下に出る", () => {
    expect(render()).toContain("締め切り: 12/11(金) 12:00 / 30日先まで");
    const past = render({ initialDate: "2026-12-10" });
    expect(past).toContain("過ぎた枠は申請できません。");
  });
});

describe("ReservationForm: S04 で選んだ予約(複数の教室・日付。2026-12-11)", () => {
  const queue = [
    { roomId: "r2", date: "2026-12-16", slots: [3, 4] as never },
    { roomId: "r1", date: "2026-12-17", slots: [1] as never },
  ];

  it("あとの件は「これから入力する予約」に、教室名・日付・枠つきで出る。申請は押せない(全部入力するまで)", () => {
    const html = render({ initialQueue: queue });
    expect(html).toContain("これから入力する予約(2件)");
    expect(html).toContain("301 12/16(水)");
    expect(html).toContain("201 12/17(木)");
    expect(html).toMatch(
      /<button[^>]*disabled[^>]*type="submit"|<button[^>]*type="submit"[^>]*disabled/,
    );
    expect(html).toContain("あと2件あります");
    // 件数は、まだ入力していない件も数える(入力欄の 1 件目は、枠が選ばれていれば数える)
    expect(html).toContain("申請する(2件)");
  });

  it("あとの件がなければ、その欄も案内も出ない", () => {
    const html = render({ slotNos: [1] });
    expect(html).not.toContain("これから入力する予約");
    expect(html).not.toContain("あと");
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*type="submit"/);
  });

  it("外した枠があれば、その数を知らせる。なければ出ない", () => {
    expect(render({ droppedSlots: 2 })).toContain("いまは選べない枠");
    expect(render({ droppedSlots: 2 })).toContain("2つあったので、外しました");
    expect(render()).not.toContain("いまは選べない枠");
  });

  it("教室の欄は、押せる(追加した予約があるときに押せることは、ブラウザで確かめる)", () => {
    const html = render();
    const select = html.match(/<select[^>]*name="room"[^>]*>/)?.[0] ?? "";
    expect(select).not.toMatch(/\sdisabled(=|\s|>)/);
  });

  it("教室ごとに枠の状態が違う(別の教室は、授業の枠がなければ、全部選べる)", () => {
    const html = render({ roomId: "r2", windows: { r1: {}, r2: {} } });
    const boxes = [...html.matchAll(/<input[^>]*name="slots"[^>]*>/g)].map(
      (m) => m[0],
    );
    expect(boxes.filter((b) => b.includes("disabled"))).toHaveLength(0);
  });
});

describe("ReservationForm: S04 でチェックして来たときの件数 (2026-12-11)", () => {
  // Tailwind のクラス名(disabled:opacity-50 など)と区別するため、属性(disabled="")だけを見る。
  const isDisabled = (tag: string) => /\sdisabled=""/.test(tag);
  const nextButton = (html: string) =>
    html.match(/<button[^>]*>次の予約へ<\/button>/)?.[0] ?? "";
  const submitButton = (html: string) =>
    html.match(/<button[^>]*type="submit"[^>]*>/)?.[0] ?? "";

  it("1 件だけ選んで来た(次の件なし)ときは、「次の予約へ」は押せず、案内が出る。申請は押せる", () => {
    const html = render({ slotNos: [1], pickCount: 1 });
    expect(nextButton(html)).not.toBe("");
    expect(isDisabled(nextButton(html))).toBe(true);
    expect(html).toContain("もう一度 S04");
    expect(isDisabled(submitButton(html))).toBe(false);
  });

  it("2 件選んで来て、まだ次の件があるときは、「次の予約へ」を押せる。申請は、全部入力するまで押せない", () => {
    const html = render({
      slotNos: [1],
      pickCount: 2,
      initialQueue: [{ roomId: "r2", date: DATE, slots: [5] }],
    });
    expect(nextButton(html)).not.toBe("");
    expect(isDisabled(nextButton(html))).toBe(false);
    expect(html).not.toContain("もう一度 S04");
    expect(isDisabled(submitButton(html))).toBe(true);
  });

  it("チェックなしで開いたときは、枠を選んでいれば「次の予約へ」を押せる。案内は出ない", () => {
    const html = render({ slotNos: [1], pickCount: 0 });
    expect(isDisabled(nextButton(html))).toBe(false);
    expect(html).not.toContain("もう一度 S04");
  });
});
