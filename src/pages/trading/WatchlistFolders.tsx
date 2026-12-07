import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Folder, FolderPlus, Pencil, Plus, Trash2 } from "lucide-react";
import { cn } from "../../lib/utils.ts";
import { useWatchlistFolders } from "../../services/watchlistFolders.ts";

/** Inline "new folder" name box. */
function NewFolderInput({ onDone, firstSymbol }: { onDone: (id: string | null) => void; firstSymbol?: string }) {
  const create = useWatchlistFolders((s) => s.create);
  const [name, setName] = useState("");
  // Enter and the blur that follows must not create two folders.
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(save ? (create(name, firstSymbol)?.id ?? null) : null);
  };
  const submit = () => finish(true);
  return (
    <input
      autoFocus
      aria-label="New folder name"
      placeholder="Folder name"
      value={name}
      maxLength={32}
      onChange={(e) => setName(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") submit();
        if (e.key === "Escape") finish(false);
      }}
      onBlur={submit}
      className="h-5 w-24 px-1 text-[10px]"
    />
  );
}

/**
 * Folder tabs for the watchlist's category row: one chip per folder, plus a
 * "+" to add one. The selected folder gets rename and delete buttons.
 */
export function FolderTabs({ active, onSelect }: { active: string | null; onSelect: (id: string | null) => void }) {
  const { folders, rename, remove } = useWatchlistFolders();
  const [adding, setAdding] = useState(false);
  const chip = "flex items-center gap-1 whitespace-nowrap rounded px-2 py-0.5";
  return (
    <>
      {folders.map((f) => {
        const on = active === f.id;
        return (
          <span key={f.id} className={cn(chip, on ? "bg-primary text-primary-foreground" : "hover:bg-secondary")}>
            <button type="button" onClick={() => onSelect(on ? null : f.id)} className="flex items-center gap-1" title={`Folder: ${f.name}`}>
              <Folder className="h-2.5 w-2.5" aria-hidden />
              {f.name}
              <span className="opacity-60">{f.symbols.length}</span>
            </button>
            {on && (
              <>
                <button
                  type="button"
                  aria-label={`Rename folder ${f.name}`}
                  title="Rename"
                  onClick={() => {
                    const n = window.prompt("Folder name", f.name);
                    if (n) rename(f.id, n);
                  }}
                  className="opacity-70 hover:opacity-100"
                >
                  <Pencil className="h-2.5 w-2.5" />
                </button>
                <button
                  type="button"
                  aria-label={`Delete folder ${f.name}`}
                  title="Delete folder"
                  onClick={() => {
                    if (window.confirm(`Delete the folder "${f.name}"? The markets stay in the watchlist.`)) {
                      remove(f.id);
                      onSelect(null);
                    }
                  }}
                  className="opacity-70 hover:opacity-100"
                >
                  <Trash2 className="h-2.5 w-2.5" />
                </button>
              </>
            )}
          </span>
        );
      })}
      {adding ? (
        <NewFolderInput
          onDone={(id) => {
            setAdding(false);
            if (id) onSelect(id);
          }}
        />
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className={cn(chip, "text-muted-foreground hover:bg-secondary hover:text-foreground")}
          title="New watchlist folder"
          aria-label="New watchlist folder"
        >
          <Plus className="h-2.5 w-2.5" />
          Folder
        </button>
      )}
    </>
  );
}

/** Per-row button: tick the folders a symbol belongs to. */
export function FolderMenuButton({ symbol }: { symbol: string }) {
  const { folders, toggle } = useWatchlistFolders();
  const [pos, setPos] = useState<{ top: number; left: number; host: Element } | null>(null);
  const [adding, setAdding] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const inAny = folders.some((f) => f.symbols.includes(symbol));

  useEffect(() => {
    if (!pos) return;
    const close = (e: MouseEvent) => {
      if (menu.current?.contains(e.target as Node) || btn.current?.contains(e.target as Node)) return;
      setPos(null);
      setAdding(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [pos]);

  const open = () => {
    if (pos) {
      setPos(null);
      return;
    }
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    setPos({
      top: Math.min(r.bottom + 2, window.innerHeight - 220),
      left: Math.max(4, r.left - 150),
      // Styles are scoped under the app root, so the menu must live inside it.
      host: btn.current?.closest(".opencharts") ?? document.body,
    });
  };

  return (
    <>
      <button
        ref={btn}
        type="button"
        onClick={open}
        aria-label={`Folders for ${symbol}`}
        aria-expanded={!!pos}
        title="Add to a folder"
        className={cn(
          "mr-1 shrink-0",
          inAny ? "text-primary" : "text-muted-foreground/30 hover:text-primary/70",
        )}
      >
        <FolderPlus className="h-3 w-3" />
      </button>
      {pos &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            style={{ position: "fixed", top: pos.top, left: pos.left }}
            className="z-[200] w-44 rounded border border-border bg-card p-1 text-xs shadow-lg"
          >
            <div className="px-2 py-1 text-[10px] uppercase tracking-wider text-muted-foreground">Folders</div>
            {folders.length === 0 && !adding && (
              <div className="px-2 py-1 text-[11px] text-muted-foreground">No folders yet.</div>
            )}
            {folders.map((f) => {
              const on = f.symbols.includes(symbol);
              return (
                <button
                  key={f.id}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={on}
                  onClick={() => toggle(f.id, symbol)}
                  className="flex w-full items-center gap-2 rounded px-2 py-1 text-left hover:bg-secondary"
                >
                  <span className="w-3">{on && <Check className="h-3 w-3 text-primary" />}</span>
                  <span className="truncate">{f.name}</span>
                </button>
              );
            })}
            <div className="px-2 py-1">
              {adding ? (
                <NewFolderInput firstSymbol={symbol} onDone={() => setAdding(false)} />
              ) : (
                <button type="button" onClick={() => setAdding(true)} className="flex items-center gap-1 text-primary hover:underline">
                  <Plus className="h-3 w-3" /> New folder
                </button>
              )}
            </div>
          </div>,
          pos.host,
        )}
    </>
  );
}
