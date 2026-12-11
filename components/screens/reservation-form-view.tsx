import { PageHeading } from "@/components/ui/parts";
import type { SlotNo } from "@/lib/domain/periods";
import type { SchoolClosure } from "@/lib/domain/reservation-rules";
import type { SlotStatus } from "@/lib/domain/room-status";
import { ReservationForm, type RoomOption } from "./reservation-form";

// S06 予約の申請 / S12 代理入力 (同じ項目・同じ規則。R4-9)。教室と日付も、入力欄と同じ部品の中にある
// (予約をまとめて申請するとき、日付を変えても、画面を読み込み直さないため。2026-12-10)。
export function ReservationFormView({
  mode,
  rooms,
  roomId,
  date,
  today,
  nowIso,
  closures,
  windowStatuses,
  slotNos,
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
  windowStatuses: Record<string, Record<SlotNo, SlotStatus>> | null;
  slotNos: SlotNo[];
  basePath: string;
  /** S12 only: 日付ごと、枠ごとに、MW203 の元のクラス */
  homeroomNotes?: Record<string, Record<number, string[]>>;
  /** S06: the signed-in person's name, shown in the read-only 申請者 box */
  applicantName?: string;
}) {
  // The heading, the notice and both cards share one readable width (about 900px), so
  // the labels, the slots and the submit button stay close together on wide screens.
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeading title={mode === "apply" ? "予約の申請" : "代理入力"} />
      <ReservationForm
        // 教室が変わると、画面ごと読み込み直す(枠の状態が別の教室になる)ので、入力も最初から。
        key={roomId ?? "none"}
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
        windowStatuses={windowStatuses}
        slotNos={slotNos}
        submitLabel={mode === "apply" ? "申請する" : "保存する"}
        applicantLabel={applicantName ?? "ログイン中の人"}
        homeroomNotes={homeroomNotes}
      />
    </div>
  );
}
