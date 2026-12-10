"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { filterSelectClass } from "@/components/ui/form";
import {
  MY_CLASS_COOKIE,
  MY_CLASS_COOKIE_MAX_AGE,
  myClassCookieValue,
} from "@/lib/domain/my-class";

// 自分のクラス (外部設計書 R6-1): kept in this browser with the school year it was
// chosen in. The choice travels in the URL, and is also written to a cookie (the class id
// and the year only) so that the server can render the right class on the first load,
// without showing the first class for a moment (2026-12-10).

const STORAGE_KEY = "mieroom.myClass";

type Stored = { classId: string; fiscalYear: number };

function readStored(): Stored | null {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "null",
    );
    if (
      typeof value === "object" &&
      value !== null &&
      "classId" in value &&
      "fiscalYear" in value &&
      typeof value.classId === "string" &&
      typeof value.fiscalYear === "number"
    ) {
      return { classId: value.classId, fiscalYear: value.fiscalYear };
    }
  } catch {
    // Storage can be blocked or hold something else: treated as not chosen.
  }
  return null;
}

function writeCookie(value: Stored | null) {
  const attributes = `Path=/; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
  document.cookie = value
    ? `${MY_CLASS_COOKIE}=${myClassCookieValue(value.classId, value.fiscalYear)}; Max-Age=${MY_CLASS_COOKIE_MAX_AGE}; ${attributes}`
    : `${MY_CLASS_COOKIE}=; Max-Age=0; ${attributes}`;
}

function writeStored(value: Stored | null) {
  try {
    if (value) localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // The choice still works for this visit through the URL.
  }
  writeCookie(value);
}

export type ClassOption = { id: string; name: string };

export function MyClassSelect({
  classes,
  selectedId,
  todayFiscalYear,
  emptyLabel,
}: {
  classes: ClassOption[];
  selectedId: string | null;
  todayFiscalYear: number;
  /** Text of the "nothing chosen" choice. Leave out when a class is always shown. */
  emptyLabel?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  useEffect(() => {
    const stored = readStored();
    // Keep the cookie the same as the stored choice (also for a choice made before the
    // cookie existed). An out-of-date year is cleared below, only when it is used.
    if (stored && stored.fiscalYear === todayFiscalYear) writeCookie(stored);
    else if (!stored) writeCookie(null);
    if (params.get("class") || params.get("teacher")) return;
    if (!stored) return;
    const next = new URLSearchParams(params);
    if (stored.fiscalYear !== todayFiscalYear) {
      writeStored(null);
      next.set("notice", "year-changed");
    } else if (classes.some((item) => item.id === stored.classId)) {
      // The server already showed this class (it read the cookie): nothing to change.
      if (selectedId === stored.classId) return;
      next.set("class", stored.classId);
    } else {
      return;
    }
    router.replace(`${pathname}?${next.toString()}`);
  }, [classes, params, pathname, router, selectedId, todayFiscalYear]);

  return (
    // One row at every width: full width on phones (the select takes the rest of the
    // row), a fixed 210px select from sm.
    <label className="flex w-full items-center gap-2 whitespace-nowrap text-xs text-muted sm:w-auto">
      自分のクラス
      <select
        className={`${filterSelectClass} min-w-0 flex-1 sm:w-[210px] sm:flex-none`}
        value={selectedId ?? ""}
        onChange={(event) => {
          const value = event.currentTarget.value;
          const next = new URLSearchParams(params);
          next.delete("notice");
          next.delete("teacher");
          if (value === "") {
            next.delete("class");
            writeStored(null);
          } else {
            next.set("class", value);
            writeStored({ classId: value, fiscalYear: todayFiscalYear });
          }
          router.push(`${pathname}?${next.toString()}`);
        }}
      >
        {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
        {classes.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </select>
    </label>
  );
}
