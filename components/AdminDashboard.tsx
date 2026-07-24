"use client";

import { useEffect, useMemo, useState } from "react";
import AppHeader from "@/components/AppHeader";
import BottomMenu from "@/components/BottomMenu";
import {
  clearAdminMode,
  DEFAULT_ADMIN_FILTER_SETTINGS,
  enableAdminFromQuery,
  readAdminFilterSettings,
  saveAdminFilterSettings,
  setAdminMode,
  verifyAdminKey,
  type AdminFilterSettings,
} from "@/lib/admin";
import {
  fetchSharedRealtimeOffersForAdmin,
  loadLocalRealtimeOffers,
  saveLocalRealtimeOffers,
  setSharedRealtimeOfferHidden,
  type SharedRealtimeOffer,
} from "@/lib/realtime";
import {
  fetchSharedRecordsForAdmin,
  loadLocalRecords,
  saveLocalRecords,
  setSharedRecordHidden,
  type SharedRecord,
} from "@/lib/sharedRecords";

type AdminTab = "records" | "offers" | "settings";

function formatCurrency(value: unknown) {
  const amount = Number(value) || 0;
  return `¥${amount.toLocaleString("ja-JP")}`;
}

function formatDateTime(value?: string) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("ja-JP", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function recordName(record: SharedRecord) {
  return (
    record.displayName ||
    record.name ||
    record.rankingName ||
    record.nickname ||
    "匿名"
  );
}

function recordDeliveries(record: SharedRecord) {
  return Object.values(record.services ?? {}).reduce(
    (sum, service) => sum + (Number(service?.deliveries) || 0),
    0
  );
}

function serviceAmount(record: SharedRecord, key: string) {
  return Number(record.services?.[key]?.amount) || 0;
}

function recordKey(record: SharedRecord) {
  if (record.firestoreId) return `firestore:${record.firestoreId}`;
  if (record.deviceId) return `device:${record.deviceId}:${record.date}`;
  if (record.userId) return `user:${record.userId}:${record.date}`;
  return `fallback:${record.date}:${recordName(record)}:${record.total}`;
}

function recordKeys(record: SharedRecord) {
  return [
    record.firestoreId ? `firestore:${record.firestoreId}` : "",
    record.deviceId ? `device:${record.deviceId}:${record.date}` : "",
    record.userId ? `user:${record.userId}:${record.date}` : "",
    record.ownerId ? `owner:${record.ownerId}:${record.date}` : "",
    recordName(record)
      ? `name:${record.date}:${recordName(record)}:${record.total}`
      : "",
  ].filter(Boolean);
}

function recordTime(record: SharedRecord) {
  return new Date(record.updatedAt || record.createdAt || "").getTime() || 0;
}

function mergeAdminRecords(localRecords: SharedRecord[], remoteRecords: SharedRecord[]) {
  const map = new Map<string, SharedRecord>();
  const aliases = new Map<string, string>();
  for (const record of [...remoteRecords, ...localRecords]) {
    const keys = recordKeys(record);
    const key = keys.map((item) => aliases.get(item)).find(Boolean) ?? keys[0] ?? recordKey(record);
    const current = map.get(key);
    if (!current || recordTime(record) >= recordTime(current)) {
      map.set(key, record);
    }
    keys.forEach((item) => aliases.set(item, key));
  }
  return [...map.values()].sort((a, b) => recordTime(b) - recordTime(a));
}

function mergeAdminOffers(
  localOffers: SharedRealtimeOffer[],
  remoteOffers: SharedRealtimeOffer[]
) {
  const map = new Map<string, SharedRealtimeOffer>();
  for (const offer of [...remoteOffers, ...localOffers]) {
    if (!offer.id) continue;
    const current = map.get(offer.id);
    const nextTime = new Date(offer.createdAt || "").getTime() || 0;
    const currentTime = new Date(current?.createdAt || "").getTime() || 0;
    if (!current || nextTime >= currentTime) map.set(offer.id, offer);
  }
  return [...map.values()].sort((a, b) =>
    (b.createdAt || "").localeCompare(a.createdAt || "")
  );
}

function includesSearch(value: string, query: string) {
  return value.toLowerCase().includes(query.toLowerCase());
}

function updateLocalRecordHidden(target: SharedRecord, hidden: boolean, reason: string) {
  const now = new Date().toISOString();
  const targetKeys = new Set(recordKeys(target));
  const nextRecord = {
    ...target,
    hidden,
    hiddenAt: hidden ? now : target.hiddenAt,
    hiddenReason: hidden ? reason : target.hiddenReason,
  };
  const records = loadLocalRecords();
  let matched = false;
  const next = records.map((record) => {
    if (!recordKeys(record).some((key) => targetKeys.has(key))) return record;
    matched = true;
    return nextRecord;
  });
  saveLocalRecords(matched ? next : [nextRecord, ...next]);
  window.dispatchEvent(new Event("ubalog-records-updated"));
  return nextRecord;
}

function updateLocalOfferHidden(target: SharedRealtimeOffer, hidden: boolean, reason: string) {
  const now = new Date().toISOString();
  const nextOffer = {
    ...target,
    hidden,
    hiddenAt: hidden ? now : target.hiddenAt,
    hiddenReason: hidden ? reason : target.hiddenReason,
  };
  const offers = loadLocalRealtimeOffers();
  let matched = false;
  const next = offers.map((offer) => {
    if (offer.id !== target.id) return offer;
    matched = true;
    return nextOffer;
  });
  saveLocalRealtimeOffers(matched ? next : [nextOffer, ...next]);
  return nextOffer;
}

export default function AdminDashboard() {
  const [enabled, setEnabled] = useState(false);
  const [keyInput, setKeyInput] = useState("");
  const [message, setMessage] = useState("");
  const [tab, setTab] = useState<AdminTab>("records");
  const [query, setQuery] = useState("");
  const [reason, setReason] = useState("管理画面から変更");
  const [records, setRecords] = useState<SharedRecord[]>([]);
  const [offers, setOffers] = useState<SharedRealtimeOffer[]>([]);
  const [settings, setSettings] = useState<AdminFilterSettings>(
    DEFAULT_ADMIN_FILTER_SETTINGS
  );

  const reload = async () => {
    const localRecords = loadLocalRecords();
    const localOffers = loadLocalRealtimeOffers();
    const [remoteRecords, remoteOffers] = await Promise.all([
      fetchSharedRecordsForAdmin(),
      fetchSharedRealtimeOffersForAdmin(),
    ]);
    setRecords(mergeAdminRecords(localRecords, remoteRecords));
    setOffers(mergeAdminOffers(localOffers, remoteOffers));
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const active = enableAdminFromQuery();
      setEnabled(active);
      setSettings(readAdminFilterSettings());
      if (active) void reload();
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const filteredRecords = useMemo(() => {
    const q = query.trim();
    const source = q
      ? records.filter((record) =>
          includesSearch(
            [
              record.date,
              recordName(record),
              record.deviceId,
              record.userId,
              record.prefecture,
              record.region,
              record.area,
            ].join(" "),
            q
          )
        )
      : records;
    return source.slice(0, 100);
  }, [query, records]);

  const filteredOffers = useMemo(() => {
    const q = query.trim();
    const source = q
      ? offers.filter((offer) =>
          includesSearch(
            [
              offer.createdAt,
              offer.name,
              offer.deviceId,
              offer.service,
              offer.area,
              offer.shopName,
              offer.dropoffArea,
              offer.comment,
            ].join(" "),
            q
          )
        )
      : offers;
    return source.slice(0, 100);
  }, [query, offers]);

  const handleLogin = () => {
    if (!verifyAdminKey(keyInput)) {
      setMessage("管理キーを確認してください");
      return;
    }
    setAdminMode(true);
    setEnabled(true);
    setMessage("管理モードに入りました");
    void reload();
  };

  const handleLogout = () => {
    clearAdminMode();
    setEnabled(false);
    setRecords([]);
    setOffers([]);
    setMessage("管理モードを終了しました");
  };

  const updateRecordHidden = (record: SharedRecord, hidden: boolean) => {
    const nextRecord = updateLocalRecordHidden(record, hidden, reason || "管理画面から変更");
    setRecords((current) =>
      mergeAdminRecords(
        current.map((item) => (recordKey(item) === recordKey(record) ? nextRecord : item)),
        []
      )
    );
    void setSharedRecordHidden(record, hidden, reason || "管理画面から変更");
  };

  const updateOfferHidden = (offer: SharedRealtimeOffer, hidden: boolean) => {
    const nextOffer = updateLocalOfferHidden(offer, hidden, reason || "管理画面から変更");
    setOffers((current) =>
      mergeAdminOffers(
        current.map((item) => (item.id === offer.id ? nextOffer : item)),
        []
      )
    );
    void setSharedRealtimeOfferHidden(offer.id, hidden, reason || "管理画面から変更");
  };

  const saveSettings = () => {
    saveAdminFilterSettings(settings);
    setMessage("設定を保存しました");
  };

  return (
    <main className="mx-auto min-h-screen w-full max-w-[430px] overflow-x-hidden bg-gray-50 pb-28 text-gray-900">
      <AppHeader title="管理画面" />
      <div className="space-y-4 px-4 py-4">
        {!enabled ? (
          <section className="rounded-2xl bg-white p-4 shadow-sm">
            <h1 className="text-lg font-black">管理キーを入力</h1>
            <p className="mt-2 text-sm font-bold text-gray-600">
              管理データはキー確認後に表示します。
            </p>
            <input
              value={keyInput}
              onChange={(event) => setKeyInput(event.target.value)}
              type="password"
              className="mt-4 w-full rounded-xl border border-gray-200 px-3 py-3 text-sm font-bold outline-none focus:border-green-500"
              placeholder="管理キー"
            />
            <button
              type="button"
              onClick={handleLogin}
              className="mt-3 w-full rounded-xl bg-green-600 px-4 py-3 text-sm font-black text-white active:bg-green-700"
            >
              入る
            </button>
            {message && <p className="mt-3 text-xs font-bold text-gray-600">{message}</p>}
          </section>
        ) : (
          <>
            <section className="rounded-2xl bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h1 className="text-lg font-black">管理モード</h1>
                  <p className="text-xs font-bold text-gray-500">
                    records {records.length}件 / offers {offers.length}件
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="rounded-full bg-gray-100 px-3 py-2 text-xs font-black text-gray-700"
                >
                  ログアウト
                </button>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 rounded-2xl bg-gray-100 p-1">
                {[
                  ["records", "記録"],
                  ["offers", "共有"],
                  ["settings", "設定"],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTab(key as AdminTab)}
                    className={`rounded-xl px-2 py-2 text-xs font-black ${
                      tab === key ? "bg-green-600 text-white" : "text-gray-600"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  className="min-w-0 rounded-xl border border-gray-200 px-3 py-2 text-xs font-bold outline-none focus:border-green-500"
                  placeholder="名前・端末・地域で検索"
                />
                <button
                  type="button"
                  onClick={() => void reload()}
                  className="rounded-xl bg-gray-900 px-3 py-2 text-xs font-black text-white"
                >
                  更新
                </button>
              </div>
              <input
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                className="mt-2 w-full rounded-xl border border-gray-200 px-3 py-2 text-xs font-bold outline-none focus:border-green-500"
                placeholder="非表示理由"
              />
              {message && <p className="mt-2 text-xs font-bold text-green-700">{message}</p>}
            </section>

            {tab === "records" && (
              <section className="rounded-2xl bg-white p-4 shadow-sm">
                <h2 className="text-base font-black">記録一覧</h2>
                <div className="mt-3 space-y-3">
                  {filteredRecords.map((record) => (
                    <article
                      key={recordKey(record)}
                      className="rounded-2xl border border-gray-100 bg-gray-50 p-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-black text-gray-500">{record.date}</p>
                          <p className="truncate text-sm font-black">{recordName(record)}</p>
                          <p className="text-xs font-bold text-gray-500">
                            {record.prefecture || "-"} / {record.area || record.region || "-"}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-lg font-black">{formatCurrency(record.total)}</p>
                          <p className="text-xs font-black text-green-700">
                            {record.hidden === true ? "非表示中" : "表示中"}
                          </p>
                        </div>
                      </div>
                      <div className="mt-2 grid grid-cols-3 gap-2 text-center text-[11px] font-bold text-gray-600">
                        <span className="rounded-xl bg-white px-2 py-2">
                          時給 {formatCurrency(record.hourly)}
                        </span>
                        <span className="rounded-xl bg-white px-2 py-2">
                          件数 {recordDeliveries(record)}
                        </span>
                        <span className="rounded-xl bg-white px-2 py-2">
                          稼働 {record.workMinutes ?? 0}分
                        </span>
                      </div>
                      <div className="mt-2 grid grid-cols-5 gap-1 text-center text-[10px] font-bold text-gray-500">
                        <span>U {formatCurrency(serviceAmount(record, "uber"))}</span>
                        <span>R {formatCurrency(serviceAmount(record, "rocket"))}</span>
                        <span>出 {formatCurrency(serviceAmount(record, "demae"))}</span>
                        <span>me {formatCurrency(serviceAmount(record, "menu"))}</span>
                        <span>他 {formatCurrency(serviceAmount(record, "other"))}</span>
                      </div>
                      <p className="mt-2 break-all text-[10px] font-bold text-gray-400">
                        device {record.deviceId || "-"} / user {record.userId || "-"}
                      </p>
                      <p className="mt-1 text-[10px] font-bold text-gray-400">
                        作成 {formatDateTime(record.createdAt)} / 更新 {formatDateTime(record.updatedAt)}
                      </p>
                      {record.hiddenReason && (
                        <p className="mt-1 text-[10px] font-bold text-red-600">
                          理由 {record.hiddenReason}
                        </p>
                      )}
                      <div className="mt-3 flex gap-2">
                        {record.hidden === true ? (
                          <button
                            type="button"
                            onClick={() => updateRecordHidden(record, false)}
                            className="flex-1 rounded-xl bg-green-600 px-3 py-2 text-xs font-black text-white"
                          >
                            表示に戻す
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => updateRecordHidden(record, true)}
                            className="flex-1 rounded-xl bg-red-50 px-3 py-2 text-xs font-black text-red-700"
                          >
                            非表示にする
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                  {filteredRecords.length === 0 && (
                    <p className="rounded-xl bg-gray-50 p-3 text-sm font-bold text-gray-500">
                      表示できる記録がありません
                    </p>
                  )}
                </div>
              </section>
            )}

            {tab === "offers" && (
              <section className="rounded-2xl bg-white p-4 shadow-sm">
                <h2 className="text-base font-black">共有一覧</h2>
                <div className="mt-3 space-y-3">
                  {filteredOffers.map((offer) => (
                    <article
                      key={offer.id}
                      className="rounded-2xl border border-gray-100 bg-gray-50 p-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-black text-gray-500">
                            {formatDateTime(offer.createdAt)}
                          </p>
                          <p className="truncate text-sm font-black">
                            {offer.name || "匿名"} / {offer.service}
                          </p>
                          <p className="text-xs font-bold text-gray-500">
                            {offer.area || "-"}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-lg font-black">{formatCurrency(offer.amount)}</p>
                          <p className="text-xs font-black text-green-700">
                            {offer.hidden === true ? "非表示中" : "表示中"}
                          </p>
                        </div>
                      </div>
                      <div className="mt-2 grid grid-cols-3 gap-2 text-center text-[11px] font-bold text-gray-600">
                        <span className="rounded-xl bg-white px-2 py-2">
                          距離 {offer.distanceKm}km
                        </span>
                        <span className="rounded-xl bg-white px-2 py-2">
                          参考 {formatCurrency(offer.unitPrice)}/km
                        </span>
                        <span className="rounded-xl bg-white px-2 py-2">
                          {offer.rank}ランク
                        </span>
                      </div>
                      <p className="mt-2 break-words text-[10px] font-bold text-gray-500">
                        店舗 {offer.shopName || "-"} / 方面 {offer.dropoffArea || "-"}
                      </p>
                      <p className="mt-1 break-words text-[10px] font-bold text-gray-500">
                        コメント {offer.comment || "-"}
                      </p>
                      <p className="mt-1 break-all text-[10px] font-bold text-gray-400">
                        device {offer.deviceId || "-"} / id {offer.id}
                      </p>
                      {offer.hiddenReason && (
                        <p className="mt-1 text-[10px] font-bold text-red-600">
                          理由 {offer.hiddenReason}
                        </p>
                      )}
                      <div className="mt-3 flex gap-2">
                        {offer.hidden === true ? (
                          <button
                            type="button"
                            onClick={() => updateOfferHidden(offer, false)}
                            className="flex-1 rounded-xl bg-green-600 px-3 py-2 text-xs font-black text-white"
                          >
                            表示に戻す
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => updateOfferHidden(offer, true)}
                            className="flex-1 rounded-xl bg-red-50 px-3 py-2 text-xs font-black text-red-700"
                          >
                            非表示にする
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                  {filteredOffers.length === 0 && (
                    <p className="rounded-xl bg-gray-50 p-3 text-sm font-bold text-gray-500">
                      表示できる共有がありません
                    </p>
                  )}
                </div>
              </section>
            )}

            {tab === "settings" && (
              <section className="rounded-2xl bg-white p-4 shadow-sm">
                <h2 className="text-base font-black">自動非表示設定</h2>
                <div className="mt-3 space-y-3">
                  <label className="block text-xs font-black text-gray-700">
                    NG表示名
                    <textarea
                      value={settings.ngDisplayNames}
                      onChange={(event) =>
                        setSettings((current) => ({
                          ...current,
                          ngDisplayNames: event.target.value,
                        }))
                      }
                      className="mt-1 h-20 w-full rounded-xl border border-gray-200 px-3 py-2 text-xs font-bold outline-none focus:border-green-500"
                      placeholder="改行またはカンマ区切り"
                    />
                  </label>
                  <label className="block text-xs font-black text-gray-700">
                    NGワード
                    <textarea
                      value={settings.ngWords}
                      onChange={(event) =>
                        setSettings((current) => ({
                          ...current,
                          ngWords: event.target.value,
                        }))
                      }
                      className="mt-1 h-20 w-full rounded-xl border border-gray-200 px-3 py-2 text-xs font-bold outline-none focus:border-green-500"
                      placeholder="改行またはカンマ区切り"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      ["salesMax", "売上上限"],
                      ["hourlyMax", "時給上限"],
                      ["deliveriesMax", "件数上限"],
                      ["unitMax", "1件単価上限"],
                      ["realtimeAmountMax", "共有報酬上限"],
                      ["realtimeUnitPriceMax", "共有参考単価上限"],
                    ].map(([key, label]) => (
                      <label key={key} className="block text-xs font-black text-gray-700">
                        {label}
                        <input
                          value={settings[key as keyof AdminFilterSettings] as number}
                          onChange={(event) =>
                            setSettings((current) => ({
                              ...current,
                              [key]: Math.max(0, Number(event.target.value) || 0),
                            }))
                          }
                          type="number"
                          min={0}
                          className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-xs font-bold outline-none focus:border-green-500"
                        />
                      </label>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={saveSettings}
                    className="w-full rounded-xl bg-green-600 px-4 py-3 text-sm font-black text-white"
                  >
                    設定を保存
                  </button>
                </div>
              </section>
            )}
          </>
        )}
      </div>
      <BottomMenu />
    </main>
  );
}
