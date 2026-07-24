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

function monthKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function formatCurrency(amount: number) {
  return `¥${Math.max(0, Math.floor(amount)).toLocaleString()}`;
}

function shortDate(iso: string) {
  const [, month, day] = iso.split("-");
  return `${Number(month)}/${Number(day)}`;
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

function totalDeliveries(record: StoredRecord) {
  const keys: ServiceKey[] = ["uber", "demae", "menu", "rocket", "other"];
  return keys.reduce(
    (sum, key) => sum + safeNumber(record.services?.[key]?.deliveries),
    0
  );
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
  const month = monthKey(currentMonth);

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
      : records;
    return dedupeRecords(filtered);
  }, [activeUser, deviceId, records]);

  const monthRecords = personalRecords.filter((record) => record.date.startsWith(month));
  const monthTotal = monthRecords.reduce((sum, record) => sum + safeNumber(record.total), 0);
  const activeDays = monthRecords.filter(
    (record) => safeNumber(record.total) > 0 || safeNumber(record.workMinutes) > 0
  ).length;
  const dailyAverage = activeDays > 0 ? Math.floor(monthTotal / activeDays) : 0;
  const deliveries = monthRecords.reduce((sum, record) => sum + totalDeliveries(record), 0);
  const previousMonthDate = new Date();
  previousMonthDate.setMonth(previousMonthDate.getMonth() - 1, 1);
  const previousMonth = monthKey(previousMonthDate);
  const previousTotal = personalRecords
    .filter((record) => record.date.startsWith(previousMonth))
    .reduce((sum, record) => sum + safeNumber(record.total), 0);
  const compareText =
    previousTotal > 0
      ? `${monthTotal >= previousTotal ? "+" : "-"}${formatCurrency(Math.abs(monthTotal - previousTotal))}`
      : "-";
  const bestRecord =
    [...monthRecords].sort((a, b) => safeNumber(b.total) - safeNumber(a.total))[0] ?? null;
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
        <div className="text-sm font-black text-gray-900">個人成績</div>
        <div className="mt-1 text-xs font-bold text-gray-500">
          マイページと同じ記録データで集計しています
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <MiniStat label="今月の売上" value={formatCurrency(monthTotal)} strong />
          <MiniStat label="稼働日数" value={`${activeDays}日`} />
          <MiniStat label="日給平均" value={formatCurrency(dailyAverage)} />
          <MiniStat label="前月比" value={compareText} />
          <MiniStat label="件数" value={`${deliveries.toLocaleString()}件`} />
          <MiniStat label="記録日" value={`${monthRecords.length}日分`} />
        </div>

        <div className="mt-3 rounded-2xl bg-amber-50 px-3 py-3">
          <div className="text-xs font-black text-amber-700">今月の最高売上日</div>
          {bestRecord ? (
            <div className="mt-2 flex items-center justify-between gap-3">
              <div className="text-sm font-black text-gray-950">{shortDate(bestRecord.date)}</div>
              <div className="text-lg font-black text-gray-950">
                {formatCurrency(safeNumber(bestRecord.total))}
              </div>
            </div>
          ) : (
            <div className="mt-2 text-xs font-bold text-gray-500">まだ記録がありません</div>
          )}
        </div>
      </section>

      <section className="rounded-2xl bg-white p-4 shadow-sm">
        <div className="text-sm font-black text-gray-900">売上進捗</div>
        <div className="mt-3 overflow-hidden rounded-2xl border border-gray-100 text-center text-[10px] font-black">
          <ProgressRow
            head="週"
            values={[
              formatCurrency(thisWeekTotal),
              formatCurrency(lastWeekTotal),
              thisWeekGoal > 0 ? formatCurrency(thisWeekGoal) : "-",
            ]}
          />
          <ProgressRow
            head=""
            muted
            values={[
              "",
              progressPercent(thisWeekTotal, lastWeekTotal),
              progressPercent(thisWeekTotal, thisWeekGoal),
            ]}
          />
          <ProgressRow
            head="月"
            values={[
              formatCurrency(thisMonthTotal),
              formatCurrency(lastMonthTotal),
              thisMonthGoal > 0 ? formatCurrency(thisMonthGoal) : "-",
            ]}
          />
          <ProgressRow
            head=""
            muted
            values={[
              "",
              progressPercent(thisMonthTotal, lastMonthTotal),
              progressPercent(thisMonthTotal, thisMonthGoal),
            ]}
          />
        </div>
        <div className="mt-1 grid grid-cols-[0.45fr_1fr_1fr_1fr] gap-px text-center text-[9px] font-bold text-gray-400">
          <span />
          <span>今</span>
          <span>比較</span>
          <span>目標</span>
        </div>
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

function MiniStat({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div className="min-w-0 rounded-xl bg-gray-50 px-3 py-2">
      <div className="truncate text-[11px] font-bold text-gray-500">{label}</div>
      <div
        className={`mt-1 truncate font-black ${
          strong ? "text-base text-gray-900" : "text-sm text-gray-800"
        }`}
      >
        {value}
      </div>
    </div>
  );
}

function ProgressRow({
  head,
  values,
  muted = false,
}: {
  head: string;
  values: [string, string, string];
  muted?: boolean;
}) {
  return (
    <div
      className={`grid grid-cols-[0.45fr_1fr_1fr_1fr] border-b border-gray-100 last:border-b-0 ${
        muted ? "bg-gray-50 text-gray-500" : "bg-white text-gray-900"
      }`}
    >
      <div className="min-w-0 border-r border-gray-100 px-1 py-2">{head}</div>
      {values.map((value, index) => (
        <div key={`${head}-${index}`} className="min-w-0 border-r border-gray-100 px-1 py-2 last:border-r-0">
          <span className="block truncate">{value}</span>
        </div>
      ))}
    </div>
  );
}
