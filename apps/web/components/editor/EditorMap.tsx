"use client";

import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";
import type { RefLine } from "@/lib/trackdef";
import { cssToken, token } from "@/lib/brand-colors";

export interface MapPoint {
  key: string;
  kind: "finish" | "start" | "end" | "split";
  label: string; // marker text ("1", "A", "B")
  name: string; // accessible name ("Split 1")
  lat: number;
  lon: number;
  radius: number;
  heading: number | null;
}

export interface MapProps {
  points: MapPoint[];
  selected: string | null;
  placing: boolean;
  lines: RefLine[];
  showLines: boolean;
  /** the track's planned route, drawn under everything so splits can be placed on it */
  route?: [number, number][] | null;
  focus: { lat: number; lon: number; zoom?: number; seq: number } | null;
  pin: { lat: number; lon: number } | null;
  onClick: (lat: number, lon: number) => void;
  onDrag: (key: string, lat: number, lon: number) => void;
  onSelect: (key: string) => void;
}

const SAT = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const OSM = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";

const SIZE: Record<MapPoint["kind"], number> = { finish: 22, start: 24, end: 24, split: 26 };

function icon(p: MapPoint, selected: boolean) {
  const s = SIZE[p.kind];
  return L.divIcon({
    className: `lb-pt lb-pt-${p.kind}${selected ? " is-selected" : ""}`,
    html: `<span>${p.kind === "finish" ? "" : p.label}</span>`,
    iconSize: [s, s],
    iconAnchor: [s / 2, s / 2],
  });
}

function arrow(heading: number) {
  // A short arrow pointing the way the car must be travelling.
  return L.divIcon({
    className: "lb-arrow",
    html: `<svg viewBox="-40 -40 80 80" style="transform: rotate(${heading}deg)" aria-hidden="true"><path d="M0 -14 L0 -34" style="stroke:var(--ink)" stroke-width="6" stroke-linecap="square"/><path d="M0 -14 L0 -34" style="stroke:var(--accent-bright)" stroke-width="3" stroke-linecap="square"/><path d="M-7 -28 L0 -38 L7 -28 Z" style="fill:var(--accent-bright);stroke:var(--ink)" stroke-width="1.5" stroke-linejoin="miter"/></svg>`,
    iconSize: [80, 80],
    iconAnchor: [40, 40],
  });
}

/** The editor's Leaflet map. Imperative inside, driven entirely by props. */
export default function EditorMap(props: MapProps) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const routeLayer = useRef<L.LayerGroup | null>(null);
  const linesLayer = useRef<L.LayerGroup | null>(null);
  const pointsLayer = useRef<L.LayerGroup | null>(null);
  const pinLayer = useRef<L.LayerGroup | null>(null);
  const fitted = useRef(false);
  const cb = useRef(props);
  cb.current = props;

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { keyboard: true, zoomControl: true, attributionControl: true, worldCopyJump: true, zoomSnap: 0.5 });
    m.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    const sat = L.tileLayer(SAT, {
      maxZoom: 21,
      maxNativeZoom: 19,
      attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community",
    });
    const osm = L.tileLayer(OSM, {
      maxZoom: 21,
      maxNativeZoom: 19,
      subdomains: "abc",
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    });
    sat.addTo(m);
    L.control.layers({ Satellite: sat, Street: osm }, undefined, { position: "topright", collapsed: false }).addTo(m);
    L.control.scale({ metric: true, imperial: true, position: "bottomleft" }).addTo(m);
    routeLayer.current = L.layerGroup().addTo(m);
    linesLayer.current = L.layerGroup().addTo(m);
    pointsLayer.current = L.layerGroup().addTo(m);
    pinLayer.current = L.layerGroup().addTo(m);
    m.setView([39.5, -98.35], 4);
    m.on("click", (e: L.LeafletMouseEvent) => cb.current.onClick(e.latlng.lat, e.latlng.lng));
    map.current = m;
    // The container can change size with the layout (stacked on phones).
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);

  // Fit once: to the points if there are any, else to the driving.
  useEffect(() => {
    const m = map.current;
    if (!m || fitted.current) return;
    const ll: L.LatLngExpression[] = props.points.map((p) => [p.lat, p.lon]);
    if (!ll.length) for (const l of props.lines) for (let i = 0; i < l.points.length; i += 20) ll.push(l.points[i]);
    if (!ll.length && props.route) for (let i = 0; i < props.route.length; i += 20) ll.push(props.route[i]);
    if (!ll.length) return;
    m.fitBounds(L.latLngBounds(ll), { padding: [40, 40], maxZoom: 17 });
    fitted.current = true;
  }, [props.points, props.lines, props.route]);

  useEffect(() => {
    const g = routeLayer.current;
    if (!g) return;
    g.clearLayers();
    if (!props.route || props.route.length < 2) return;
    L.polyline(props.route, { color: token("ink"), weight: 7, opacity: 0.45, interactive: false, lineJoin: "round" }).addTo(g);
    L.polyline(props.route, { color: cssToken("accent-bright"), weight: 3.5, opacity: 0.9, interactive: false, lineJoin: "round" }).addTo(g);
  }, [props.route]);

  useEffect(() => {
    const g = linesLayer.current;
    if (!g) return;
    g.clearLayers();
    if (!props.showLines) return;
    // newest last so it draws on top; newest brightest
    [...props.lines].reverse().forEach((l, i, arr) => {
      const newest = i === arr.length - 1;
      L.polyline(l.points, { className: "leaflet-ref", weight: newest ? 2.5 : 1.75, opacity: newest ? 0.75 : 0.25 + (0.25 * i) / Math.max(1, arr.length - 1), interactive: false }).addTo(g);
    });
  }, [props.lines, props.showLines]);

  useEffect(() => {
    const g = pointsLayer.current;
    if (!g) return;
    g.clearLayers();
    for (const p of props.points) {
      const sel = p.key === props.selected;
      const circle = L.circle([p.lat, p.lon], {
        radius: p.radius,
        className: `leaflet-radius${sel ? " is-selected" : ""}`,
        weight: 1.5,
        opacity: 0.9,
        fillOpacity: sel ? 0.18 : 0.1,
        interactive: false,
      }).addTo(g);
      const arr = p.heading != null ? L.marker([p.lat, p.lon], { icon: arrow(p.heading), interactive: false, keyboard: false, zIndexOffset: -100 }).addTo(g) : null;
      const mk = L.marker([p.lat, p.lon], {
        icon: icon(p, sel),
        draggable: true,
        keyboard: true,
        title: p.name,
        alt: p.name,
        riseOnHover: true,
        zIndexOffset: sel ? 1000 : 0,
        autoPan: true,
      }).addTo(g);
      mk.getElement()?.setAttribute("aria-label", `${p.name}${sel ? " (selected)" : ""}`);
      mk.getElement()?.setAttribute("role", "button");
      mk.on("click", (e) => {
        L.DomEvent.stopPropagation(e);
        cb.current.onSelect(p.key);
      });
      mk.on("keypress", (e: L.LeafletKeyboardEvent) => {
        if (e.originalEvent.key === " ") cb.current.onSelect(p.key);
      });
      mk.on("drag", () => {
        const ll = mk.getLatLng();
        circle.setLatLng(ll);
        arr?.setLatLng(ll);
      });
      mk.on("dragend", () => {
        const ll = mk.getLatLng();
        cb.current.onDrag(p.key, ll.lat, ll.lng);
      });
    }
  }, [props.points, props.selected]);

  useEffect(() => {
    const g = pinLayer.current;
    if (!g) return;
    g.clearLayers();
    if (props.pin)
      L.marker([props.pin.lat, props.pin.lon], {
        icon: L.divIcon({ className: "lb-pin", html: "<span></span>", iconSize: [18, 18], iconAnchor: [9, 9] }),
        interactive: false,
        keyboard: false,
      }).addTo(g);
  }, [props.pin]);

  useEffect(() => {
    const m = map.current;
    if (!m || !props.focus) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    m.setView([props.focus.lat, props.focus.lon], props.focus.zoom ?? Math.max(m.getZoom(), 17), { animate: !reduce });
    fitted.current = true;
  }, [props.focus]);

  useEffect(() => {
    el.current?.classList.toggle("lb-placing", props.placing);
  }, [props.placing]);

  return <div ref={el} className="lb-map h-full w-full" role="region" aria-label="Track map: click to place timing points, arrow keys pan, plus and minus zoom" />;
}
