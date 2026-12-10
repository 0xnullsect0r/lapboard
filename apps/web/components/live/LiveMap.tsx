"use client";

import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";
import type { LivePoint, LiveTrack } from "@/lib/live-shared";
import type { SectorColor } from "@/lib/sectors";
import { cssToken, token } from "@/lib/brand-colors";

/** A stretch of the current lap: a finished sector (coloured) or the one being driven (grey). */
export interface LiveSpan {
  t0: number;
  t1: number;
  color: SectorColor;
  label: string;
}

export interface LiveMapProps {
  points: LivePoint[];
  /** Bumped whenever `points` changed (it is mutated in place). */
  rev: number;
  track: LiveTrack | null;
  spans: LiveSpan[];
  follow: boolean;
  onUserMove: () => void;
}

const SAT = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const OSM = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";

// Sector colours are data: the shared data tokens, on imagery.
const SPAN_COLOR: Record<SectorColor, string> = { purple: token("data-best"), green: token("data-usual"), yellow: token("data-slow"), grey: token("bone") };

const ll = (p: LivePoint): L.LatLngTuple => [p[1], p[2]];

/** First index with t >= x (points are in time order). */
function lowerBound(pts: LivePoint[], x: number): number {
  let lo = 0;
  let hi = pts.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (pts[m][0] < x) lo = m + 1;
    else hi = m;
  }
  return lo;
}

function bearing(a: LivePoint, b: LivePoint): number {
  const r = Math.PI / 180;
  const y = Math.sin((b[2] - a[2]) * r) * Math.cos(b[1] * r);
  const x = Math.cos(a[1] * r) * Math.sin(b[1] * r) - Math.sin(a[1] * r) * Math.cos(b[1] * r) * Math.cos((b[2] - a[2]) * r);
  return ((Math.atan2(y, x) / r) + 360) % 360;
}

function carIcon(heading: number) {
  return L.divIcon({
    className: "lb-car",
    html: `<svg viewBox="-16 -16 32 32" style="transform: rotate(${heading.toFixed(0)}deg)" aria-hidden="true"><path d="M0 -12 L9 10 L0 5 L-9 10 Z" style="fill:var(--accent-bright);stroke:var(--ink)" stroke-width="2.5" stroke-linejoin="miter"/></svg>`,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });
}

function gateIcon(kind: "finish" | "start" | "split", label: string) {
  const s = kind === "split" ? 24 : 22;
  return L.divIcon({ className: `lb-pt lb-pt-${kind}`, html: `<span>${kind === "finish" ? "" : label}</span>`, iconSize: [s, s], iconAnchor: [s / 2, s / 2] });
}

/** The live map: driven line, the current lap's sectors, gates, and the car. Leaflet inside, props outside. */
export default function LiveMap(props: LiveMapProps) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const line = useRef<L.Polyline | null>(null);
  const drawn = useRef(0);
  const firstT = useRef<number | null>(null);
  const spansLayer = useRef<L.LayerGroup | null>(null);
  const gatesLayer = useRef<L.LayerGroup | null>(null);
  const car = useRef<L.Marker | null>(null);
  const fitted = useRef(false);
  const cb = useRef(props);
  cb.current = props;

  /** The whole drive and the track's gates in view. False when the map has no size yet. */
  const fitAll = (m: L.Map): boolean => {
    m.invalidateSize({ animate: false });
    const size = m.getSize();
    const { points: pts, track: t } = cb.current;
    if (size.x < 50 || size.y < 50 || !pts.length) return false;
    const b = L.latLngBounds(pts.map(ll));
    if (t) for (const p of [t.finish, ...t.splits, ...(t.start ? [t.start] : [])]) b.extend([p.lat, p.lon]);
    m.fitBounds(b, { padding: [32, 32], maxZoom: 17, animate: false });
    return true;
  };

  useEffect(() => {
    if (!el.current || map.current) return;
    // a fresh map (also after a dev remount): nothing drawn or fitted on it yet
    fitted.current = false;
    drawn.current = 0;
    firstT.current = null;
    car.current = null;
    const m = L.map(el.current, { keyboard: true, zoomControl: true, attributionControl: true, zoomSnap: 0.5 });
    m.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    const sat = L.tileLayer(SAT, { maxZoom: 21, maxNativeZoom: 19, attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community" });
    const osm = L.tileLayer(OSM, { maxZoom: 21, maxNativeZoom: 19, subdomains: "abc", attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' });
    sat.addTo(m);
    L.control.layers({ Satellite: sat, Street: osm }, undefined, { position: "topright", collapsed: false }).addTo(m);
    L.control.scale({ metric: true, imperial: true, position: "bottomleft" }).addTo(m);
    gatesLayer.current = L.layerGroup().addTo(m);
    line.current = L.polyline([], { color: cssToken("accent-bright"), weight: 3, opacity: 0.55, interactive: false }).addTo(m);
    spansLayer.current = L.layerGroup().addTo(m);
    m.setView([39.5, -98.35], 4);
    // Dragging or zooming by hand stops following the car.
    m.on("dragstart", () => cb.current.onUserMove());
    m.getContainer().addEventListener("wheel", () => cb.current.onUserMove(), { passive: true });
    map.current = m;
    // The container settles its size after the first paint (and changes with the layout):
    // keep the overview while the viewer hasn't taken over the map.
    const ro = new ResizeObserver(() => {
      m.invalidateSize({ animate: false });
      if (cb.current.follow && cb.current.points.length) fitted.current = fitAll(m);
    });
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);

  // gates
  useEffect(() => {
    const g = gatesLayer.current;
    if (!g) return;
    g.clearLayers();
    const t = props.track;
    if (!t) return;
    const add = (p: { lat: number; lon: number; radius: number }, kind: "finish" | "start" | "split", label: string, name: string) => {
      L.circle([p.lat, p.lon], { radius: p.radius, color: cssToken("accent-bright"), weight: 1.5, opacity: 0.8, fillOpacity: 0.08, interactive: false }).addTo(g);
      L.marker([p.lat, p.lon], { icon: gateIcon(kind, label), interactive: false, keyboard: false, title: name, alt: name }).addTo(g);
    };
    if (t.start) add(t.start, "start", "A", "Start");
    t.splits.forEach((s, i) => add(s, "split", String(i + 1), `Split ${i + 1}`));
    add(t.finish, "finish", "", t.mode === "segment" ? "Finish" : "Start/finish");
  }, [props.track]);

  // driven line + car + follow
  useEffect(() => {
    const m = map.current;
    const pl = line.current;
    if (!m || !pl) return;
    const pts = props.points;
    if (pts.length < drawn.current || (pts.length && pts[0][0] !== firstT.current)) {
      pl.setLatLngs(pts.map(ll));
    } else {
      for (let i = drawn.current; i < pts.length; i++) pl.addLatLng(ll(pts[i]));
    }
    drawn.current = pts.length;
    firstT.current = pts[0]?.[0] ?? null;

    const last = pts.at(-1);
    if (!last) return;
    let heading = last[4];
    if (heading == null && pts.length > 1) {
      for (let i = pts.length - 2; i >= Math.max(0, pts.length - 10); i--) {
        if (Math.abs(pts[i][1] - last[1]) + Math.abs(pts[i][2] - last[2]) > 2e-5) {
          heading = bearing(pts[i], last);
          break;
        }
      }
    }
    const icon = carIcon(((heading ?? 0) + 360) % 360);
    if (!car.current) car.current = L.marker(ll(last), { icon, interactive: false, keyboard: false, zIndexOffset: 2000, title: "Car", alt: "Car" }).addTo(m);
    else {
      car.current.setLatLng(ll(last));
      car.current.setIcon(icon);
    }

    if (!fitted.current) {
      fitted.current = fitAll(m);
    } else if (props.follow) {
      // Keep the overview while the car is on screen; pan only when it drives off the edge.
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      m.panInside(ll(last), { padding: [60, 60], animate: !reduce, duration: 0.5 });
    }
  }, [props.rev, props.points, props.track, props.follow]);

  // the current lap's sectors
  useEffect(() => {
    const g = spansLayer.current;
    if (!g) return;
    g.clearLayers();
    const pts = props.points;
    for (const s of props.spans) {
      const a = Math.max(0, lowerBound(pts, s.t0) - 1);
      const b = Math.min(pts.length, lowerBound(pts, s.t1 + 1));
      const seg = pts.slice(a, b).map(ll);
      if (seg.length < 2) continue;
      L.polyline(seg, { color: token("ink"), weight: 8, opacity: 0.45, interactive: false }).addTo(g);
      L.polyline(seg, {
        color: SPAN_COLOR[s.color],
        weight: 5,
        opacity: s.color === "grey" ? 0.85 : 1,
        dashArray: s.color === "grey" ? "2 7" : undefined,
        lineCap: "round",
        interactive: false,
      })
        .bindTooltip(s.label, { sticky: true })
        .addTo(g);
    }
  }, [props.spans, props.rev, props.points]);

  // Recenter on the car when following is switched back on.
  useEffect(() => {
    const m = map.current;
    const last = props.points.at(-1);
    if (m && props.follow && last && fitted.current) m.panTo(ll(last), { animate: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.follow]);

  return <div ref={el} className="lb-map h-full w-full" role="region" aria-label="Live map: the driven line, the current lap's sectors and the car. Arrow keys pan, plus and minus zoom." />;
}
