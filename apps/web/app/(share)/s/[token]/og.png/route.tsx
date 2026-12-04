import { ImageResponse } from "next/og";
import { NextResponse } from "next/server";
import { getSettings } from "@/lib/db";
import { getSessionRow, sessionLaps, sessionTrace } from "@/lib/data";
import { fmtDate } from "@/lib/format";
import { projector, sliceIdx } from "@/lib/geo";
import { fmtLap } from "@/lib/sectors";
import { notFound, shareFromRoute } from "@/lib/share-http";
import { splitLap, targetSession, traceFilter } from "@/lib/shares";

export const runtime = "nodejs";

const W = 1200;
const H = 630;

/** The lap's (or the session's best lap's) line as an SVG path in a box, or null. */
function linePath(lat: number[], lon: number[], w: number, h: number): string | null {
  if (lat.length < 3) return null;
  const p = projector(lat, lon, w, h, 12);
  const step = Math.max(1, Math.floor(lat.length / 600));
  let d = "";
  for (let i = 0; i < lat.length; i += step) {
    const [x, y] = p(lat[i], lon[i]);
    d += `${d ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return d;
}

/** Link preview image for lap and session links (1200×630 PNG). Other kinds: 404. */
export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const sh = shareFromRoute(req, (await ctx.params).token);
  if (sh instanceof NextResponse) return sh;
  const sid = targetSession(sh);
  const row = sid ? getSessionRow(sh.user_id, sid) : undefined;
  if (!sid || !row) return notFound();
  const s = getSettings(sh.user_id);
  const laps = sessionLaps(sh.user_id, sid);
  const lapNo = sh.kind === "lap" ? splitLap(sh.target)!.lap : laps.find((l) => l.time_s != null && l.time_s === row.best_lap_s)?.num;
  const lap = laps.find((l) => l.num === lapNo);
  const isBest = sh.kind !== "lap" || (lap?.time_s != null && lap.time_s === row.best_lap_s);
  const big = sh.kind === "lap" ? fmtLap(lap?.time_s) : fmtLap(row.best_lap_s);
  const sub = sh.kind === "lap" ? `Lap ${lapNo}` : row.best_lap_s != null ? `Best of ${laps.filter((l) => l.num >= 1 && l.time_s != null).length} laps` : row.title;

  let path: string | null = null;
  const raw = sessionTrace(sh.user_id, sid);
  const f = traceFilter(sh);
  const tr = raw ? (f ? f(raw) : raw) : null;
  if (tr && tr.t.length > 2) {
    const [a, b] = lap && lap.end_t != null ? sliceIdx(tr, lap.start_t, lap.end_t) : [0, tr.t.length - 1];
    path = linePath(tr.lat.slice(a, b + 1), tr.lon.slice(a, b + 1), 460, 460);
  }
  const meta = [row.track ?? "Unassigned", fmtDate(row.started_at ?? row.created_at, s.timezone), sh.options.showCar ? row.car : null].filter(Boolean).join("  ·  ");

  return new ImageResponse(
    (
      <div style={{ width: W, height: H, display: "flex", background: "#0c0e11", color: "#e8ebef", padding: 64, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <svg width="44" height="44" viewBox="0 0 32 32">
              <rect width="32" height="32" rx="7" fill="#080b0f" />
              <path d="M9 6h6l-4.5 20H4.5z" fill="#21d4ed" />
              <path d="M18 6h6l-4.5 20h-6z" fill="#e6eef5" />
              <path d="M27 17h2.5l-2 9H25z" fill="#b56cff" />
            </svg>
            <span style={{ fontSize: 28, letterSpacing: 6, fontWeight: 700 }}>LAPBOARD</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: 34, color: "#9aa3ae" }}>{sub}</span>
            <span style={{ fontSize: 148, fontWeight: 700, lineHeight: 1, color: isBest ? "#b57bff" : "#e8ebef", letterSpacing: -2 }}>{big}</span>
            <span style={{ fontSize: 30, color: "#9aa3ae", marginTop: 18 }}>{meta}</span>
          </div>
        </div>
        {path && (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 480 }}>
            <svg width="460" height="460" viewBox="0 0 460 460">
              <path d={path} fill="none" stroke="#2cc9de" strokeWidth="6" strokeLinejoin="round" strokeLinecap="round" />
            </svg>
          </div>
        )}
      </div>
    ),
    { width: W, height: H, headers: { "x-robots-tag": "noindex", "cache-control": "public, max-age=300" } },
  );
}
