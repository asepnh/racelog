// Synthetic lap data so the dashboard never looks broken/empty before a
// user has imported a real log. Same circular-track formulas used by the
// local VRC Pro tool's mock capture source, ported here for a consistent
// "this is what it looks like" preview.
import type { Sample } from "./models";

const TRACK_RADIUS_M = 15;
const LAP_TIME_S = 12;
const HZ = 20;
const LAPS = 3;
const EARTH_RADIUS_M = 6371000;
// Arbitrary demo origin (not a real track) -- just needs to be somewhere
// a satellite tile layer can render, so the demo map isn't blank.
const DEMO_ORIGIN_LAT = 3.1682;
const DEMO_ORIGIN_LON = 101.694;

export function generateDemoSamples(): Sample[] {
  const samples: Sample[] = [];
  const dt = 1 / HZ;
  const totalT = LAPS * LAP_TIME_S;

  for (let t = 0; t < totalT; t += dt) {
    const lap = Math.floor(t / LAP_TIME_S);
    const lapFrac = (t % LAP_TIME_S) / LAP_TIME_S;
    const angle = lapFrac * 2 * Math.PI;
    const x = TRACK_RADIUS_M * Math.cos(angle);
    const y = TRACK_RADIUS_M * Math.sin(angle);

    const throttle = Math.min(1, Math.max(0, Math.sin(lapFrac * 2 * Math.PI) * 0.5 + 0.6));
    const brake = Math.min(1, Math.max(0, -Math.sin(lapFrac * 2 * Math.PI) * 0.5));
    const speed = 10 + 40 * throttle - 30 * brake;
    const rpm = 1500 + speed * 180;
    const steering = Math.sin(angle * 2) * 0.6;

    samples.push({
      t,
      pos_x: x,
      pos_y: y,
      speed_kph: speed,
      rpm,
      throttle,
      brake,
      steering,
      lap,
      accel_long_g: (throttle - brake) * 0.8,
      accel_lat_g: Math.sin(angle * 2) * 0.6,
      lat: DEMO_ORIGIN_LAT + (y / EARTH_RADIUS_M) * (180 / Math.PI),
      lon:
        DEMO_ORIGIN_LON +
        (x / (EARTH_RADIUS_M * Math.cos((DEMO_ORIGIN_LAT * Math.PI) / 180))) * (180 / Math.PI),
    });
  }
  return samples;
}
