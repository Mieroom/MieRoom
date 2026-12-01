"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-button";
import {
  Field,
  FormActions,
  choiceCheckedClass,
  readOnlyFieldClass,
  selectClass,
  textareaClass,
} from "@/components/ui/form";
import { Callout, Card } from "@/components/ui/parts";
import {
  PURPOSES,
  NOTE_MAX_LENGTH,
  OTHER_PURPOSE,
} from "@/lib/domain/reservation-core";
import { SLOTS, type PeriodNo, type SlotNo } from "@/lib/domain/periods";
import type { SlotStatus } from "@/lib/domain/room-status";
import { MESSAGES, SYSTEM_ERROR_MESSAGE } from "@/lib/messages";
import { RequesterField, type RequesterValue } from "./requester-field";
import { SlotBadge } from "./rooms-view";

type FieldName = "room" | "date" | "slots" | "purpose" | "note" | "requester";
type Issue = { code: string; field: FieldName; message: string };

const selectable = (status: SlotStatus) =>
  status.kind !== "lesson" && status.kind !== "blocked";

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

// The slots, purpose and note of S06 (申請) and S12 (代理入力). The server checks everything
// again; what is shown here is only to help. 選んだ枠に申請や予約があるときは警告を出す
// (MW101、MW102)。申請はできる。
export function ReservationForm({
  endpoint,
  successPath,
  roomId,
  date,
  periodNo,
  statuses,
  submitLabel,
  applicantLabel,
  mode,
  homeroomNotes,
}: {
  endpoint: string;
  successPath: string;
  roomId: string | null;
  date: string;
  periodNo: PeriodNo | null;
  statuses: Record<SlotNo, SlotStatus> | null;
  submitLabel: string;
  applicantLabel: string;
  mode: "apply" | "proxy";
  /** S12 only: for each slot, the classes behind MW203 */
  homeroomNotes?: Record<number, string[]>;
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState<Set<number>>(() =>
    statuses
      ? new Set(
          SLOTS.filter(
            (slot) =>
              slot.periodNo === periodNo && selectable(statuses[slot.no]),
          ).map((slot) => slot.no),
        )
      : new Set(),
  );
  const [purpose, setPurpose] = useState("");
  const [note, setNote] = useState("");
  // S12 (代理入力) のとき: 依頼者。登録済みの生徒を選ぶか、名前を文字で入れる。
  const [requester, setRequester] = useState<RequesterValue>({
    id: null,
    text: "",
  });
  const [busy, setBusy] = useState(false);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [question, setQuestion] = useState<string | null>(null);

  const errorOf = (field: FieldName) =>
    issues.find((issue) => issue.field === field)?.message;
  const kinds = new Set([...chosen].map((n) => statuses?.[n as SlotNo]?.kind));
  // MW203 (S12 only): the homeroom classes that have a lesson without a room at that time.
  const homeroomClasses = [
    ...new Set([...chosen].flatMap((n) => homeroomNotes?.[n] ?? [])),
  ];

  const submit = async (confirmed: boolean) => {
    if (busy || roomId === null) return;
    setBusy(true);
    setIssues([]);
    setQuestion(null);
    const result = await post(endpoint, {
      roomId,
      date,
      slots: [...chosen].sort((a, b) => a - b),
      purpose,
      note,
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
      router.push(`${successPath}?notice=${result.notice}`);
      return;
    }
    if (result.kind === "confirm") setQuestion(result.message);
    else setIssues(result.issues);
    setBusy(false);
  };

  return (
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
                const enabled = selectable(status);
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
              先に教室を選ぶと、枠の状態が出ます。
            </Callout>
          )}
          {errorOf("slots") && (
            <p role="alert" className="mt-2 text-[11px] text-red-ink">
              {errorOf("slots")}
            </p>
          )}
          {errorOf("room") && (
            <p role="alert" className="mt-2 text-[11px] text-red-ink">
              {errorOf("room")}
            </p>
          )}
          {errorOf("date") && (
            <p role="alert" className="mt-2 text-[11px] text-red-ink">
              {errorOf("date")}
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
          {mode === "proxy" && homeroomClasses.length > 0 && (
            <Callout kind="warning" className="mt-3">
              {MESSAGES.MW203(homeroomClasses.join("、"))}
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
              error={errorOf("requester")}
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
        <FormActions>
          <Button
            type="submit"
            variant="primary"
            disabled={busy || roomId === null || chosen.size === 0}
          >
            {submitLabel}
          </Button>
        </FormActions>
      </form>
      <ConfirmDialog
        open={question !== null}
        message={question ?? ""}
        busy={busy}
        onNo={() => setQuestion(null)}
        onYes={() => void submit(true)}
      />
    </Card>
  );
}
