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
};

function formatCurrency(amount: number) {
  return `¥${Math.max(0, Math.floor(amount)).toLocaleString()}`;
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
    if (record.hidden === true) continue;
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

function startOfWeek(date: Date) {
  const next = new Date(date);
  const day = next.getDay();
  next.setDate(next.getDate() + (day === 0 ? -6 : 1 - day));
  return next;
}

function sumRecords(records: StoredRecord[], start: string, end: string) {
  return records
    .filter((record) => record.date >= start && record.date <= end)
    .reduce((sum, record) => sum + safeNumber(record.total), 0);
}

function goalSum(start: string, end: string) {
  const seenMonths = new Set([start.slice(0, 7), end.slice(0, 7)]);
  let sum = 0;
  for (const key of seenMonths) {
    const plan = getMonthlyGoal(key);
    sum +=
      plan?.dailyGoals
        .filter((goal) => goal.date >= start && goal.date <= end)
        .reduce((total, goal) => total + safeNumber(goal.targetAmount), 0) ?? 0;
  }
  return sum;
}

function progressPercent(current: number, base: number) {
  if (base <= 0) return "-";
  return `${Math.round((current / base) * 100)}%`;
}

export default function RecordStatsGoalsPanel() {
  const [records, setRecords] = useState<StoredRecord[]>([]);
  const [activeUser, setActiveUser] = useState<UbalogUser | null>(null);
  const [deviceId, setDeviceId] = useState("");
  const [currentMonth, setCurrentMonth] = useState(() => new Date());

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

  const today = new Date();
  const thisWeekStart = startOfWeek(today);
  const thisWeekEnd = new Date(thisWeekStart);
  thisWeekEnd.setDate(thisWeekStart.getDate() + 6);
  const lastWeekStart = new Date(thisWeekStart);
  lastWeekStart.setDate(thisWeekStart.getDate() - 7);
  const lastWeekEnd = new Date(thisWeekStart);
  lastWeekEnd.setDate(thisWeekStart.getDate() - 1);
  const thisMonthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const thisMonthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  const lastMonthStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const lastMonthEnd = new Date(today.getFullYear(), today.getMonth(), 0);
  const thisWeekTotal = sumRecords(personalRecords, toIsoDate(thisWeekStart), toIsoDate(thisWeekEnd));
  const lastWeekTotal = sumRecords(personalRecords, toIsoDate(lastWeekStart), toIsoDate(lastWeekEnd));
  const thisWeekGoal = goalSum(toIsoDate(thisWeekStart), toIsoDate(thisWeekEnd));
  const thisMonthTotal = sumRecords(personalRecords, toIsoDate(thisMonthStart), toIsoDate(thisMonthEnd));
  const lastMonthTotal = sumRecords(personalRecords, toIsoDate(lastMonthStart), toIsoDate(lastMonthEnd));
  const thisMonthGoal = goalSum(toIsoDate(thisMonthStart), toIsoDate(thisMonthEnd));
  const changeMonth = (diff: number) => {
    setCurrentMonth(
      (current) => new Date(current.getFullYear(), current.getMonth() + diff, 1)
    );
  };

  return (
    <div className="mt-4 space-y-3 pb-32">
      <section className="rounded-2xl bg-white p-4 shadow-sm">
        <div className="text-sm font-black text-gray-900">目標状況</div>
        <GoalStatusTable
          title="今週の状況"
          firstRow={[
            { label: "今週の売上", value: formatCurrency(thisWeekTotal) },
            { label: "先週の売上", value: formatCurrency(lastWeekTotal) },
            { label: "今週の目標", value: thisWeekGoal > 0 ? formatCurrency(thisWeekGoal) : "-" },
          ]}
          secondRow={[
            "",
            progressPercent(thisWeekTotal, lastWeekTotal),
            progressPercent(thisWeekTotal, thisWeekGoal),
          ]}
        />
        <GoalStatusTable
          title="今月の状況"
          firstRow={[
            { label: "今月の売上", value: formatCurrency(thisMonthTotal) },
            { label: "先月の売上", value: formatCurrency(lastMonthTotal) },
            { label: "今月の目標", value: thisMonthGoal > 0 ? formatCurrency(thisMonthGoal) : "-" },
          ]}
          secondRow={[
            "",
            progressPercent(thisMonthTotal, lastMonthTotal),
            progressPercent(thisMonthTotal, thisMonthGoal),
          ]}
        />
      </section>

      <section className="rounded-2xl bg-white p-4 shadow-sm">
        <div className="mb-3 text-sm font-black text-gray-900">目標</div>
        <GoalDashboard
          records={personalRecords}
          currentMonth={currentMonth}
          onChangeMonth={changeMonth}
        />
      </section>
    </div>
  );
}

function GoalStatusTable({
  title,
  firstRow,
  secondRow,
}: {
  title: string;
  firstRow: Array<{ label: string; value: string }>;
  secondRow: [string, string, string];
}) {
  return (
    <div className="mt-3">
      <div className="mb-2 text-xs font-black text-green-700">{title}</div>
      <div className="overflow-hidden rounded-2xl border border-gray-100 text-center text-[10px] font-black">
        <div className="grid grid-cols-3 bg-white text-gray-900">
          {firstRow.map((item) => (
            <div key={item.label} className="min-w-0 border-r border-gray-100 px-1 py-2 last:border-r-0">
              <div className="truncate text-[9px] text-gray-500">{item.label}</div>
              <div className="mt-1 truncate text-[11px] text-gray-900">{item.value}</div>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-3 border-t border-gray-100 bg-gray-50 text-gray-500">
          {secondRow.map((value, index) => (
            <div key={`${title}-${index}`} className="min-w-0 border-r border-gray-100 px-1 py-2 last:border-r-0">
              <span className="block truncate">
                {index === 1 ? "対比較 " : index === 2 ? "対目標 " : ""}
                {value}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
