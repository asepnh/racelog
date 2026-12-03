"use client";

import { useEffect, useMemo, useRef } from "react";
import type { Sample } from "@/lib/models";
import "leaflet/dist/leaflet.css";

// Esri World Imagery -- free satellite raster tiles, no API key. Good
// enough to see an actual track/parking-lot layout under the GPS trace,
// which a plain street map (or nothing at all) can't show.
const TILE_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const TILE_ATTRIBUTION =
  "Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community";
const MAP_SIZE_PX = 420;

type GeoSample = Sample & { lat: number; lon: number };

export default function TrackMap({ samples }: { samples: Sample[] }) {
  const geoPoints = useMemo(
    () => samples.filter((s): s is GeoSample => s.lat != null && s.lon != null),
    [samples]
  );

  if (geoPoints.length < 2) {
    // No real coordinates to put on a map (e.g. an older session imported
    // before lat/lon were kept, or a demo/no-GPS session) -- fall back to
    // the plain locally-projected-meters plot.
    return <LocalMetersTrackMap samples={samples} />;
  }
  return <SatelliteTrackMap points={geoPoints} />;
}

function SatelliteTrackMap({ points }: { points: GeoSample[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mapRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const trackLayerRef = useRef<any>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let disposed = false;

    import("leaflet").then((mod) => {
      if (disposed) return;
      const L = mod.default;

      if (!mapRef.current) {
        mapRef.current = L.map(container, { attributionControl: true });
        L.tileLayer(TILE_URL, {
          attribution: TILE_ATTRIBUTION,
          // Esri's actual imagery resolution varies by location and often
          // doesn't go past ~19 -- requesting a tile finer than that gets
          // back an explicit "Map data not available" placeholder. Letting
          // Leaflet zoom the UI in further than that (maxZoom) while
          // capping real tile requests at maxNativeZoom makes it upscale
          // the last real tile instead of showing that placeholder, which
          // matters here since a small RC track makes fitBounds zoom in
          // very close.
          maxZoom: 22,
          maxNativeZoom: 19,
        }).addTo(mapRef.current);
      }
      const map = mapRef.current;

      trackLayerRef.current?.remove();
      const group = L.layerGroup().addTo(map);
      trackLayerRef.current = group;

      const latlngs = points.map((p) => [p.lat, p.lon] as [number, number]);
      const maxSpeed = Math.max(1, ...points.map((p) => p.speed_kph ?? 0));
      for (let i = 1; i < points.length; i++) {
        const frac = (points[i].speed_kph ?? 0) / maxSpeed;
        L.polyline([latlngs[i - 1], latlngs[i]], {
          color: `hsl(${frac * 120}, 80%, 55%)`,
          weight: 3,
        }).addTo(group);
      }

      map.fitBounds(latlngs, { padding: [16, 16] });
    });

    return () => {
      disposed = true;
    };
  }, [points]);

  useEffect(() => {
    return () => {
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  return (
    <div
      ref={containerRef}
      style={{ width: MAP_SIZE_PX, height: MAP_SIZE_PX, borderRadius: 8 }}
    />
  );
}

/** Original rendering: a plain canvas plot of the locally-projected
 * pos_x/pos_y meters, with no map underneath. Used when a session has
 * no real lat/lon to put on a satellite layer. */
function LocalMetersTrackMap({ samples }: { samples: Sample[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const pts = samples.filter(
      (s): s is Sample & { pos_x: number; pos_y: number } => s.pos_x != null && s.pos_y != null
    );
    if (pts.length === 0) return;

    const xs = pts.map((p) => p.pos_x);
    const ys = pts.map((p) => p.pos_y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const pad = 20;
    const scale = Math.min(
      (canvas.width - 2 * pad) / Math.max(1, maxX - minX || 1),
      (canvas.height - 2 * pad) / Math.max(1, maxY - minY || 1)
    );
    const tx = (px: number) => pad + (px - minX) * scale;
    const ty = (py: number) => canvas.height - pad - (py - minY) * scale;

    const speeds = pts.map((p) => p.speed_kph ?? 0);
    const maxSpeed = Math.max(1, ...speeds);

    for (let i = 1; i < pts.length; i++) {
      const s = pts[i].speed_kph ?? 0;
      const t = s / maxSpeed;
      ctx.strokeStyle = `hsl(${t * 120}, 80%, 55%)`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(tx(pts[i - 1].pos_x), ty(pts[i - 1].pos_y));
      ctx.lineTo(tx(pts[i].pos_x), ty(pts[i].pos_y));
      ctx.stroke();
    }
  }, [samples]);

  return <canvas ref={canvasRef} width={MAP_SIZE_PX} height={MAP_SIZE_PX} />;
}
