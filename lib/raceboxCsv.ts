// Parses a RaceBox Micro CSV export.
//
// A row looks like:
//   Record,Time,Latitude,Longitude,Altitude,Speed,GForceX,GForceY,GForceZ,Lap,GyroX,GyroY,GyroZ
//   1,2026-12-03T01:25:15.760Z,3.1682955,101.6941008,47.1,2.58,-0.457,-0.037,0.999,0,3.93,0.20,-0.39
//
// Unlike the EdgeTX import, there's no channel mapping to do -- RaceBox
// already gives real IMU-measured g-force (GForceX/Y) instead of
// something we'd have to derive from GPS, and a usable 25Hz position
// fix. GForceX is treated as longitudinal and GForceY as lateral, which
// matches RaceBox's own axis convention when the device is mounted flat
// with its marked forward direction aligned to the car's.
import type { Sample } from "./models";

const EARTH_RADIUS_M = 6371000;

export interface RaceboxImportResult {
  samples: Sample[];
  warnings: string[];
  /** Absolute UTC time (epoch ms) of the first sample, for reference --
   * not required for alignment, since that's done from the data itself. */
  startEpochMs: number | null;
}

function parseCsv(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => line.split(",").map((c) => c.trim()));
}

function projectLocalXY(lat: number, lon: number, lat0: number, lon0: number): [number, number] {
  const x = ((lon - lon0) * Math.PI) / 180 * Math.cos((lat0 * Math.PI) / 180) * EARTH_RADIUS_M;
  const y = ((lat - lat0) * Math.PI) / 180 * EARTH_RADIUS_M;
  return [x, y];
}

function toFloat(cell: string | undefined): number | null {
  if (cell === undefined) return null;
  const v = parseFloat(cell);
  return Number.isFinite(v) ? v : null;
}

export function parseRaceboxCsv(text: string): RaceboxImportResult {
  const warnings: string[] = [];
  const rows = parseCsv(text);
  if (rows.length < 2) {
    return { samples: [], warnings: ["Empty file"], startEpochMs: null };
  }

  const headers = rows[0];
  const col = new Map(headers.map((h, i) => [h, i]));
  const required = ["Time", "Latitude", "Longitude", "Speed"];
  for (const name of required) {
    if (!col.has(name)) warnings.push(`Missing expected column ${JSON.stringify(name)}`);
  }

  const timeI = col.get("Time");
  const latI = col.get("Latitude");
  const lonI = col.get("Longitude");
  const speedI = col.get("Speed");
  const gxI = col.get("GForceX");
  const gyI = col.get("GForceY");
  const lapI = col.get("Lap");

  if (timeI === undefined || latI === undefined || lonI === undefined || speedI === undefined) {
    return { samples: [], warnings, startEpochMs: null };
  }
  if (gxI === undefined || gyI === undefined) {
    warnings.push("No GForceX/GForceY columns -- longitudinal/lateral g will be blank");
  }

  const dataRows = rows.slice(1).filter((r) => r.length === headers.length);

  let t0: number | null = null;
  let startEpochMs: number | null = null;
  let firstFix: [number, number] | null = null;
  const samples: Sample[] = [];

  for (const r of dataRows) {
    const ms = Date.parse(r[timeI]);
    if (!Number.isFinite(ms)) continue;
    if (t0 === null) {
      t0 = ms;
      startEpochMs = ms;
    }
    const t = (ms - t0) / 1000;

    const lat = toFloat(r[latI]);
    const lon = toFloat(r[lonI]);
    let pos_x: number | null = null;
    let pos_y: number | null = null;
    if (lat !== null && lon !== null) {
      if (!firstFix) firstFix = [lat, lon];
      [pos_x, pos_y] = projectLocalXY(lat, lon, firstFix[0], firstFix[1]);
    }

    const lapRaw = lapI !== undefined ? toFloat(r[lapI]) : null;

    samples.push({
      t,
      pos_x,
      pos_y,
      speed_kph: toFloat(r[speedI]),
      rpm: null,
      throttle: null,
      brake: null,
      steering: null,
      lap: lapRaw,
      accel_long_g: gxI !== undefined ? toFloat(r[gxI]) : null,
      accel_lat_g: gyI !== undefined ? toFloat(r[gyI]) : null,
      lat,
      lon,
    });
  }

  if (samples.length === 0) {
    warnings.push("No parseable rows (check the Time column format)");
  }

  return { samples, warnings, startEpochMs };
}
