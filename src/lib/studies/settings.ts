import { create } from "zustand";
import { safeStorage } from "../safe-storage.ts";
import type { ProfileMode } from "./volumeProfile.ts";

/** User options for the chart studies, saved on this device. */
export interface StudySettings {
  profile: {
    period: "session" | "day" | "week" | "visible";
    mode: ProfileMode;
    rows: number;
    valueArea: number;
    /** Carry the previous period's VAH / POC / VAL onto the current one. */
    showPrevious: boolean;
  };
  sessions: { asia: boolean; london: boolean; nyam: boolean; nypm: boolean; extend: boolean };
  levels: { day: boolean; week: boolean; month: boolean };
  trend: { emaPeriod: number; stPeriod: number; stMult: number; showLines: boolean };
  range: { period: number; mult: number; maxRunAtr: number };
  avwap: { anchors: Record<string, number>; picking: boolean; band1: boolean; band2: boolean };
  htf: { timeframe: "auto" | "15m" | "1h" | "4h" | "1d" | "1w"; count: number };
  /** Alert when a study prints a new signal (toast, notification, Discord). */
  alerts: { trend: boolean; range: boolean; rsiDiv: boolean };
}

export const STUDY_SETTINGS_KEY = "oc:study-settings:v1";

export const DEFAULT_STUDY_SETTINGS: StudySettings = {
  profile: { period: "day", mode: "volume", rows: 30, valueArea: 0.7, showPrevious: true },
  sessions: { asia: true, london: true, nyam: true, nypm: true, extend: true },
  levels: { day: true, week: true, month: true },
  trend: { emaPeriod: 21, stPeriod: 10, stMult: 3, showLines: true },
  range: { period: 50, mult: 2.5, maxRunAtr: 1.5 },
  avwap: { anchors: {}, picking: false, band1: true, band2: true },
  htf: { timeframe: "auto", count: 5 },
  alerts: { trend: false, range: false, rsiDiv: false },
};

function load(): StudySettings {
  const saved = safeStorage.getJSON<Partial<StudySettings>>(STUDY_SETTINGS_KEY, {});
  return {
    profile: { ...DEFAULT_STUDY_SETTINGS.profile, ...saved.profile },
    sessions: { ...DEFAULT_STUDY_SETTINGS.sessions, ...saved.sessions },
    levels: { ...DEFAULT_STUDY_SETTINGS.levels, ...saved.levels },
    trend: { ...DEFAULT_STUDY_SETTINGS.trend, ...saved.trend },
    range: { ...DEFAULT_STUDY_SETTINGS.range, ...saved.range },
    // Picking an anchor never survives a reload.
    avwap: { ...DEFAULT_STUDY_SETTINGS.avwap, ...saved.avwap, picking: false },
    htf: { ...DEFAULT_STUDY_SETTINGS.htf, ...saved.htf },
    alerts: { ...DEFAULT_STUDY_SETTINGS.alerts, ...saved.alerts },
  };
}

interface Store {
  settings: StudySettings;
  update: <K extends keyof StudySettings>(key: K, patch: Partial<StudySettings[K]>) => void;
}

export const useStudySettings = create<Store>((set, get) => ({
  settings: load(),
  update: (key, patch) => {
    const settings = { ...get().settings, [key]: { ...get().settings[key], ...patch } };
    safeStorage.setJSON(STUDY_SETTINGS_KEY, settings);
    set({ settings });
  },
}));
