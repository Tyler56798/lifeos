import { HU } from "@/lib/palette";

// One-click raw exports (plain-text CSV sections). Plain links so the browser
// saves the file; works for the owner and the coach.
export function ExportButtons() {
  const item = (scope: string, label: string, primary = false) => (
    <a
      key={scope}
      href={`/api/export/health?scope=${scope}`}
      download
      className="rounded-lg px-3 py-1.5 text-xs font-semibold"
      style={
        primary
          ? { background: HU.accent, color: "#fff" }
          : { border: `1px solid ${HU.hairline}`, color: HU.ink }
      }
    >
      {label}
    </a>
  );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[11px] uppercase tracking-wider" style={{ color: HU.faint }}>
        Export
      </span>
      {item("all", "Everything", true)}
      {item("vitals", "Vitals + Oura")}
      {item("labs", "Labs + DEXA")}
      {item("nutrition", "Food + protocol")}
      {item("training", "Training")}
    </div>
  );
}
