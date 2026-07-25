"use client";

import { useEffect, useMemo, useState } from "react";
import GoalDashboard from "@/components/GoalDashboard";
import { getMonthlyGoal } from "@/lib/goals";
import {
  fetchSharedRecords,
  getDeviceId,
  mergeRecords,
  type SharedRecord,
} from "@/lib/sharedRecords";
import {
  ensureActiveUserFromProfile,
  getActiveUser,
  type UbalogUser,
} from "@/lib/users";

const RECORDS_STORAGE_KEY = "ubalog-records";
const PROFILE_STORAGE_KEY = "ubalog-profile";

type ServiceKey = "uber" | "demae" | "menu" | "rocket" | "other";
type PeriodKey = "today" | "yesterday" | "thisWeek" | "lastWeek" | "thisMonth" | "lastMonth";

type StoredRecord = {
  date: string;
  userId?: string;
  ownerId?: string;
  deviceId?: string;
  name?: string;
  total: number;
  hourly?: number;
  workMinutes?: number;
  services?: Partial<Record<ServiceKey, { amount?: number; deliveries?: number }>>;
  hidden?: boolean;
  isTestData?: boolean;
  updatedAt?: string;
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

type PeriodStats = {
  sales: number;
  target: number;
  deliveries: number;
  workMinutes: number;
};

const PERIOD_OPTIONS: { key: PeriodKey; label: string }[] = [
  { key: "today", label: "今日" },
  { key: "yesterday", label: "昨日" },
  { key: "thisWeek", label: "今週" },
  { key: "lastWeek", label: "先週" },
  { key: "thisMonth", label: "今月" },
  { key: "lastMonth", label: "先月" },
];

function formatCurrency(amount: number) {
  return `¥${Math.max(0, Math.floor(amount)).toLocaleString("ja-JP")}`;
}

function safeNumber(value: unknown) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) && numberValue > 0 ? numberValue : 0;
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

function dedupeRecords(records: StoredRecord[]) {
  const map = new Map<string, StoredRecord>();
  for (const record of records) {
    if (record.hidden === true || record.isTestData === true) continue;
    const current = map.get(record.date);
    if (!current) {
      map.set(record.date, record);
      continue;
    }
    const currentTime = new Date(current.updatedAt ?? "").getTime();
    const nextTime = new Date(record.updatedAt ?? "").getTime();
    if (nextTime > currentTime || (nextTime === currentTime && record.total > current.total)) {
      map.set(record.date, record);
    }
  }
  return [...map.values()];
}

function toIsoDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate()
  ).padStart(2, "0")}`;
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function startOfWeek(date: Date) {
  const next = new Date(date);
  const day = next.getDay();
  next.setDate(next.getDate() + (day === 0 ? -6 : 1 - day));
  return next;
}

function periodRange(period: PeriodKey) {
  const today = new Date();
  if (period === "today") return { start: toIsoDate(today), end: toIsoDate(today) };
  if (period === "yesterday") {
    const yesterday = addDays(today, -1);
    return { start: toIsoDate(yesterday), end: toIsoDate(yesterday) };
  }

  const thisWeekStart = startOfWeek(today);
  if (period === "thisWeek") {
    return { start: toIsoDate(thisWeekStart), end: toIsoDate(addDays(thisWeekStart, 6)) };
  }
  if (period === "lastWeek") {
    const start = addDays(thisWeekStart, -7);
    return { start: toIsoDate(start), end: toIsoDate(addDays(start, 6)) };
  }
  if (period === "thisMonth") {
    return {
      start: toIsoDate(new Date(today.getFullYear(), today.getMonth(), 1)),
      end: toIsoDate(new Date(today.getFullYear(), today.getMonth() + 1, 0)),
    };
  }

  return {
    start: toIsoDate(new Date(today.getFullYear(), today.getMonth() - 1, 1)),
    end: toIsoDate(new Date(today.getFullYear(), today.getMonth(), 0)),
  };
}

function totalDeliveries(record: StoredRecord) {
  return Object.values(record.services ?? {}).reduce(
    (sum, service) => sum + safeNumber(service?.deliveries),
    0
  );
}

function goalSum(start: string, end: string) {
  const months = new Set<string>();
  for (let cursor = new Date(start); toIsoDate(cursor) <= end; cursor = addDays(cursor, 1)) {
    months.add(toIsoDate(cursor).slice(0, 7));
  }

  let sum = 0;
  for (const key of months) {
    const plan = getMonthlyGoal(key);
    sum +=
      plan?.dailyGoals
        .filter((goal) => goal.date >= start && goal.date <= end)
        .reduce((total, goal) => total + safeNumber(goal.targetAmount), 0) ?? 0;
  }
  return sum;
}

function statsForPeriod(records: StoredRecord[], period: PeriodKey): PeriodStats {
  const range = periodRange(period);
  const scoped = records.filter((record) => record.date >= range.start && record.date <= range.end);
  return {
    sales: scoped.reduce((sum, record) => sum + safeNumber(record.total), 0),
    target: goalSum(range.start, range.end),
    deliveries: scoped.reduce((sum, record) => sum + totalDeliveries(record), 0),
    workMinutes: scoped.reduce((sum, record) => sum + safeNumber(record.workMinutes), 0),
  };
}

function hourly(sales: number, workMinutes: number) {
  if (workMinutes <= 0) return 0;
  return Math.floor(sales / (workMinutes / 60));
}

function rateText(sales: number, target: number) {
  if (target <= 0) return "-";
  return `${Math.floor((sales / target) * 100)}%`;
}

function periodLabel(period: PeriodKey) {
  return PERIOD_OPTIONS.find((item) => item.key === period)?.label ?? "今日";
}

export default function RecordStatsGoalsPanel() {
  const [records, setRecords] = useState<StoredRecord[]>([]);
  const [activeUser, setActiveUser] = useState<UbalogUser | null>(null);
  const [deviceId, setDeviceId] = useState("");
  const [currentMonth, setCurrentMonth] = useState(() => new Date());
  const [firstPeriod, setFirstPeriod] = useState<PeriodKey>("today");
  const [secondPeriod, setSecondPeriod] = useState<PeriodKey>("thisWeek");

  useEffect(() => {
    const load = () => {
      const nextProfile = loadProfile();
      ensureActiveUserFromProfile(nextProfile);
      const user = getActiveUser();
      const currentDeviceId = getDeviceId();
      setActiveUser(user);
      setDeviceId(currentDeviceId);
      const localRecords = loadRecords();
      setRecords(localRecords.filter((record) => record.hidden !== true));
      void fetchSharedRecords().then((remoteRecords) => {
        if (remoteRecords.length === 0) return;
        setRecords(
          (
            mergeRecords(
              localRecords as unknown as SharedRecord[],
              remoteRecords
            ) as unknown as StoredRecord[]
          ).filter((record) => record.hidden !== true)
        );
      });
    };

    const timer = window.setTimeout(load, 0);
    window.addEventListener("focus", load);
    window.addEventListener("ubalog-records-updated", load);
    window.addEventListener("ubalog-profile-updated", load);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", load);
      window.removeEventListener("ubalog-records-updated", load);
      window.removeEventListener("ubalog-profile-updated", load);
    };
  }, []);

  const personalRecords = useMemo(() => {
    const filtered = activeUser
      ? records.filter((record) => recordBelongsToUser(record, activeUser, deviceId))
      : [];
    return dedupeRecords(filtered);
  }, [activeUser, deviceId, records]);

  const firstStats = useMemo(
    () => statsForPeriod(personalRecords, firstPeriod),
    [firstPeriod, personalRecords]
  );
  const secondStats = useMemo(
    () => statsForPeriod(personalRecords, secondPeriod),
    [secondPeriod, personalRecords]
  );

  const changeMonth = (diff: number) => {
    setCurrentMonth(
      (current) => new Date(current.getFullYear(), current.getMonth() + diff, 1)
    );
  };

  return (
    <div className="mt-4 space-y-3 pb-32">
      <section className="rounded-2xl bg-white p-3 shadow-sm">
        <PeriodRow period={firstPeriod} onChange={setFirstPeriod} stats={firstStats} />
        <div className="my-2 h-px bg-gray-100" />
        <PeriodRow period={secondPeriod} onChange={setSecondPeriod} stats={secondStats} />
      </section>

      <GoalDashboard
        records={personalRecords}
        currentMonth={currentMonth}
        onChangeMonth={changeMonth}
      />
    </div>
  );
}

function PeriodRow({
  period,
  onChange,
  stats,
}: {
  period: PeriodKey;
  onChange: (period: PeriodKey) => void;
  stats: PeriodStats;
}) {
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-2">
        <select
          value={period}
          onChange={(event) => onChange(event.target.value as PeriodKey)}
          className="h-9 w-20 shrink-0 rounded-xl border border-gray-200 bg-white px-2 text-xs font-black text-gray-800 outline-none focus:border-green-500"
          aria-label="期間"
        >
          {PERIOD_OPTIONS.map((item) => (
            <option key={item.key} value={item.key}>
              {item.label}
            </option>
          ))}
        </select>
        <div className="grid min-w-0 flex-1 grid-cols-3 gap-1 text-center">
          <Mini label="売上" value={formatCurrency(stats.sales)} />
          <Mini label="目標" value={stats.target > 0 ? formatCurrency(stats.target) : "-"} />
          <Mini label="件数" value={`${stats.deliveries}件`} />
        </div>
      </div>
      <div className="mt-1 grid grid-cols-3 gap-1 pl-[5.5rem] text-center">
        <Mini label="時給" value={hourly(stats.sales, stats.workMinutes) > 0 ? formatCurrency(hourly(stats.sales, stats.workMinutes)) : "-"} />
        <Mini label="達成率" value={rateText(stats.sales, stats.target)} />
        <Mini label="対象" value={periodLabel(period)} />
      </div>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-gray-50 px-1 py-2">
      <div className="truncate text-[10px] font-bold text-gray-500">{label}</div>
      <div className="mt-0.5 truncate text-[12px] font-black text-gray-900">{value}</div>
    </div>
  );
}
