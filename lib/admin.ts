"use client";

import { useState } from "react";
import type { SharedRealtimeOffer } from "@/lib/realtime";
import type { SharedRecord } from "@/lib/sharedRecords";

const ADMIN_STORAGE_KEY = "ubalog-admin-enabled";
export const ADMIN_FILTER_SETTINGS_KEY = "ubalog-admin-filter-settings";

export type AdminFilterSettings = {
  ngDisplayNames: string;
  salesMax: number;
  hourlyMax: number;
  deliveriesMax: number;
  unitMax: number;
  realtimeAmountMax: number;
  realtimeUnitPriceMax: number;
  ngWords: string;
};

export const DEFAULT_ADMIN_FILTER_SETTINGS: AdminFilterSettings = {
  ngDisplayNames: "",
  salesMax: 100000,
  hourlyMax: 20000,
  deliveriesMax: 100,
  unitMax: 5000,
  realtimeAmountMax: 10000,
  realtimeUnitPriceMax: 3000,
  ngWords: "",
};

function adminKey() {
  return process.env.NEXT_PUBLIC_UBALOG_ADMIN_KEY?.trim() ?? "";
}

function toSafeNumber(value: unknown, fallback: number) {
  const next = Number(value);
  if (!Number.isFinite(next) || next < 0) return fallback;
  return Math.round(next);
}

function normalizeText(value: unknown) {
  return String(value ?? "").trim().toLowerCase();
}

function listFromText(value: string) {
  return value
    .split(/[\n,、]+/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

function includesAny(value: string, words: string[]) {
  const normalized = normalizeText(value);
  return words.some((word) => normalized.includes(word));
}

export function isAdminMode() {
  if (typeof window === "undefined") return false;
  return localStorage.getItem(ADMIN_STORAGE_KEY) === "true";
}

export function setAdminMode(enabled: boolean) {
  if (typeof window === "undefined") return;
  if (enabled) localStorage.setItem(ADMIN_STORAGE_KEY, "true");
  else localStorage.removeItem(ADMIN_STORAGE_KEY);
}

export function verifyAdminKey(value: string) {
  const key = adminKey();
  return Boolean(key && value.trim() === key);
}

export function enableAdminFromQuery() {
  if (typeof window === "undefined") return false;

  try {
    const params = new URLSearchParams(window.location.search);
    const value = params.get("key") ?? params.get("admin");
    if (value && verifyAdminKey(value)) {
      setAdminMode(true);
      return true;
    }
  } catch {
    return isAdminMode();
  }

  return isAdminMode();
}

export function clearAdminMode() {
  setAdminMode(false);
}

export function useAdminMode() {
  const [enabled] = useState(() => enableAdminFromQuery());
  return enabled;
}

export function readAdminFilterSettings(): AdminFilterSettings {
  if (typeof window === "undefined") return DEFAULT_ADMIN_FILTER_SETTINGS;

  try {
    const parsed = JSON.parse(
      localStorage.getItem(ADMIN_FILTER_SETTINGS_KEY) || "{}"
    ) as Partial<AdminFilterSettings>;
    return {
      ngDisplayNames:
        typeof parsed.ngDisplayNames === "string"
          ? parsed.ngDisplayNames
          : DEFAULT_ADMIN_FILTER_SETTINGS.ngDisplayNames,
      salesMax: toSafeNumber(
        parsed.salesMax,
        DEFAULT_ADMIN_FILTER_SETTINGS.salesMax
      ),
      hourlyMax: toSafeNumber(
        parsed.hourlyMax,
        DEFAULT_ADMIN_FILTER_SETTINGS.hourlyMax
      ),
      deliveriesMax: toSafeNumber(
        parsed.deliveriesMax,
        DEFAULT_ADMIN_FILTER_SETTINGS.deliveriesMax
      ),
      unitMax: toSafeNumber(
        parsed.unitMax,
        DEFAULT_ADMIN_FILTER_SETTINGS.unitMax
      ),
      realtimeAmountMax: toSafeNumber(
        parsed.realtimeAmountMax,
        DEFAULT_ADMIN_FILTER_SETTINGS.realtimeAmountMax
      ),
      realtimeUnitPriceMax: toSafeNumber(
        parsed.realtimeUnitPriceMax,
        DEFAULT_ADMIN_FILTER_SETTINGS.realtimeUnitPriceMax
      ),
      ngWords:
        typeof parsed.ngWords === "string"
          ? parsed.ngWords
          : DEFAULT_ADMIN_FILTER_SETTINGS.ngWords,
    };
  } catch {
    return DEFAULT_ADMIN_FILTER_SETTINGS;
  }
}

export function saveAdminFilterSettings(settings: AdminFilterSettings) {
  if (typeof window === "undefined") return;
  localStorage.setItem(ADMIN_FILTER_SETTINGS_KEY, JSON.stringify(settings));
}

function recordDisplayName(record: SharedRecord) {
  return (
    record.displayName ||
    record.name ||
    record.rankingName ||
    record.nickname ||
    ""
  );
}

function recordDeliveries(record: SharedRecord) {
  return Object.values(record.services ?? {}).reduce(
    (sum, service) => sum + (Number(service?.deliveries) || 0),
    0
  );
}

export function evaluateRecordForAdminFilter(record: SharedRecord) {
  const settings = readAdminFilterSettings();
  const ngNames = listFromText(settings.ngDisplayNames);
  const ngWords = listFromText(settings.ngWords);
  const displayName = recordDisplayName(record);
  const deliveries = recordDeliveries(record);
  const unit = deliveries > 0 ? Math.round((Number(record.total) || 0) / deliveries) : 0;

  if (displayName && includesAny(displayName, ngNames)) return "表示名の確認";
  if (record.comment && includesAny(record.comment, ngWords)) return "入力内容の確認";
  if ((Number(record.total) || 0) > settings.salesMax) return "売上上限を超過";
  if ((Number(record.hourly) || 0) > settings.hourlyMax) return "時給上限を超過";
  if (deliveries > settings.deliveriesMax) return "件数上限を超過";
  if (unit > settings.unitMax) return "1件単価上限を超過";

  return null;
}

export function applyAdminRecordFilter<T extends SharedRecord>(
  record: T,
  now = new Date().toISOString()
) {
  const reason = evaluateRecordForAdminFilter(record);
  if (!reason) return record;
  return {
    ...record,
    hidden: true,
    hiddenAt: now,
    hiddenReason: reason,
  };
}

export function evaluateRealtimeOfferForAdminFilter(offer: SharedRealtimeOffer) {
  const settings = readAdminFilterSettings();
  const ngNames = listFromText(settings.ngDisplayNames);
  const ngWords = listFromText(settings.ngWords);

  if (offer.name && includesAny(offer.name, ngNames)) return "表示名の確認";
  if (offer.comment && includesAny(offer.comment, ngWords)) return "入力内容の確認";
  if ((Number(offer.amount) || 0) > settings.realtimeAmountMax) {
    return "報酬上限を超過";
  }
  if ((Number(offer.unitPrice) || 0) > settings.realtimeUnitPriceMax) {
    return "参考単価上限を超過";
  }

  return null;
}

export function applyAdminRealtimeOfferFilter<T extends SharedRealtimeOffer>(
  offer: T,
  now = new Date().toISOString()
) {
  const reason = evaluateRealtimeOfferForAdminFilter(offer);
  if (!reason) return offer;
  return {
    ...offer,
    hidden: true,
    hiddenAt: now,
    hiddenReason: reason,
  };
}

export const isAdminEnabled = isAdminMode;
export const enableAdminModeFromQuery = enableAdminFromQuery;
