import { useStudySettings, type StudySettings } from "../../lib/studies/settings.ts";
import { cn } from "../../lib/utils.ts";

/** Inline options for a chart study, shown under its entry in the plugins menu. */
export function StudyOptions({ id }: { id: string }) {
  const { settings, update } = useStudySettings();
  const chip = (on: boolean, label: string, onClick: () => void) => (
    <button
      key={label}
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        "px-1.5 py-0.5 rounded border text-[10px]",
        on ? "border-primary/50 bg-primary/15 text-primary" : "border-border text-muted-foreground hover:bg-secondary",
      )}
    >
      {label}
    </button>
  );

  if (id === "volume-profile") {
    const p = settings.profile;
    return (
      <div className="px-3 pb-2 pl-9 space-y-1.5 text-[10px]" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-wrap gap-1">
          {(
            [
              ["session", "Session"],
              ["day", "Day"],
              ["week", "Week"],
              ["visible", "Visible range"],
            ] as Array<[StudySettings["profile"]["period"], string]>
          ).map(([v, l]) => chip(p.period === v, l, () => update("profile", { period: v })))}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {chip(p.mode === "volume", "Volume", () => update("profile", { mode: "volume" }))}
          {chip(p.mode === "tpo", "TPO (time)", () => update("profile", { mode: "tpo" }))}
          {chip(p.showPrevious, "Prev VA", () => update("profile", { showPrevious: !p.showPrevious }))}
        </div>
        <label className="flex items-center gap-1 text-muted-foreground">
          Rows
          <input
            type="number"
            min={10}
            max={120}
            value={p.rows}
            onChange={(e) => update("profile", { rows: Math.min(120, Math.max(10, Number(e.target.value) || 30)) })}
            className="w-12 h-5 text-[10px] px-1"
          />
          VA %
          <input
            type="number"
            min={50}
            max={95}
            value={Math.round(p.valueArea * 100)}
            onChange={(e) =>
              update("profile", { valueArea: Math.min(0.95, Math.max(0.5, (Number(e.target.value) || 70) / 100)) })
            }
            className="w-12 h-5 text-[10px] px-1"
          />
        </label>
      </div>
    );
  }
  if (id === "killzones") {
    const s = settings.sessions;
    return (
      <div className="px-3 pb-2 pl-9 flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()}>
        {chip(s.asia, "Asia", () => update("sessions", { asia: !s.asia }))}
        {chip(s.london, "London", () => update("sessions", { london: !s.london }))}
        {chip(s.nyam, "NY AM", () => update("sessions", { nyam: !s.nyam }))}
        {chip(s.nypm, "NY PM", () => update("sessions", { nypm: !s.nypm }))}
        {chip(s.extend, "Extend H/L", () => update("sessions", { extend: !s.extend }))}
      </div>
    );
  }
  if (id === "key-levels") {
    const l = settings.levels;
    return (
      <div className="px-3 pb-2 pl-9 flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()}>
        {chip(l.day, "Day", () => update("levels", { day: !l.day }))}
        {chip(l.week, "Week", () => update("levels", { week: !l.week }))}
        {chip(l.month, "Month", () => update("levels", { month: !l.month }))}
      </div>
    );
  }
  return null;
}
