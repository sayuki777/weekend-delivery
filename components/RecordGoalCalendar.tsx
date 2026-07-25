"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ensureActiveUserFromProfile,
  getActiveUser,
  type UbalogUser,
} from "@/lib/users";
import {
  fetchSharedRecords,
  getDeviceId,
  mergeRecords,
  type SharedRecord,
} from "@/lib/sharedRecords";

const RECORDS_STORAGE_KEY = "ubalog-records";
const PROFILE_STORAGE_KEY = "ubalog-profile";
const SALES_FILTER_KEY = "ubalog-record-calendar-sales-filter";

type ServiceKey = "uber" | "demae" | "menu" | "rocket" | "other";
type SalesFilterKey = "total" | "uber" | "rocket" | "demae" | "menu";

type StoredRecord = {
  date: string;
  userId?: string;
  ownerId?: string;
  deviceId?: string;
  total?: number;
  workMinutes?: number;
  hidden?: boolean;
  isTestData?: boolean;
  services?: Partial<Record<ServiceKey, { amount?: number; deliveries?: number }>>;
};

type Profile = {
  displayName?: string;
  name?: string;
  nickname?: string;
  rankingName?: string;
  prefecture?: string;
  region?: string;
  area?: string;
};

type DaySummary = {
  total: number;
  workMinutes: number;
  deliveries: number;
};

const FILTER_BUTTONS: { key: SalesFilterKey; label: string }[] = [
  { key: "total", label: "合計" },
  { key: "uber", label: "UB" },
  { key: "rocket", label: "Ro" },
  { key: "demae", label: "出前" },
  { key: "menu", label: "menu" },
];

function toIsoDate(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function todayIsoDate() {
  return toIsoDate(new Date());
}

function monthKeyFromIso(date: string) {
  return date.slice(0, 7);
}

function dateFromIso(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function daysInMonth(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(year, monthNumber, 0).getDate();
}

function datesInMonth(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  return Array.from({ length: daysInMonth(month) }, (_, index) =>
    toIsoDate(new Date(year, monthNumber - 1, index + 1))
  );
}

function buildCalendarCells(month: string) {
  const dates = datesInMonth(month);
  const firstDay = dateFromIso(`${month}-01`);
  const sundayOffset = firstDay.getDay();
  const cells: (string | null)[] = Array.from({ length: sundayOffset }, () => null);
  cells.push(...dates);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

function formatMonthLabel(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  return `${year}年${monthNumber}月`;
}

function formatCalendarAmount(amount: number) {
  if (amount <= 0) return "";
  const rounded = Math.floor(amount);
  if (rounded >= 100000) return `${Math.floor(rounded / 1000)}K`;
  return rounded.toLocaleString("ja-JP");
}

function formatCurrency(amount: number) {
  return `￥${Math.max(0, Math.floor(amount)).toLocaleString("ja-JP")}`;
}

function formatMinutes(minutes: number) {
  const safeMinutes = Math.max(0, Math.floor(minutes));
  const h = Math.floor(safeMinutes / 60);
  const m = safeMinutes % 60;
  return `${h}:${String(m).padStart(2, "0")}`;
}

function formatHourly(total: number, workMinutes: number) {
  if (total <= 0 || workMinutes <= 0) return "-";
  return formatCurrency(total / (workMinutes / 60));
}

function formatSelectedDateLabel(date: string) {
  const [, month, day] = date.split("-").map(Number);
  return `${month}/${day}`;
}

function safeNumber(value: unknown) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) && numberValue > 0 ? numberValue : 0;
}

function emptySummary(): DaySummary {
  return { total: 0, workMinutes: 0, deliveries: 0 };
}

function loadProfile(): Profile | null {
  const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Profile;
  } catch {
    return null;
  }
}

function loadRecords(): StoredRecord[] {
  const raw = localStorage.getItem(RECORDS_STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredRecord[]) : [];
  } catch {
    return [];
  }
}

function recordBelongsToUser(record: StoredRecord, user: UbalogUser | null, deviceId: string) {
  if (record.hidden === true || record.isTestData === true) return false;
  if (record.deviceId && record.deviceId === deviceId) return true;
  if (!user) return false;
  if (record.userId && record.userId === user.id) return true;
  if (record.ownerId && record.ownerId === user.id) return true;
  return false;
}

function totalAmount(record: StoredRecord) {
  const serviceTotal =
    safeNumber(record.services?.uber?.amount) +
    safeNumber(record.services?.demae?.amount) +
    safeNumber(record.services?.menu?.amount) +
    safeNumber(record.services?.rocket?.amount) +
    safeNumber(record.services?.other?.amount);
  return safeNumber(record.total) || serviceTotal;
}

function filteredAmount(record: StoredRecord, filter: SalesFilterKey) {
  if (filter === "total") return totalAmount(record);
  return safeNumber(record.services?.[filter]?.amount);
}

function filteredDeliveries(record: StoredRecord, filter: SalesFilterKey) {
  if (filter !== "total") return safeNumber(record.services?.[filter]?.deliveries);
  return (
    safeNumber(record.services?.uber?.deliveries) +
    safeNumber(record.services?.demae?.deliveries) +
    safeNumber(record.services?.menu?.deliveries) +
    safeNumber(record.services?.rocket?.deliveries) +
    safeNumber(record.services?.other?.deliveries)
  );
}

function aggregateByDate(records: StoredRecord[], month: string, filter: SalesFilterKey) {
  const map = new Map<string, DaySummary>();
  for (const record of records) {
    if (record.hidden === true || record.isTestData === true || !record.date.startsWith(month)) {
      continue;
    }
    const current = map.get(record.date) ?? emptySummary();
    current.total += filteredAmount(record, filter);
    current.workMinutes += safeNumber(record.workMinutes);
    current.deliveries += filteredDeliveries(record, filter);
    map.set(record.date, current);
  }
  return map;
}

function loadSalesFilter(): SalesFilterKey {
  if (typeof window === "undefined") return "total";
  const raw = localStorage.getItem(SALES_FILTER_KEY);
  const allowed: SalesFilterKey[] = ["total", "uber", "rocket", "demae", "menu"];
  if (raw && allowed.includes(raw as SalesFilterKey)) return raw as SalesFilterKey;

  try {
    const parsed = JSON.parse(raw ?? "null");
    if (Array.isArray(parsed)) {
      return parsed.find((item): item is SalesFilterKey => allowed.includes(item)) ?? "total";
    }
  } catch {
    return "total";
  }

  return "total";
}

export default function RecordGoalCalendar({
  selectedDate,
  onSelectDate,
}: {
  selectedDate: string;
  onSelectDate: (date: string) => void;
}) {
  const [records, setRecords] = useState<StoredRecord[]>([]);
  const [activeUser, setActiveUser] = useState<UbalogUser | null>(null);
  const [deviceId, setDeviceId] = useState("");
  const [salesFilter, setSalesFilter] = useState<SalesFilterKey>(loadSalesFilter);
  const month = monthKeyFromIso(selectedDate);
  const today = todayIsoDate();

  useEffect(() => {
    const load = () => {
      const nextProfile = loadProfile();
      ensureActiveUserFromProfile(nextProfile);
      const user = getActiveUser();
      const currentDeviceId = getDeviceId();
      const localRecords = loadRecords();
      setActiveUser(user);
      setDeviceId(currentDeviceId);
      setRecords(localRecords.filter((record) => record.hidden !== true));
      void fetchSharedRecords()
        .then((remoteRecords) => {
          if (remoteRecords.length === 0) return;
          setRecords(
            (
              mergeRecords(
                localRecords as unknown as SharedRecord[],
                remoteRecords
              ) as unknown as StoredRecord[]
            ).filter((record) => record.hidden !== true)
          );
        })
        .catch(() => {
          setRecords(localRecords.filter((record) => record.hidden !== true));
        });
    };

    load();
    window.addEventListener("focus", load);
    window.addEventListener("ubalog-records-updated", load);
    window.addEventListener("ubalog-profile-updated", load);
    return () => {
      window.removeEventListener("focus", load);
      window.removeEventListener("ubalog-records-updated", load);
      window.removeEventListener("ubalog-profile-updated", load);
    };
  }, []);

  const personalRecords = useMemo(
    () => records.filter((record) => recordBelongsToUser(record, activeUser, deviceId)),
    [activeUser, deviceId, records]
  );
  const summaries = useMemo(
    () => aggregateByDate(personalRecords, month, salesFilter),
    [month, personalRecords, salesFilter]
  );
  const calendarCells = useMemo(() => buildCalendarCells(month), [month]);
  const selectedSummary = summaries.get(selectedDate) ?? emptySummary();

  const updateFilter = (key: SalesFilterKey) => {
    setSalesFilter(key);
    localStorage.setItem(SALES_FILTER_KEY, key);
  };

  const changeMonth = (diff: number) => {
    const next = dateFromIso(`${month}-01`);
    next.setMonth(next.getMonth() + diff);
    onSelectDate(toIsoDate(next));
  };

  return (
    <section className="-mx-4 mt-0 overflow-hidden rounded-2xl bg-white p-1.5 shadow-sm">
      <div className="flex items-center gap-1 px-0.5">
        <button
          type="button"
          onClick={() => changeMonth(-1)}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-green-100 text-base font-black text-green-700"
          aria-label="前月"
        >
          {"<"}
        </button>
        <div className="min-w-0 flex-1 text-center text-sm font-black text-gray-900">
          {formatMonthLabel(month)}
        </div>
        <div className="flex shrink-0 gap-0.5">
          {FILTER_BUTTONS.map((item) => {
            const active = salesFilter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => updateFilter(item.key)}
                className={`h-7 rounded-full px-2 text-[10px] font-black active:scale-95 ${
                  active ? "bg-green-600 text-white" : "bg-gray-100 text-gray-600"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => changeMonth(1)}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-green-100 text-base font-black text-green-700"
          aria-label="翌月"
        >
          {">"}
        </button>
      </div>

      <div className="mt-1">
        <div className="mb-0.5 grid grid-cols-7 gap-0.5 text-center text-[10px] font-black tracking-tight text-gray-400">
          {["日", "月", "火", "水", "木", "金", "土"].map((day) => (
            <div key={day}>{day}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-0.5">
          {calendarCells.map((date, index) => {
            if (!date) return <div key={`blank-${index}`} className="min-h-[52px]" />;
            const summary = summaries.get(date) ?? emptySummary();
            const isToday = date === today;
            const isSelected = date === selectedDate;
            return (
              <button
                key={date}
                type="button"
                onClick={() => onSelectDate(date)}
                className={`min-h-[52px] min-w-0 rounded-lg border px-1 py-1 text-left tracking-tight ${
                  isSelected
                    ? "border-blue-500 bg-blue-50 ring-2 ring-blue-100"
                    : summary.total > 0
                      ? "border-green-200 bg-green-50"
                      : "border-gray-100 bg-white"
                } ${isToday ? "outline outline-2 outline-offset-0 outline-amber-400" : ""}`}
              >
                <div className={`text-[13px] font-black leading-none ${isToday ? "text-amber-700" : "text-gray-900"}`}>
                  {Number(date.slice(8, 10))}
                </div>
                <div className="mt-1.5 whitespace-nowrap text-[12px] font-black leading-tight text-green-700">
                  {formatCalendarAmount(summary.total)}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-1.5 overflow-hidden rounded-xl bg-gray-50 px-2 py-1.5 text-[10px] font-black text-gray-700">
        {selectedSummary.total > 0 || selectedSummary.deliveries > 0 || selectedSummary.workMinutes > 0 ? (
          <div className="truncate whitespace-nowrap">
            {formatSelectedDateLabel(selectedDate)}　売上 {formatCurrency(selectedSummary.total)}　件数{" "}
            {selectedSummary.deliveries.toLocaleString("ja-JP")}件　時給{" "}
            {formatHourly(selectedSummary.total, selectedSummary.workMinutes)}　稼働{" "}
            {formatMinutes(selectedSummary.workMinutes)}
          </div>
        ) : (
          <div className="truncate whitespace-nowrap">
            {formatSelectedDateLabel(selectedDate)}　この日の記録はまだありません
          </div>
        )}
      </div>
    </section>
  );
}
