"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-button";
import {
  Field,
  FormActions,
  choiceCheckedClass,
  fieldClass,
  readOnlyFieldClass,
  selectClass,
  textareaClass,
} from "@/components/ui/form";
import { Icon } from "@/components/ui/icon";
import { Callout, Card } from "@/components/ui/parts";
import { SLOTS, type SlotNo } from "@/lib/domain/periods";
import {
  ISSUE_FIELD,
  MAX_RESERVATION_ENTRIES,
  canGoNext,
  pendingEntry,
  entriesToSend,
  overlapMessage,
  overlappingEntries,
  removeEntry,
  submitButtonLabel,
  withEntryPrefix,
  type BatchEntry,
  type IssueField,
} from "@/lib/domain/reservation-batch";
import {
  NOTE_MAX_LENGTH,
  OTHER_PURPOSE,
  PURPOSES,
  checkApplication,
  slotRangeText,
} from "@/lib/domain/reservation-core";
import {
  checkApplicationDate,
  type SchoolClosure,
} from "@/lib/domain/reservation-rules";
import { applicationMessage } from "@/lib/domain/reservation-text";
import { ALL_FREE, initialSlots, isSelectable } from "@/lib/domain/room-status";
import type { Run } from "@/lib/domain/room-picks";
import { statusesOf, type RoomWindows } from "@/lib/domain/room-window";
import { addDays, formatDate } from "@/lib/domain/school-date";
import { MESSAGES, SYSTEM_ERROR_MESSAGE } from "@/lib/messages";
import { clearPicks } from "./pick-store";
import { RequesterField, type RequesterValue } from "./requester-field";
import { SlotBadge } from "./slot-parts";

type Issue = {
  code: string;
  field: IssueField;
  message: string;
  /** まとめて申請したとき、どの件か(0 から数える。送った件の並びで) */
  entry?: number;
};

async function post(
  endpoint: string,
  body: unknown,
): Promise<
  | { kind: "ok"; notice: string }
  | { kind: "confirm"; message: string }
  | { kind: "issues"; issues: Issue[] }
> {
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data: unknown = await response.json().catch(() => null);
    const record =
      typeof data === "object" && data !== null
        ? (data as Record<string, unknown>)
        : {};
    if (response.ok && typeof record.notice === "string") {
      return { kind: "ok", notice: record.notice };
    }
    // MC201: the server asks first (an approved reservation is on the same slots).
    if (
      response.status === 409 &&
      record.confirm === true &&
      typeof record.message === "string"
    ) {
      return { kind: "confirm", message: record.message };
    }
    if (Array.isArray(record.issues)) {
      return { kind: "issues", issues: record.issues as Issue[] };
    }
    const message =
      typeof record.message === "string"
        ? record.message
        : SYSTEM_ERROR_MESSAGE;
    return {
      kind: "issues",
      issues: [{ code: "", field: "slots", message }],
    };
  } catch {
    return {
      kind: "issues",
      issues: [{ code: "ME901", field: "slots", message: MESSAGES.ME901 }],
    };
  }
}

export type RoomOption = { id: string; name: string; building: string | null };

/** 1 行の文: 302 12/10(木) 1限前半〜1限後半(9:15-10:45) */
function entryText(
  entry: { roomId: string; date: string; slots: SlotNo[] },
  today: string,
  rooms: readonly RoomOption[],
): string {
  const name = rooms.find((room) => room.id === entry.roomId)?.name;
  return `${name ? `${name} ` : ""}${formatDate(entry.date, today)} ${slotRangeText(entry.slots)}`;
}

// S06 (申請) と S12 (代理入力) の入力。詳細の入力欄は 1 つ。「次の予約へ」で、いまの内容を一覧に追加して、
// 用途と備考を空にする(教室・日付・枠は残す。次は、教室・日付・枠を変えるか、用途を入れる)。教室は、件ごとに
// 変えられる(2026-12-11)。S04 で選んだ予約が複数あるときは、「次の予約へ」で、次の件が入力欄に出る(用途は空)。
// 一覧の各行の × で、申請する前に消せる。「申請する」で、一覧と入力欄をまとめて送る(最大 10 件。1 件でも確認に
// 通らなければ、全部断る)。1 件だけなら、そのまま「申請する」。確認は、サーバーが、全部をもう一度行う。
// ここで出すのは、手助け。選んだ枠に申請や予約があるときは警告 (MW101、MW102)。
export function ReservationForm({
  mode,
  endpoint,
  successPath,
  rooms,
  roomId: initialRoomId,
  initialDate,
  today,
  nowIso,
  closures,
  windows,
  slotNos,
  initialQueue,
  pickCount,
  droppedSlots,
  submitLabel,
  applicantLabel,
}: {
  mode: "apply" | "proxy";
  endpoint: string;
  successPath: string;
  basePath: string;
  rooms: RoomOption[];
  roomId: string | null;
  initialDate: string;
  today: string;
  /** サーバーが画面を作った時刻。締め切りの表示に使う(サーバーが、送られたときに、もう一度確かめる)。 */
  nowIso: string;
  closures: SchoolClosure[];
  /** 全部の教室の、今日から 30 日先までの、空きでない枠 */
  windows: RoomWindows | null;
  slotNos: SlotNo[];
  /** S04 で選んだ、最初の件のあとの件(入力欄に出す順)。 */
  initialQueue: Run[];
  /** S04 でチェックして来た件数(0 = チェックなしで開いた)。チェックして来たときは、この件数までしか登録できない。 */
  pickCount: number;
  /** S04 で選んだ枠のうち、いまは選べなくなって外した数 */
  droppedSlots: number;
  submitLabel: string;
  applicantLabel: string;
}) {
  const router = useRouter();
  const now = useMemo(() => new Date(nowIso), [nowIso]);
  const [roomId, setRoomId] = useState(initialRoomId ?? "");
  const [date, setDate] = useState(initialDate);
  const statuses = statusesOf(windows, roomId, date, today);
  const [chosen, setChosen] = useState<Set<number>>(
    () =>
      new Set(
        initialSlots(
          statusesOf(windows, initialRoomId ?? "", initialDate, today),
          slotNos,
        ),
      ),
  );
  // S04 で選んだ、これから入力する件(入力欄に出す順。用途はまだない)
  const [queue, setQueue] = useState<Run[]>(initialQueue);
  const [purpose, setPurpose] = useState("");
  const [note, setNote] = useState("");
  // 追加した予約(「次の予約へ」で足したもの)
  const [staged, setStaged] = useState<BatchEntry[]>([]);
  // S12 (代理入力) のとき: 依頼者。登録済みの生徒を選ぶか、名前を文字で入れる。全部の件で共通。
  const [requester, setRequester] = useState<RequesterValue>({
    id: null,
    text: "",
  });
  const [busy, setBusy] = useState(false);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [question, setQuestion] = useState<string | null>(null);

  const check = checkApplicationDate(date, now, closures);
  const dateError = check.ok
    ? undefined
    : check.code === "ME101"
      ? MESSAGES.ME101(
          formatDate(date, today),
          formatDate(check.deadlineDate, today),
        )
      : check.code === "ME102"
        ? MESSAGES.ME102(formatDate(addDays(today, 30), today))
        : MESSAGES.ME103;

  const errorOf = (field: IssueField) =>
    issues.find((issue) => issue.field === field && issue.entry === undefined)
      ?.message;
  const kinds = new Set([...chosen].map((n) => statuses?.[n as SlotNo]?.kind));
  /** いまの入力欄の内容(枠を選んでいなければ、入力欄は「空」)。 */
  const current = pendingEntry(staged, {
    roomId,
    date,
    slots: chosen,
    purpose,
    note,
  });
  const total = staged.length + (current ? 1 : 0);
  const canNext = canGoNext({
    stagedCount: staged.length,
    current,
    queueCount: queue.length,
    pickCount,
  });
  // S04 でチェックして来て、選んだ件数に達した(「次の予約へ」は押せない。申請・保存だけ)
  const pickLimitReached =
    pickCount > 0 && queue.length === 0 && staged.length + 1 >= pickCount;
  // 画面に出す件数: S04 で選んで、まだ入力していない件も入れる(申請は、全部入力してから)。
  const shown = total + queue.length;

  /** サーバーと同じ規則 (R4-2〜R4-5) で、ブラウザでも先に確かめる(手助け。サーバーがもう一度確かめる)。 */
  const localIssues = (entries: BatchEntry[]): Issue[] => {
    const found: Issue[] = [];
    const many = entries.length > 1;
    const manyRooms = new Set(entries.map((entry) => entry.roomId)).size > 1;
    const reportedRooms = new Set<string>();
    entries.forEach((entry, index) => {
      const room = rooms.find((item) => item.id === entry.roomId);
      for (const issue of checkApplication({
        roomActive: room !== undefined,
        date: entry.date,
        slots: entry.slots,
        purpose: entry.purpose,
        note: entry.note,
        slotStatuses:
          statusesOf(windows, entry.roomId, entry.date, today) ?? ALL_FREE,
        now,
        closures,
      })) {
        // 教室のことは、教室ごとに 1 回だけ
        if (issue.code === "ME109") {
          if (reportedRooms.has(entry.roomId)) continue;
          reportedRooms.add(entry.roomId);
        }
        found.push({
          code: issue.code,
          field: ISSUE_FIELD[issue.code] ?? "general",
          message: withEntryPrefix(
            applicationMessage(issue, { date: entry.date, today }),
            index,
            entries.length,
            entry.date,
            today,
            manyRooms ? room?.name : undefined,
          ),
          ...(many ? { entry: index } : {}),
        });
      }
    });
    for (const [a, b] of overlappingEntries(entries)) {
      found.push({
        code: "ME112",
        field: "slots",
        message: overlapMessage(a, b),
        entry: b,
      });
    }
    return found;
  };

  /** 教室・日付を変えたとき: 選んだ枠のうち、新しい教室・日でも選べるもの(授業・使用止めでないもの)は残す。 */
  const moveTo = (nextRoomId: string, nextDate: string, slots: number[]) => {
    setRoomId(nextRoomId);
    setDate(nextDate);
    setChosen(
      new Set(
        initialSlots(
          statusesOf(windows, nextRoomId, nextDate, today),
          slots as SlotNo[],
        ),
      ),
    );
    setIssues([]);
  };

  /** 「次の予約へ」: いまの内容を確かめて、一覧に足す。S04 の次の件があればそれを出し、なければ枠と用途・備考を空にする(教室・日付は残す)。 */
  const addToList = () => {
    if (busy || !canNext) return;
    if (current === null) return;
    const found = localIssues([...staged, current]).filter(
      // 追加するのは、いまの内容。確認は、いまの内容についてだけ見せる。
      (issue) => (issue.entry ?? 0) === staged.length || staged.length === 0,
    );
    if (found.length > 0) {
      setIssues(found);
      return;
    }
    setIssues([]);
    setStaged([...staged, current]);
    setPurpose("");
    setNote("");
    // S04 で選んだ件が残っていれば、次の件を入力欄に出す(チェックした枠のまま)。
    // なければ(手で足す新しい予約)、枠のチェックは外す(教室と日付は残す)。
    const [next, ...rest] = queue;
    if (next) {
      setQueue(rest);
      moveTo(next.roomId, next.date, next.slots);
    } else {
      setChosen(new Set());
    }
  };

  const removeQueueAt = (index: number) => {
    setQueue(queue.filter((_, i) => i !== index));
    setIssues([]);
  };

  const removeAt = (index: number) => {
    setStaged(removeEntry(staged, index));
    setIssues([]);
  };

  const submit = async (confirmed: boolean) => {
    if (busy || roomId === "" || total === 0 || queue.length > 0) return;
    if (total > MAX_RESERVATION_ENTRIES) {
      setIssues([
        {
          code: "",
          field: "general",
          message: `1 回にまとめて申請できるのは、${MAX_RESERVATION_ENTRIES}件までです。`,
        },
      ]);
      return;
    }
    const entries = entriesToSend(staged, current);
    if (!confirmed) {
      const found = localIssues(entries);
      if (found.length > 0) {
        setIssues(found);
        return;
      }
    }
    setBusy(true);
    setIssues([]);
    setQuestion(null);
    const result = await post(endpoint, {
      entries,
      ...(mode === "proxy"
        ? {
            confirmed,
            ...(requester.id !== null
              ? { requesterId: requester.id }
              : { requesterName: requester.text }),
          }
        : {}),
    });
    if (result.kind === "ok") {
      clearPicks(); // S04 で選んだ枠は、使い終わった
      router.push(`${successPath}?notice=${result.notice}`);
      return;
    }
    if (result.kind === "confirm") setQuestion(result.message);
    else setIssues(result.issues);
    setBusy(false);
  };

  const listIssues = issues.filter(
    (issue) => issue.entry !== undefined || issue.field === "general",
  );
  const badEntries = new Set(
    issues.flatMap((issue) => (issue.entry === undefined ? [] : [issue.entry])),
  );

  return (
    <>
      {droppedSlots > 0 && (
        <Callout kind="warning" className="mb-4">
          S04 で選んだ枠のうち、いまは選べない枠(授業・使用止めなど)が
          {droppedSlots}
          つあったので、外しました。
        </Callout>
      )}
      <Card className="mb-4 p-5 sm:p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="教室" required error={errorOf("room")}>
            <select
              name="room"
              value={roomId}
              onChange={(event) =>
                moveTo(event.target.value, date, [...chosen])
              }
              className={selectClass}
            >
              <option value="">選んでください</option>
              {rooms.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                  {item.building ? `(${item.building})` : ""}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="日付"
            required
            help={`締め切り: ${formatDate(check.deadlineDate, today)} 12:00 / 30日先まで`}
            error={dateError}
          >
            <input
              type="date"
              name="date"
              min={today}
              max={addDays(today, 30)}
              value={date}
              onChange={(event) =>
                moveTo(roomId, event.target.value, [...chosen])
              }
              className={fieldClass}
            />
          </Field>
        </div>
      </Card>

      <Card className="p-5 sm:p-6">
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(false);
          }}
        >
          <fieldset>
            <legend className="mb-2 text-xs font-semibold">
              枠<span className="ml-1.5 text-[11px] text-[#a3101f]">必須</span>
              <span className="ml-2 font-normal text-muted">
                続けて選んでください
              </span>
            </legend>
            {statuses ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {SLOTS.map((slot) => {
                  const status = statuses[slot.no];
                  const enabled = isSelectable(status);
                  return (
                    <label
                      key={slot.no}
                      className={`flex items-center gap-2.5 rounded-lg border border-line p-3 text-xs ${
                        enabled
                          ? `cursor-pointer bg-white hover:border-[#8a96ad] ${choiceCheckedClass}`
                          : "cursor-not-allowed bg-[#f6f8fc]"
                      }`}
                    >
                      <input
                        type="checkbox"
                        name="slots"
                        value={slot.no}
                        disabled={!enabled}
                        className="size-4 shrink-0 accent-brand"
                        checked={chosen.has(slot.no)}
                        onChange={(event) => {
                          const next = new Set(chosen);
                          if (event.target.checked) next.add(slot.no);
                          else next.delete(slot.no);
                          setChosen(next);
                        }}
                      />
                      <span className="min-w-0">
                        <span
                          className={`block font-semibold ${enabled ? "" : "text-[#586579]"}`}
                        >
                          {slot.label}
                        </span>
                        <span className="block text-[11px] text-muted">
                          {slot.start}-{slot.end}
                        </span>
                      </span>
                      <span className="ml-auto">
                        <SlotBadge status={status} />
                      </span>
                    </label>
                  );
                })}
              </div>
            ) : (
              <Callout kind="neutral" className="">
                {roomId === ""
                  ? "先に教室を選ぶと、枠の状態が出ます。"
                  : "この日付の枠の状態は出せません。日付を確かめてください。"}
              </Callout>
            )}
            {errorOf("slots") && (
              <p role="alert" className="mt-2 text-[11px] text-red-ink">
                {errorOf("slots")}
              </p>
            )}
            {mode === "apply" && kinds.has("pending") && (
              <Callout kind="warning" className="mt-3">
                {MESSAGES.MW101}
              </Callout>
            )}
            {kinds.has("reserved") && (
              <Callout kind="warning" className="mt-3">
                {mode === "apply" ? MESSAGES.MW102 : MESSAGES.MW202}
              </Callout>
            )}
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="用途" required error={errorOf("purpose")}>
              <select
                name="purpose"
                value={purpose}
                onChange={(event) => setPurpose(event.target.value)}
                className={selectClass}
              >
                <option value="" disabled>
                  選んでください
                </option>
                {PURPOSES.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </Field>
            {mode === "proxy" ? (
              <RequesterField
                value={requester}
                onChange={setRequester}
                error={issues.find((i) => i.field === "requester")?.message}
              />
            ) : (
              <Field label="申請者">
                <input
                  readOnly
                  value={applicantLabel}
                  className={readOnlyFieldClass}
                />
              </Field>
            )}
            <Field
              label="備考"
              full
              required={purpose === OTHER_PURPOSE}
              help={
                purpose === OTHER_PURPOSE
                  ? `用途が「その他」のときは、入力してください(${NOTE_MAX_LENGTH}文字まで)`
                  : `${NOTE_MAX_LENGTH}文字まで`
              }
              error={errorOf("note")}
            >
              <textarea
                name="note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                className={textareaClass}
              />
            </Field>
          </div>

          {queue.length > 0 && (
            <section
              aria-label="これから入力する予約"
              className="flex flex-col gap-2 rounded-lg border border-line bg-[#f6f8fc] p-3"
            >
              <h2 className="text-xs font-semibold">
                これから入力する予約({queue.length}件)
                <span className="ml-2 font-normal text-muted">
                  S04
                  で選んだ予約です。いまの予約を入れて「次の予約へ」を押すと、順に入力欄に出ます
                </span>
              </h2>
              <ol className="flex flex-col gap-2">
                {queue.map((run, index) => (
                  <li
                    key={`${run.roomId}-${run.date}-${run.slots.join("")}-${index}`}
                    className="flex items-start gap-3 rounded-lg border border-line bg-white p-3 text-xs"
                  >
                    <span className="mt-0.5 font-semibold text-muted">
                      {staged.length + (current ? 1 : 0) + index + 1}
                    </span>
                    <span className="min-w-0 flex-1 font-semibold">
                      {entryText(run, today, rooms)}
                    </span>
                    <button
                      type="button"
                      aria-label={`${entryText(run, today, rooms)}を外す`}
                      title="この予約を外す"
                      onClick={() => removeQueueAt(index)}
                      className="-m-1 grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg text-[#586579] hover:bg-[#edf0f5] hover:text-red-ink"
                    >
                      <Icon name="close" size={16} />
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {staged.length > 0 && (
            <section
              aria-label="追加した予約"
              className="flex flex-col gap-2 rounded-lg border border-line bg-[#f6f8fc] p-3"
            >
              <h2 className="text-xs font-semibold">
                追加した予約({staged.length}件)
                <span className="ml-2 font-normal text-muted">
                  ×で、申請する前に消せます
                </span>
              </h2>
              <ol className="flex flex-col gap-2">
                {staged.map((entry, index) => (
                  <li
                    key={`${entry.roomId}-${entry.date}-${entry.slots.join("")}-${index}`}
                    className={`flex items-start gap-3 rounded-lg border bg-white p-3 text-xs ${
                      badEntries.has(index) ? "border-red-ink" : "border-line"
                    }`}
                  >
                    <span className="mt-0.5 font-semibold text-muted">
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">
                        {entryText(entry, today, rooms)}
                      </span>
                      <span className="block text-muted">
                        {entry.purpose}
                        {entry.note && ` / ${entry.note}`}
                      </span>
                    </span>
                    <button
                      type="button"
                      aria-label={`${index + 1}件目(${entryText(entry, today, rooms)})を消す`}
                      title="この予約を消す"
                      onClick={() => removeAt(index)}
                      className="-m-1 grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg text-[#586579] hover:bg-[#edf0f5] hover:text-red-ink"
                    >
                      <Icon name="close" size={16} />
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {listIssues.length > 0 && (
            <div
              role="alert"
              className="rounded-lg border border-red-ink bg-white p-3 text-xs text-red-ink"
            >
              <p className="font-semibold">
                申請できない予約があります。直してから、もう一度押してください。
              </p>
              <ul className="mt-1 list-disc pl-5">
                {listIssues.map((issue, index) => (
                  <li key={index}>{issue.message}</li>
                ))}
              </ul>
            </div>
          )}

          <FormActions>
            <Button
              type="button"
              disabled={busy || roomId === "" || !canNext}
              onClick={addToList}
            >
              次の予約へ
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={
                busy || roomId === "" || total === 0 || queue.length > 0
              }
            >
              {submitButtonLabel(submitLabel, shown)}
            </Button>
          </FormActions>
          {queue.length > 0 && (
            <p className="text-[11px] text-muted">
              S04 で選んだ予約が、あと{queue.length}
              件あります。「次の予約へ」で入力を続けるか、×で外すと、申請できます。
            </p>
          )}
          {pickLimitReached && (
            <p className="text-[11px] text-muted">
              S04 で選んだ{pickCount}
              件です。続けて予約するときは、登録のあと、もう一度 S04
              から選んでください。
            </p>
          )}
          {staged.length >= MAX_RESERVATION_ENTRIES && (
            <p className="text-[11px] text-muted">
              まとめて申請できるのは、{MAX_RESERVATION_ENTRIES}
              件までです。
            </p>
          )}
        </form>
        <ConfirmDialog
          open={question !== null}
          message={question ?? ""}
          busy={busy}
          onNo={() => setQuestion(null)}
          onYes={() => void submit(true)}
        />
      </Card>
    </>
  );
}
