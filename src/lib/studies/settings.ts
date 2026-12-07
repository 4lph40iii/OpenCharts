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
}

export const STUDY_SETTINGS_KEY = "oc:study-settings:v1";

export const DEFAULT_STUDY_SETTINGS: StudySettings = {
  profile: { period: "day", mode: "volume", rows: 30, valueArea: 0.7, showPrevious: true },
  sessions: { asia: true, london: true, nyam: true, nypm: true, extend: true },
  levels: { day: true, week: true, month: true },
};

function load(): StudySettings {
  const saved = safeStorage.getJSON<Partial<StudySettings>>(STUDY_SETTINGS_KEY, {});
  return {
    profile: { ...DEFAULT_STUDY_SETTINGS.profile, ...saved.profile },
    sessions: { ...DEFAULT_STUDY_SETTINGS.sessions, ...saved.sessions },
    levels: { ...DEFAULT_STUDY_SETTINGS.levels, ...saved.levels },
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
