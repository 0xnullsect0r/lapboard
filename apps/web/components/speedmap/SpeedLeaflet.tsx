"use client";

import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { type RefObject, useEffect, useRef } from "react";
import type { LapLine } from "@/lib/corners";
import { token } from "@/lib/brand-colors";

const SAT = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const OSM = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";

export interface MapMark {
  kind: "brake" | "min" | "exit" | "entry";
  lat: number;
  lon: number;
  label: string;
  /** the comparison lap's: hollow, no label */
  other?: boolean;
}

export interface SpeedLeafletProps {
  line: LapLine;
  /** colour of each segment (sample i to i + 1) */
  colors: string[];
  cmp: LapLine | null;
  corners: { n: number; lat: number; lon: number; out: [number, number] }[];
  selected: number | null;
  /** distances on `line` to zoom to; null shows the whole lap */
  focus: { from: number; to: number } | null;
  marks: MapMark[];
  onCorner: (n: number) => void;
  /** a click on (or near) the line: sample i of `line` (the replay snaps there) */
  onPick: (i: number) => void;
  /** filled in with the replay marker's controls once the map exists */
  marker: RefObject<ReplayMarker | null>;
}

/** The replay's position marker, moved straight on the map (no React render per frame). */
export interface ReplayMarker {
  set: (lat: number, lon: number, heading: number, follow: boolean) => void;
  hide: () => void;
}

const ll = (l: LapLine, i: number): L.LatLngTuple => [l.lat[i], l.lon[i]];

function cornerIcon(n: number, out: [number, number], selected: boolean) {
  const w = n >= 10 ? 30 : 24;
  const h = 22;
  const off = 18;
  // sit outside the bend: shift the icon by the outward vector (east = +x, north = −y on screen)
  return L.divIcon({
    className: `lb-cn${selected ? " is-selected" : ""}`,
    html: `<span>${n}</span>`,
    iconSize: [w, h],
    iconAnchor: [w / 2 - out[0] * off, h / 2 + out[1] * off],
  });
}

function markIcon(m: MapMark) {
  if (m.other) return L.divIcon({ className: `lb-mk lb-mk-${m.kind} is-other`, html: "<i></i>", iconSize: [12, 12], iconAnchor: [6, 6] });
  return L.divIcon({ className: `lb-mk lb-mk-${m.kind}`, html: `<i></i><b>${m.label}</b>`, iconSize: [14, 14], iconAnchor: [7, 7] });
}

/** The lap's line coloured per segment, corner numbers, and the zoomed corner's markers. */
export default function SpeedLeaflet(props: SpeedLeafletProps) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const lineLayer = useRef<L.LayerGroup | null>(null);
  const cmpLayer = useRef<L.LayerGroup | null>(null);
  const cornerLayer = useRef<L.LayerGroup | null>(null);
  const markLayer = useRef<L.LayerGroup | null>(null);
  const cb = useRef(props);
  cb.current = props;

  const fit = (animate: boolean) => {
    const m = map.current;
    if (!m) return;
    m.invalidateSize({ animate: false });
    const size = m.getSize();
    if (size.x < 50 || size.y < 50) return;
    const { line, focus } = cb.current;
    const pts: L.LatLngTuple[] = [];
    for (let i = 0; i < line.d.length; i++) if (!focus || (line.d[i] >= focus.from - 15 && line.d[i] <= focus.to + 15)) pts.push(ll(line, i));
    if (pts.length < 2) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // zoomed in, leave room right of the points for their labels ("Brake 75")
    const pad = focus ? { paddingTopLeft: L.point(40, 44), paddingBottomRight: L.point(96, 40) } : { padding: L.point(20, 20) };
    m.fitBounds(L.latLngBounds(pts), { ...pad, maxZoom: focus ? 18 : 17, animate: animate && !reduce });
  };

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { keyboard: true, zoomControl: true, attributionControl: true, zoomSnap: 1, zoomDelta: 1 });
    m.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    const sat = L.tileLayer(SAT, { maxZoom: 21, maxNativeZoom: 19, attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community" });
    const osm = L.tileLayer(OSM, { maxZoom: 21, maxNativeZoom: 19, subdomains: "abc", attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' });
    sat.addTo(m);
    L.control.layers({ Satellite: sat, Street: osm }, undefined, { position: "topright", collapsed: false }).addTo(m);
    L.control.scale({ metric: true, imperial: true, position: "bottomleft" }).addTo(m);
    lineLayer.current = L.layerGroup().addTo(m);
    cmpLayer.current = L.layerGroup().addTo(m);
    markLayer.current = L.layerGroup().addTo(m);
    cornerLayer.current = L.layerGroup().addTo(m);
    m.setView([45, -100], 4);
    map.current = m;

    // The replay marker: a dot with a heading chevron, moved by setLatLng and a CSS rotation.
    const icon = L.divIcon({
      className: "lb-pos",
      html: '<span class="lb-pos-rot"><svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true"><path d="M14 1.5 L19.5 10 L8.5 10 Z" style="fill:var(--bone);stroke:var(--ink)" stroke-width="1.5" stroke-linejoin="miter"/><circle cx="14" cy="14" r="6.5" style="fill:var(--accent-bright);stroke:var(--bone)" stroke-width="2.5"/></svg></span>',
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });
    const pos = L.marker([0, 0], { icon, interactive: false, keyboard: false, zIndexOffset: 2000 });
    cb.current.marker.current = {
      set: (lat, lon, heading, follow) => {
        pos.setLatLng([lat, lon]);
        if (!m.hasLayer(pos)) pos.addTo(m);
        const rot = pos.getElement()?.firstElementChild as HTMLElement | null;
        if (rot) rot.style.transform = `rotate(${heading.toFixed(1)}deg)`;
        if (follow) m.panTo([lat, lon], { animate: false });
      },
      hide: () => {
        pos.remove();
      },
    };
    // A click on the line snaps the replay to the nearest sample within reach.
    m.on("click", (e: L.LeafletMouseEvent) => {
      const { line } = cb.current;
      let best = -1;
      let bd = 26 * 26;
      for (let i = 0; i < line.lat.length; i++) {
        const p = m.latLngToContainerPoint(ll(line, i));
        const d = (p.x - e.containerPoint.x) ** 2 + (p.y - e.containerPoint.y) ** 2;
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
      if (best >= 0) cb.current.onPick(best);
    });

    const ro = new ResizeObserver(() => fit(false));
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      m.remove();
      map.current = null;
      cb.current.marker.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // the coloured line: consecutive segments of one colour share a polyline
  useEffect(() => {
    const g = lineLayer.current;
    if (!g) return;
    g.clearLayers();
    const { line, colors } = props;
    const all = line.lat.map((_, i) => ll(line, i));
    L.polyline(all, { color: token("ink"), weight: 9, opacity: 0.55, interactive: false, lineJoin: "round" }).addTo(g);
    let start = 0;
    for (let i = 1; i <= colors.length; i++) {
      if (i === colors.length || colors[i] !== colors[start]) {
        L.polyline(all.slice(start, i + 1), { color: colors[start], weight: 5, opacity: 1, interactive: false, lineCap: "butt", lineJoin: "round" }).addTo(g);
        start = i;
      }
    }
  }, [props.line, props.colors]);

  // the comparison lap, only in the corner view: a thin dashed line on top
  useEffect(() => {
    const g = cmpLayer.current;
    if (!g) return;
    g.clearLayers();
    const { cmp, focus } = props;
    if (!cmp || !focus) return;
    const pts = cmp.lat.map((_, i) => ll(cmp, i));
    L.polyline(pts, { color: token("ink"), weight: 4, opacity: 0.5, interactive: false}).addTo(g);
    L.polyline(pts, { color: token("bone"), weight: 2, opacity: 0.9, dashArray: "5 6", interactive: false}).addTo(g);
  }, [props.cmp, props.focus]);

  // corner numbers
  useEffect(() => {
    const g = cornerLayer.current;
    if (!g) return;
    g.clearLayers();
    const all: L.Marker[] = [];
    for (const c of props.corners) {
      const mk = L.marker([c.lat, c.lon], {
        icon: cornerIcon(c.n, c.out, c.n === props.selected),
        keyboard: true,
        title: `Corner ${c.n}`,
        alt: `Corner ${c.n}`,
        zIndexOffset: c.n === props.selected ? 1000 : 0,
        riseOnHover: true,
      });
      mk.on("click", (e) => {
        L.DomEvent.stopPropagation(e);
        cb.current.onCorner(c.n);
      });
      all.push(mk);
    }
    // Zoomed out, tags of nearby corners pile up: show a tag only where it has room (in corner
    // order, so the lower number wins); zooming in brings the rest back. The table lists them all.
    const m = map.current;
    const declutter = () => {
      if (!m) return;
      const shown: L.Point[] = [];
      for (const mk of all) {
        const icon = mk.options.icon as L.DivIcon;
        const a = L.point(icon.options.iconAnchor as L.PointTuple);
        const s = L.point(icon.options.iconSize as L.PointTuple);
        const p = m.latLngToContainerPoint(mk.getLatLng()).subtract(a).add(s.divideBy(2));
        const free = shown.every((q) => Math.abs(q.x - p.x) > 30 || Math.abs(q.y - p.y) > 24);
        if (free) {
          shown.push(p);
          if (!g.hasLayer(mk)) g.addLayer(mk);
        } else if (g.hasLayer(mk)) g.removeLayer(mk);
      }
    };
    declutter();
    m?.on("zoomend", declutter);
    return () => {
      m?.off("zoomend", declutter);
    };
  }, [props.corners, props.selected]);

  // braking point, slowest point and exit markers of the zoomed corner
  useEffect(() => {
    const g = markLayer.current;
    if (!g) return;
    g.clearLayers();
    for (const m of [...props.marks].sort((a, b) => Number(!!b.other) - Number(!!a.other))) {
      L.marker([m.lat, m.lon], { icon: markIcon(m), interactive: false, keyboard: false, zIndexOffset: m.other ? -100 : 500 }).addTo(g);
    }
  }, [props.marks]);

  // zoom: whole lap, or the selected corner
  useEffect(() => {
    fit(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.focus?.from, props.focus?.to, props.line]);

  return <div ref={el} className="lb-map h-full w-full" role="region" aria-label="Speed map: the lap's line coloured by the selected measure" />;
}
