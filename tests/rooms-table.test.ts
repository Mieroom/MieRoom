import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RoomsTable } from "@/components/screens/rooms-table";
import type { RoomRow, SlotStatus } from "@/lib/domain/room-status";
import type { SlotNo } from "@/lib/domain/periods";

// S04 の時限表 (2026-12-10、2026-12-11): 「空き」の枠の下にチェック。選んだ枠は、日付・教室をまたいで残り、
// 「選んだ予約」の一覧と「予約へ(N件)」で S06 (先生・時間割管理者は S12) に渡る。「空き」はただの表示。
// 選んだ枠を持つのはブラウザの保存 (sessionStorage) なので、その動きはブラウザで確かめる。

const free: SlotStatus = { kind: "free" };
const slots = (over: Partial<Record<SlotNo, SlotStatus>>) =>
  Object.fromEntries(
    ([1, 2, 3, 4, 5, 6, 7, 8] as SlotNo[]).map((n) => [n, over[n] ?? free]),
  ) as Record<SlotNo, SlotStatus>;

const rooms: RoomRow[] = [
  {
    id: "r101",
    name: "101",
    building: "1階",
    kind: "FREE",
    note: null,
    slots: slots({
      3: { kind: "lesson", className: "医療情報1年" },
      4: { kind: "pending" },
      5: { kind: "reserved" },
      6: { kind: "blocked" },
    }),
  },
  {
    id: "r201",
    name: "201",
    building: null,
    kind: "FREE",
    note: null,
    slots: slots({}),
  },
];

const render = (canApply: boolean, canProxy = false) =>
  renderToStaticMarkup(
    createElement(RoomsTable, {
      rooms,
      date: "2026-12-14",
      today: "2026-12-11",
      canApply,
      canProxy,
    }),
  );

const checkboxes = (html: string) =>
  [...html.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].map((m) => m[0]);

describe("RoomsTable: 空きの枠の下のチェック", () => {
  it("学生: チェックが出るのは、授業・使用止め・予約済み以外の枠(空き・仮予約あり)", () => {
    const html = render(true);
    // 101: 空き 1・2・7・8 と、仮予約あり 4 の 5 枠。201: 8 枠すべて空き
    expect(checkboxes(html)).toHaveLength(5 + 8);
    expect(html).toContain('aria-label="101 1限前半を選ぶ"');
    expect(html).not.toContain('aria-label="101 2限前半を選ぶ"'); // 授業(3)
    expect(html).not.toContain('aria-label="101 3限後半を選ぶ"'); // 使用止め(6)
    expect(html).toContain('aria-label="101 2限後半を選ぶ"'); // 仮予約あり(4)
    expect(html).not.toContain('aria-label="101 3限前半を選ぶ"'); // 予約済み(5)
  });

  it("先生・時間割管理者: 授業・使用止め以外の枠に出る。予約済みにも出る", () => {
    const html = render(true, true);
    expect(checkboxes(html)).toHaveLength(6 + 8);
    expect(html).toContain('aria-label="101 3限前半を選ぶ"'); // 予約済み(5)
    expect(html).toContain('aria-label="101 2限後半を選ぶ"'); // 仮予約あり(4)
    expect(html).not.toContain('aria-label="101 2限前半を選ぶ"'); // 授業(3)
    expect(html).not.toContain('aria-label="101 3限後半を選ぶ"'); // 使用止め(6)
  });

  it("枠の名前つきのチェック(キーボード・読み上げ向け)。最初は、どれもチェックなし", () => {
    const boxes = checkboxes(render(true));
    for (const box of boxes) {
      expect(box).toMatch(/aria-label="\d+ [1-4]限(前半|後半)を選ぶ"/);
      expect(box).not.toContain("checked");
    }
  });

  it("「空き」は、リンクではなく、ただの表示(押しても動かない)。最初は、選んだ予約の一覧も、「予約へ」もない", () => {
    const html = render(true);
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("選んだ予約");
    expect(html).not.toContain("予約へ");
    expect(html.match(/空き/g)?.length).toBeGreaterThan(0);
  });

  it("申請できない日は、チェックを出さない(全部、ただの表示)", () => {
    const html = render(false);
    expect(checkboxes(html)).toHaveLength(0);
    expect(html).not.toContain("<a ");
  });

  it("授業の枠は、クラス名つきで出る。選べない枠は、グレーの背景", () => {
    const html = render(true);
    expect(html).toContain("医療情報1年");
    expect(html).toContain("bg-[#e6e9f0]");
  });
});
