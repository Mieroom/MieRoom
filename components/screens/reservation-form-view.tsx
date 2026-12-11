import { PageHeading } from "@/components/ui/parts";
import type { SlotNo } from "@/lib/domain/periods";
import type { SchoolClosure } from "@/lib/domain/reservation-rules";
import type { Run } from "@/lib/domain/room-picks";
import type { RoomWindows } from "@/lib/domain/room-window";
import { ReservationForm, type RoomOption } from "./reservation-form";

// S06 予約の申請 / S12 代理入力 (同じ項目・同じ規則。R4-9)。教室と日付も、入力欄と同じ部品の中にある
// (予約をまとめて申請するとき、教室も日付も、画面を読み込み直さずに変えるため。2026-12-10、2026-12-11)。
export function ReservationFormView({
  mode,
  rooms,
  roomId,
  date,
  today,
  nowIso,
  closures,
  windows,
  slotNos,
  queue = [],
  droppedSlots = 0,
  basePath,
  homeroomNotes,
  applicantName,
}: {
  mode: "apply" | "proxy";
  rooms: RoomOption[];
  roomId: string | null;
  /** 最初に出す日付 */
  date: string;
  today: string;
  nowIso: string;
  closures: SchoolClosure[];
  /** 全部の教室の、今日から 30 日先までの、空きでない枠 */
  windows: RoomWindows | null;
  slotNos: SlotNo[];
  /** S04 で選んだ、入力欄に出す件のあとの件(用途はまだない。順に入力欄に出る) */
  queue?: Run[];
  /** S04 で選んだ枠のうち、いまは選べなくなって外した数 */
  droppedSlots?: number;
  basePath: string;
  /** S12 only: 教室ごと、日付ごと、枠ごとに、MW203 の元のクラス */
  homeroomNotes?: Record<string, Record<string, Record<number, string[]>>>;
  /** S06: the signed-in person's name, shown in the read-only 申請者 box */
  applicantName?: string;
}) {
  // The heading, the notice and both cards share one readable width (about 900px), so
  // the labels, the slots and the submit button stay close together on wide screens.
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeading title={mode === "apply" ? "予約の申請" : "代理入力"} />
      <ReservationForm
        mode={mode}
        endpoint={
          mode === "apply"
            ? "/reservations/apply"
            : "/teacher/reservations/proxy"
        }
        successPath={
          mode === "apply" ? "/reservations" : "/teacher/reservations"
        }
        basePath={basePath}
        rooms={rooms}
        roomId={roomId}
        initialDate={date}
        today={today}
        nowIso={nowIso}
        closures={closures}
        windows={windows}
        slotNos={slotNos}
        initialQueue={queue}
        droppedSlots={droppedSlots}
        submitLabel={mode === "apply" ? "申請する" : "保存する"}
        applicantLabel={applicantName ?? "ログイン中の人"}
        homeroomNotes={homeroomNotes}
      />
    </div>
  );
}
