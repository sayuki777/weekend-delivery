"use client";

import { useEffect, useRef, useState } from "react";
import {
  readRocketNowBulkDailyFromImages,
  type RocketNowBulkDailyResult,
} from "@/lib/rocketNowDailyOcr";
import {
  readUbalogRecords,
  upsertRocketBulkRecords,
  type RocketBulkRecordProfile,
  type UbalogStoredRecord,
} from "@/lib/records";
import {
  saveRocketNowBulkImportHistory,
  type RocketNowBulkImportHistory,
} from "@/lib/rocketNowBulkImport";
import { saveBulkCorrectionFeedback } from "@/lib/rocketNowOcrFeedback";

const PANEL_OPEN_KEY = "ubalog-rocketnow-bulk-panel-open";

type BulkRow = RocketNowBulkDailyResult & {
  selected: boolean;
  amountInput: string;
  deliveriesInput: string;
  ocrAmount: number | null;
  ocrDeliveries: number | null;
};

type PendingImportItem = {
  row: BulkRow;
  amount: number;
  deliveries: number;
};

export default function RocketNowBulkImportPanel({
  selectedDate,
  profile,
  onCurrentDateImported,
  onSelectDate,
  launchToken,
}: {
  selectedDate: string;
  profile: RocketBulkRecordProfile;
  onCurrentDateImported: (value: { amount: number; deliveries: number }) => void;
  onSelectDate: (date: string) => void;
  launchToken?: number;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = useState(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem(PANEL_OPEN_KEY) === "true";
  });
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<BulkRow[]>([]);
  const [message, setMessage] = useState("");
  const [importedSummary, setImportedSummary] = useState<
    Array<{ date: string; amount: number; deliveries: number }>
  >([]);
  const [confirming, setConfirming] = useState(false);

  const baseYear = Number(selectedDate.slice(0, 4)) || new Date().getFullYear();
  const records = typeof window === "undefined" ? [] : readUbalogRecords();
  const recordsByDate = new Map(records.map((record) => [record.date, record]));
  const pendingItems = getPendingItems(rows);
  const pendingTotalAmount = pendingItems.reduce((sum, item) => sum + item.amount, 0);
  const pendingTotalDeliveries = pendingItems.reduce((sum, item) => sum + item.deliveries, 0);

  const setPanelOpen = (value: boolean) => {
    setOpen(value);
    if (typeof window !== "undefined") {
      localStorage.setItem(PANEL_OPEN_KEY, String(value));
    }
  };

  useEffect(() => {
    if (!launchToken) return;
    const timer = window.setTimeout(() => {
      setPanelOpen(true);
      if (fileInputRef.current) fileInputRef.current.value = "";
      fileInputRef.current?.click();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [launchToken]);

  const handleFiles = async (files: FileList | null) => {
    const selectedFiles = Array.from(files ?? []).filter((file) =>
      file.type.startsWith("image/")
    );
    setPanelOpen(true);
    if (selectedFiles.length === 0) {
      setMessage("画像を選んでください");
      return;
    }
    if (loading) return;

    setLoading(true);
    setMessage(`${selectedFiles.length}枚の画像を読み取り中です`);
    setRows([]);
    setImportedSummary([]);
    setConfirming(false);

    try {
      const results = await readRocketNowBulkDailyFromImages(selectedFiles, baseYear);
      setRows(
        results.map((result) => {
          const row: BulkRow = {
            ...result,
            selected: false,
            ocrAmount: result.amount,
            ocrDeliveries: result.deliveries,
            amountInput: typeof result.amount === "number" ? String(result.amount) : "",
            deliveriesInput:
              typeof result.deliveries === "number" ? String(result.deliveries) : "",
          };
          return { ...row, selected: row.amountInput !== "" && row.deliveriesInput !== "" };
        })
      );
      setMessage(
        results.length > 0
          ? `${results.length}日分を読み取りました。内容を確認してください`
          : "日別データが見つかりませんでした"
      );
    } catch {
      setMessage("読み取りできませんでした。金額や件数を手入力してください");
    } finally {
      setLoading(false);
    }
  };

  const updateRow = (id: string, updater: (row: BulkRow) => BulkRow) => {
    setConfirming(false);
    setRows((current) => current.map((row) => (row.id === id ? updater(row) : row)));
  };

  const handleConfirmImport = () => {
    if (pendingItems.length === 0) {
      setMessage("反映する日付を選んでください");
      return;
    }
    setConfirming(true);
    setMessage("");
  };

  const handleImport = () => {
    const now = new Date().toISOString();
    const beforeRecords = readUbalogRecords();
    const beforeByDate = new Map(beforeRecords.map((record) => [record.date, record]));

    const nextRecords = upsertRocketBulkRecords(
      pendingItems.map((item) => ({
        date: item.row.date,
        amount: item.amount,
        deliveries: item.deliveries,
      })),
      profile,
      now
    );
    const afterByDate = new Map(nextRecords.map((record) => [record.date, record]));

    const currentDateItem = pendingItems.find((item) => item.row.date === selectedDate);
    if (currentDateItem) {
      onCurrentDateImported({
        amount: currentDateItem.amount,
        deliveries: currentDateItem.deliveries,
      });
    }

    const entry: RocketNowBulkImportHistory = {
      id: `${now}-${Math.random().toString(36).slice(2)}`,
      createdAt: now,
      importedCount: pendingItems.length,
      totalAmount: pendingTotalAmount,
      totalDeliveries: pendingTotalDeliveries,
      items: pendingItems
        .map((item) => {
          const afterRecord = afterByDate.get(item.row.date);
          if (!afterRecord) return null;
          return {
            date: item.row.date,
            beforeRecord: beforeByDate.get(item.row.date) ?? null,
            afterRecord,
            importedRocketAmount: item.amount,
            importedRocketDeliveries: item.deliveries,
          };
        })
        .filter((item): item is NonNullable<typeof item> => Boolean(item)),
    };
    saveRocketNowBulkImportHistory(entry);
    saveBulkCorrectionFeedback({
      id: `${entry.id}-correction`,
      createdAt: now,
      type: "bulk",
      importHistoryId: entry.id,
      items: pendingItems.map((item) => ({
        date: item.row.date,
        matchedDateLabel: item.row.matchedDateLabel,
        ocrAmount: item.row.ocrAmount,
        ocrDeliveries: item.row.ocrDeliveries,
        correctedAmount: item.amount,
        correctedDeliveries: item.deliveries,
        baseAmount: item.row.baseAmount,
        adjustmentAmount: item.row.adjustmentAmount,
      })),
    });
    setImportedSummary(
      pendingItems.map((item) => ({
        date: item.row.date,
        amount: item.amount,
        deliveries: item.deliveries,
      }))
    );
    setConfirming(false);
    setMessage(`${pendingItems.length}日分をRocket欄に反映しました`);
  };

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(event) => {
          void handleFiles(event.target.files);
          event.target.value = "";
        }}
      />

      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 px-3 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-6">
          <button
            type="button"
            aria-label="閉じる"
            className="absolute inset-0 cursor-default"
            onClick={() => setPanelOpen(false)}
          />
          <section className="relative max-h-[82dvh] w-full max-w-[430px] overflow-y-auto rounded-3xl bg-white p-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-lg font-black text-gray-900">ロケナウスキャン</h2>
                <p className="mt-1 text-xs font-bold leading-5 text-gray-600">
                  MY収入スクショから日付、金額、配達件数を読み取り、Rocket欄に反映します。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                className="shrink-0 rounded-full bg-gray-100 px-3 py-2 text-xs font-black text-gray-600 active:bg-gray-200"
              >
                閉じる
              </button>
            </div>

            <div className="mt-3 rounded-2xl bg-blue-50 px-3 py-3">
              <div className="text-sm font-black text-blue-900">使い方</div>
              <p className="mt-2 text-xs font-bold leading-5 text-blue-900/75">
                ロケナウのMY収入スクショを選びます。読み取り結果の金額や件数を確認し、必要なら補正してから反映してください。
              </p>
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={() => {
                if (fileInputRef.current) fileInputRef.current.value = "";
                fileInputRef.current?.click();
              }}
              className="mt-3 h-11 w-full rounded-xl bg-green-600 px-3 text-sm font-black text-white active:bg-green-700 disabled:bg-gray-300"
            >
              画像を選ぶ
            </button>

            {(loading || message) && (
              <div className="mt-2 text-xs font-bold text-green-700">
                {loading ? "読み取り中..." : message}
              </div>
            )}

            {rows.length > 0 && (
              <div className="mt-3 space-y-2">
                <BulkSummary
                  totalCount={rows.length}
                  pendingCount={pendingItems.length}
                  pendingTotalAmount={pendingTotalAmount}
                  pendingTotalDeliveries={pendingTotalDeliveries}
                />

                {rows.map((row) => (
                  <BulkImportRow
                    key={row.id}
                    row={row}
                    existingRecord={recordsByDate.get(row.date)}
                    onChange={updateRow}
                  />
                ))}

                {!confirming ? (
                  <button
                    type="button"
                    disabled={pendingItems.length === 0}
                    onClick={handleConfirmImport}
                    className="h-11 w-full rounded-xl bg-gray-900 px-3 text-sm font-black text-white active:bg-black disabled:bg-gray-300"
                  >
                    選んだ日付を反映
                  </button>
                ) : (
                  <ConfirmImportCard
                    items={pendingItems}
                    recordsByDate={recordsByDate}
                    totalAmount={pendingTotalAmount}
                    totalDeliveries={pendingTotalDeliveries}
                    onCancel={() => setConfirming(false)}
                    onImport={handleImport}
                  />
                )}
              </div>
            )}

            {importedSummary.length > 0 && (
              <div className="mt-3 rounded-xl bg-green-50 px-3 py-2 text-[11px] font-bold leading-5 text-green-800">
                <div>{importedSummary.length}日分を反映しました</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {importedSummary.slice(0, 3).map((item) => (
                    <button
                      key={item.date}
                      type="button"
                      onClick={() => onSelectDate(item.date)}
                      className="rounded-full bg-white px-3 py-1 text-[11px] font-black text-green-700 ring-1 ring-green-100"
                    >
                      {formatShortDate(item.date)}を見る
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}

function getPendingItems(rows: BulkRow[]): PendingImportItem[] {
  return rows
    .filter((row) => row.selected)
    .map((row) => ({
      row,
      amount: Number(row.amountInput),
      deliveries: Number(row.deliveriesInput),
    }))
    .filter(
      (item) =>
        Number.isFinite(item.amount) &&
        item.amount > 0 &&
        Number.isFinite(item.deliveries) &&
        item.deliveries >= 0
    );
}

function BulkSummary({
  totalCount,
  pendingCount,
  pendingTotalAmount,
  pendingTotalDeliveries,
}: {
  totalCount: number;
  pendingCount: number;
  pendingTotalAmount: number;
  pendingTotalDeliveries: number;
}) {
  return (
    <div className="rounded-xl bg-green-50 px-3 py-2">
      <div className="text-sm font-black text-green-900">読み取り結果</div>
      <div className="mt-1 text-xs font-bold text-green-800">
        {totalCount}日分が見つかりました
      </div>
      <div className="mt-1 break-words text-[11px] font-bold leading-5 text-green-700">
        反映予定 {pendingCount}日 / 合計 {formatCurrency(pendingTotalAmount)} /{" "}
        {pendingTotalDeliveries}件
      </div>
    </div>
  );
}

function BulkImportRow({
  row,
  existingRecord,
  onChange,
}: {
  row: BulkRow;
  existingRecord?: UbalogStoredRecord;
  onChange: (id: string, updater: (row: BulkRow) => BulkRow) => void;
}) {
  const existingRocket = existingRecord?.services.rocket;
  const hasExistingRocket =
    Boolean(existingRocket) &&
    ((existingRocket?.amount ?? 0) > 0 || (existingRocket?.deliveries ?? 0) > 0);

  return (
    <div className="min-w-0 rounded-xl border border-gray-100 bg-gray-50 p-3">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="text-sm font-black text-gray-900">{formatShortDate(row.date)}</span>
        <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-gray-600 ring-1 ring-gray-200">
          {existingRecord ? (hasExistingRocket ? "Rocket記録あり" : "記録あり") : "新規"}
        </span>
      </div>

      {hasExistingRocket && existingRocket && (
        <div className="mt-2 rounded-lg bg-white px-2 py-1.5 text-[11px] font-bold leading-5 text-gray-600">
          <div>
            既存 {formatCurrency(existingRocket.amount)} / {existingRocket.deliveries}件
          </div>
          <div>
            読取 {formatCurrency(Number(row.amountInput) || 0)} /{" "}
            {Number(row.deliveriesInput) || 0}件
          </div>
        </div>
      )}

      <div className="mt-2 grid grid-cols-[1fr_5.5rem] gap-2">
        <label className="min-w-0 text-[11px] font-bold text-gray-600">
          金額
          <div className="mt-1 flex h-10 min-w-0 items-center rounded-lg border border-gray-200 bg-white px-2 focus-within:border-green-500">
            <input
              type="text"
              inputMode="numeric"
              value={formatNumberInput(row.amountInput)}
              onChange={(event) =>
                onChange(row.id, (current) => ({
                  ...current,
                  amountInput: event.target.value.replace(/[^\d]/g, ""),
                }))
              }
              className="w-full min-w-0 border-none bg-transparent text-right text-sm font-bold text-gray-900 outline-none"
              placeholder="0"
            />
            <span className="ml-1 shrink-0 text-xs text-gray-500">円</span>
          </div>
        </label>
        <label className="min-w-0 text-[11px] font-bold text-gray-600">
          件数
          <div className="mt-1 flex h-10 min-w-0 items-center rounded-lg border border-gray-200 bg-white px-2 focus-within:border-green-500">
            <input
              type="text"
              inputMode="numeric"
              value={row.deliveriesInput}
              onChange={(event) =>
                onChange(row.id, (current) => ({
                  ...current,
                  deliveriesInput: event.target.value.replace(/[^\d]/g, ""),
                }))
              }
              className="w-full min-w-0 border-none bg-transparent text-right text-sm font-bold text-gray-900 outline-none"
              placeholder="0"
            />
            <span className="ml-1 shrink-0 text-xs text-gray-500">件</span>
          </div>
        </label>
      </div>

      <div className="mt-2 flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1">
          {row.adjustmentAmount > 0 && (
            <span className="rounded-full bg-green-100 px-2 py-0.5 text-[10px] font-bold text-green-700">
              調整 +{formatCurrency(row.adjustmentAmount)}
            </span>
          )}
        </div>
        <label className="flex shrink-0 items-center gap-1.5 text-[11px] font-black text-gray-700">
          <input
            type="checkbox"
            checked={row.selected}
            onChange={(event) =>
              onChange(row.id, (current) => ({
                ...current,
                selected: event.target.checked,
              }))
            }
            className="h-4 w-4"
          />
          反映する
        </label>
      </div>
    </div>
  );
}

function ConfirmImportCard({
  items,
  recordsByDate,
  totalAmount,
  totalDeliveries,
  onCancel,
  onImport,
}: {
  items: PendingImportItem[];
  recordsByDate: Map<string, UbalogStoredRecord>;
  totalAmount: number;
  totalDeliveries: number;
  onCancel: () => void;
  onImport: () => void;
}) {
  return (
    <div className="rounded-xl border border-green-100 bg-green-50 p-3">
      <div className="text-sm font-black text-green-900">この内容で反映しますか？</div>
      <div className="mt-1 text-xs font-bold leading-5 text-green-800">
        <div>{items.length}日分</div>
        <div>合計 {formatCurrency(totalAmount)}</div>
        <div>{totalDeliveries}件</div>
      </div>
      <div className="mt-2 max-h-32 overflow-y-auto rounded-lg bg-white px-2 py-1 text-[11px] font-bold leading-5 text-gray-600">
        {items.map((item) => {
          const existing = recordsByDate.get(item.row.date);
          return (
            <div key={item.row.id} className="flex justify-between gap-2 border-b border-gray-50 py-1 last:border-b-0">
              <span>{formatShortDate(item.row.date)}</span>
              <span>
                {formatCurrency(item.amount)} / {item.deliveries}件
                {existing ? " 更新" : " 追加"}
              </span>
            </div>
          );
        })}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="h-10 rounded-xl bg-white text-xs font-black text-gray-600 ring-1 ring-gray-200"
        >
          戻る
        </button>
        <button
          type="button"
          onClick={onImport}
          className="h-10 rounded-xl bg-green-600 text-xs font-black text-white"
        >
          Rocket欄に反映
        </button>
      </div>
    </div>
  );
}

function formatCurrency(amount: number) {
  return `¥${Math.max(0, Math.round(amount)).toLocaleString("ja-JP")}`;
}

function formatShortDate(date: string) {
  return date.slice(5).replace("-", "/");
}

function formatNumberInput(value: string) {
  if (!value) return "";
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue.toLocaleString("ja-JP") : value;
}
