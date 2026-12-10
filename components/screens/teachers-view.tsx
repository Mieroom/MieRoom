import Link from "next/link";
import {
  Callout,
  EmptyState,
  FilterBar,
  Footnote,
  PageHeading,
} from "@/components/ui/parts";
import { MESSAGES } from "@/lib/messages";
import { TeacherCards } from "./teacher-cards";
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

/**
 * 「名前で絞る」の検索欄を、画面に出すか。出さない (2026-12-10): 先生の名前を知らない人が多く、一覧から探す
 * 使い方が中心なので。部品 (teacher-search.tsx) と、サーバー側の処理 (URL の ?q= で絞る、ミニゲームの合言葉で
 * ゲームへ移る) は、残している。出さない間も、URL の ?q= は使える (アドレスを直接打つ)。
 */
const SHOW_NAME_FILTER = false;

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
      {SHOW_NAME_FILTER && (
        <FilterBar>
          <TeacherSearch
            query={query}
            basePath={basePath}
            miniGame={miniGame}
          />
        </FilterBar>
      )}
      <div className="my-3 text-xs text-muted">
        {teachers.length}人を表示
        {/* 検索欄がないので、URL の ?q= で絞っているときは、やめるリンクを出す。 */}
        {!SHOW_NAME_FILTER && query !== "" && (
          <>
            <span className="ml-1">(「{query}」で絞り込み中)</span>
            <Link
              href={basePath}
              className="ml-2 font-semibold text-brand-dark underline"
            >
              絞り込みをやめる
            </Link>
          </>
        )}
      </div>
      {teachers.length === 0 ? (
        <EmptyState title="先生が見つかりません" />
      ) : (
        <TeacherCards teachers={teachers} />
      )}
      <Footnote>
        位置は受信機の検知に基づきます。相談できるかどうかを示すものではありません。
        ☆を押した先生は、上に固定します(このブラウザにだけ保存します)。
      </Footnote>
    </>
  );
}
