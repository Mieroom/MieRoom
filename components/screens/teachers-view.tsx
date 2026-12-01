import { Icon } from "@/components/ui/icon";
import {
  Badge,
  Callout,
  Card,
  EmptyState,
  FilterBar,
  Footnote,
  PageHeading,
} from "@/components/ui/parts";
import { MESSAGES } from "@/lib/messages";
import { TeacherSearch } from "./teacher-search";

// 先生の位置の 4 つの状態 (外部設計書 R7-2, 14-17 #19). unavailable: 位置を受け取れていない。
export type TeacherLocation =
  | { kind: "room"; room: string }
  | { kind: "out-of-area" }
  | { kind: "no-tag" }
  | { kind: "unavailable" };

export type TeacherRow = {
  id: string;
  name: string;
  location: TeacherLocation;
  /** 担当: クラス・教科と、その教室 (教室未定は 各教室) */
  assignments: { className: string; subject: string; rooms: string[] }[];
};

function LocationBox({ location }: { location: TeacherLocation }) {
  const title =
    location.kind === "room"
      ? location.room
      : location.kind === "out-of-area"
        ? "検知エリア外"
        : location.kind === "unavailable"
          ? "確認できません"
          : "位置情報なし";
  const note =
    location.kind === "room"
      ? "いま検知されている教室です"
      : location.kind === "out-of-area"
        ? "受信機に検知されていません(校外という意味ではありません)"
        : location.kind === "unavailable"
          ? "位置を受け取れていません"
          : "タグが登録されていません";
  // Only a real room is loud (large navy on the brand tint). 検知エリア外 and
  // 位置情報なし are quieter, so they do not read like a place.
  const isRoom = location.kind === "room";
  return (
    <div
      className={`flex items-center justify-between gap-2.5 rounded-[9px] p-3.5 ${isRoom ? "bg-brand-tint" : "bg-[#f6f8fc]"}`}
    >
      <div className="min-w-0">
        <strong
          className={
            isRoom
              ? "text-[19px] text-navy"
              : "text-[15px] font-semibold text-[#4a576c]"
          }
        >
          {title}
        </strong>
        <p className="mt-0.5 text-[11px] text-[#586579]">{note}</p>
      </div>
      {/* マークは、教室が出ているときのピンだけ。それ以外(検知エリア外・確認できません・位置情報なし)
          は、文字だけにする (2026-12-01)。 */}
      {isRoom && <Icon name="pin" size={23} className="text-navy" />}
    </div>
  );
}

// S05 先生一覧
export function TeachersView({
  teachers,
  query,
  basePath = "/teachers",
  miniGame = false,
}: {
  teachers: TeacherRow[];
  query: string;
  basePath?: string;
  /** ミニゲームを遊べる役割か (合言葉の入口を有効にする) */
  miniGame?: boolean;
}) {
  return (
    <>
      <PageHeading title="先生一覧" />
      {teachers.some((teacher) => teacher.location.kind === "unavailable") && (
        <Callout kind="warning" icon="info">
          {MESSAGES.MW002}
        </Callout>
      )}
      <FilterBar>
        <TeacherSearch query={query} basePath={basePath} miniGame={miniGame} />
      </FilterBar>
      <div className="my-3 text-xs text-muted">{teachers.length}人を表示</div>
      {teachers.length === 0 ? (
        <EmptyState title="先生が見つかりません" />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {teachers.map((teacher) => (
            <Card key={teacher.id} className="flex flex-col gap-4 p-5">
              <div className="flex items-center gap-3">
                <div className="min-w-0 text-[17px] font-bold">
                  {teacher.name}
                </div>
                {teacher.location.kind === "room" && (
                  <div className="ml-auto">
                    <Badge kind="available">検知中</Badge>
                  </div>
                )}
              </div>
              <LocationBox location={teacher.location} />
              {teacher.assignments.length > 0 && (
                // mt-auto: 担当 sits at the bottom, at the same height in every card of a row.
                <details className="group mt-auto text-xs">
                  <summary className="flex min-h-10 cursor-pointer list-none items-center gap-1.5 font-semibold text-brand-dark [&::-webkit-details-marker]:hidden">
                    <Icon
                      name="chevron"
                      size={14}
                      className="transition-transform group-open:rotate-90 motion-reduce:transition-none"
                    />
                    担当({teacher.assignments.length})
                  </summary>
                  <ul className="mt-1 flex flex-col gap-1 pl-5 text-muted">
                    {teacher.assignments.map((item) => (
                      <li key={`${item.className}/${item.subject}`}>
                        <span className="text-ink">{item.className}</span>{" "}
                        {item.subject}
                        <span className="ml-1.5">
                          ({item.rooms.join("、") || "各教室"})
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </Card>
          ))}
        </div>
      )}
      <Footnote>
        位置は受信機の検知に基づきます。相談できるかどうかを示すものではありません。
      </Footnote>
    </>
  );
}
