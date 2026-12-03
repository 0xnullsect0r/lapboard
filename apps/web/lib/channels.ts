/** Suggested display for an unconfigured column, mirroring overlay.py's guess_widget. */
export function guessWidget(name: string): Record<string, unknown> {
  const n = name.toLowerCase();
  const short = (s: string) => s.split("(")[0].trim().toUpperCase().slice(0, 14);
  const unit = /\(([^)]*)\)/.exec(name)?.[1];
  if (n.includes("rpm") || n.includes("engine speed")) return { widget: "rpm", label: "RPM", min: 0, max: 8000, redline: 6500 };
  if (n.includes("gear")) return { widget: "gear", label: "GEAR" };
  if (n.includes("throttle") || n.includes("pedal") || n.includes("accelerator")) return { widget: "bar", label: "THROTTLE", unit: "%", min: 0, max: 100 };
  if (n.includes("brake") && (n.includes("pressure") || n.includes("%"))) return { widget: "bar", label: "BRAKE", min: 0, max: 100 };
  if (n.includes("temp") || n.includes("coolant") || n.includes("intake")) return { widget: "number", label: short(name), unit, decimals: 0 };
  if (n.includes("boost") || n.includes("manifold") || n.includes("map")) return { widget: "graph", label: "BOOST", unit, decimals: 1, window: 20 };
  if (n.includes("afr") || n.includes("lambda") || n.includes("air/fuel")) return { widget: "number", label: "AFR", decimals: 1 };
  if (n.includes("satellite") || n.includes("hdop") || n.includes("fix")) return { widget: "hide" };
  return { widget: "number", label: short(name), unit, decimals: 1 };
}
