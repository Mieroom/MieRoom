// 時限と枠 (外部設計書 R3-1). The same for every class, fixed by the school.

export type PeriodNo = 1 | 2 | 3 | 4;
export type SlotNo = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export type Period = {
  no: PeriodNo;
  label: string;
  start: string;
  middle: string;
  end: string;
};

export type Slot = {
  no: SlotNo;
  periodNo: PeriodNo;
  half: "前半" | "後半";
  label: string;
  start: string;
  end: string;
};

export const PERIODS: readonly Period[] = [
  { no: 1, label: "1限", start: "9:15", middle: "10:00", end: "10:45" },
  { no: 2, label: "2限", start: "11:00", middle: "11:45", end: "12:30" },
  { no: 3, label: "3限", start: "13:30", middle: "14:15", end: "15:00" },
  { no: 4, label: "4限", start: "15:15", middle: "16:00", end: "16:45" },
];

export const SLOTS: readonly Slot[] = PERIODS.flatMap((period) => [
  {
    no: ((period.no - 1) * 2 + 1) as SlotNo,
    periodNo: period.no,
    half: "前半" as const,
    label: `${period.label}前半`,
    start: period.start,
    end: period.middle,
  },
  {
    no: ((period.no - 1) * 2 + 2) as SlotNo,
    periodNo: period.no,
    half: "後半" as const,
    label: `${period.label}後半`,
    start: period.middle,
    end: period.end,
  },
]);

export function toMinutes(time: string): number {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}

/** The two slots of a period: 前半 and 後半. */
export function slotsOfPeriod(periodNo: PeriodNo): [Slot, Slot] {
  return [SLOTS[(periodNo - 1) * 2], SLOTS[(periodNo - 1) * 2 + 1]];
}

/** The period running at this minute, if any. */
export function periodAt(minutes: number): Period | null {
  return (
    PERIODS.find(
      (period) =>
        minutes >= toMinutes(period.start) && minutes < toMinutes(period.end),
    ) ?? null
  );
}

/** S06: ?slot=1..8 (one slot); anything else is no slot. */
export function parseSlotNo(value: unknown): SlotNo | null {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 && number <= 8
    ? (number as SlotNo)
    : null;
}

/**
 * S06・S12: ?slot=1,2,3 (the slots checked on S04). A list "1,2,3" or the parameter given more than
 * once. Anything that is not 1..8 is left out; each slot once, in order (最大 8).
 */
export function parseSlotNos(value: unknown): SlotNo[] {
  const parts = (Array.isArray(value) ? value : [value]).flatMap((item) =>
    typeof item === "string" ? item.split(",") : [],
  );
  const found = new Set<SlotNo>();
  for (const part of parts) {
    const slot = parseSlotNo(part.trim() === "" ? null : part.trim());
    if (slot !== null) found.add(slot);
  }
  return [...found].sort((a, b) => a - b);
}
