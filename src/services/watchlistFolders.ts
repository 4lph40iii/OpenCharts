import { create } from "zustand";
import { safeStorage } from "../lib/safe-storage.ts";

/**
 * Watchlist folders: named lists of symbols ("Majors", "Metals", "Swing
 * ideas"), on top of the single favourites star. Saved on this device and
 * shared by every watchlist (Hyperliquid, MT5, demo).
 */

export interface WatchlistFolder {
  id: string;
  name: string;
  symbols: string[];
}

export const FOLDERS_KEY = "oc:watchlist-folders:v1";
const MAX_NAME = 32;

export function parseFolders(raw: unknown): WatchlistFolder[] {
  if (!Array.isArray(raw)) return [];
  const out: WatchlistFolder[] = [];
  for (const f of raw) {
    if (!f || typeof f !== "object") continue;
    const { id, name, symbols } = f as Partial<WatchlistFolder>;
    if (typeof id !== "string" || typeof name !== "string" || !name.trim()) continue;
    out.push({
      id,
      name: name.trim().slice(0, MAX_NAME),
      symbols: Array.isArray(symbols) ? [...new Set(symbols.filter((s): s is string => typeof s === "string"))] : [],
    });
  }
  return out;
}

interface FoldersState {
  folders: WatchlistFolder[];
  create: (name: string, firstSymbol?: string) => WatchlistFolder | null;
  rename: (id: string, name: string) => void;
  remove: (id: string) => void;
  /** Add the symbol to the folder, or take it out if it is already there. */
  toggle: (id: string, symbol: string) => void;
}

function newId(): string {
  return `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export const useWatchlistFolders = create<FoldersState>((set, get) => {
  const commit = (folders: WatchlistFolder[]) => {
    safeStorage.setJSON(FOLDERS_KEY, folders);
    set({ folders });
  };
  return {
    folders: parseFolders(safeStorage.getJSON<unknown>(FOLDERS_KEY, [])),
    create: (name, firstSymbol) => {
      const n = name.trim().slice(0, MAX_NAME);
      if (!n) return null;
      const folder = { id: newId(), name: n, symbols: firstSymbol ? [firstSymbol] : [] };
      commit([...get().folders, folder]);
      return folder;
    },
    rename: (id, name) => {
      const n = name.trim().slice(0, MAX_NAME);
      if (!n) return;
      commit(get().folders.map((f) => (f.id === id ? { ...f, name: n } : f)));
    },
    remove: (id) => commit(get().folders.filter((f) => f.id !== id)),
    toggle: (id, symbol) =>
      commit(
        get().folders.map((f) =>
          f.id !== id
            ? f
            : {
                ...f,
                symbols: f.symbols.includes(symbol) ? f.symbols.filter((s) => s !== symbol) : [...f.symbols, symbol],
              },
        ),
      ),
  };
});
