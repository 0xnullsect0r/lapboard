import { NextResponse } from "next/server";
import { getSettings, one } from "@/lib/db";
import { simSetting } from "@/lib/sim-settings";
import { requireDevice } from "@/lib/tokens";

export const runtime = "nodejs";

/**
 * GET /api/device/sim?sim=ac&track=<key>&layout=<layout>&car=<key>: what the Lapboard Sim companion
 * needs to decide which laps' video to upload (docs/spec/sim.md, "What gets uploaded"): the device's
 * user's best valid lap on this sim track and car, and the site's clip limit. Unknown track/car: pb null.
 */
export function GET(req: Request) {
  const d = requireDevice(req);
  if (d instanceof NextResponse) return d;
  const sp = new URL(req.url).searchParams;
  const sim = (sp.get("sim") ?? "ac").slice(0, 20);
  const track = (sp.get("track") ?? "").slice(0, 120);
  const layout = (sp.get("layout") ?? "").slice(0, 120);
  const car = (sp.get("car") ?? "").slice(0, 120);
  const row = one<{ pb: number | null; track_id: number | null }>(
    `SELECT MIN(l.time_s) AS pb, st.id AS track_id FROM sim_tracks st
     LEFT JOIN sessions s ON s.sim_track_id = st.id AND s.user_id = ? AND s.kind = 'sim'
       AND s.sim_car_id = (SELECT id FROM sim_cars WHERE sim = ? AND key = ?)
     LEFT JOIN laps l ON l.session_id = s.id AND l.num >= 1 AND l.valid = 1 AND l.time_s IS NOT NULL
     WHERE st.sim = ? AND st.key = ? AND st.layout = ? GROUP BY st.id`,
    d.user_id,
    sim,
    car,
    sim,
    track,
    layout,
  );
  return NextResponse.json({
    pb: row?.pb ?? null,
    simTrackId: row?.track_id ?? null,
    maxClips: simSetting("maxClips"),
    video: simSetting("videoEnabled"),
    upload: getSettings(d.user_id).simUpload,
    // The companion records at most this (the server renders what it gets).
    maxHeight: simSetting("maxRenderHeight"),
    maxFps: simSetting("maxRenderFps"),
  });
}
