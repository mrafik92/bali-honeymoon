// Sun and moon for a date and place. No dependencies.
// Sunrise/sunset: NOAA solar calculator (accurate to about a minute at Bali's latitude).
// Moon: mean synodic month from a known new moon (good to a few hours).

const rad = Math.PI / 180;
const SYNODIC = 29.530588853;
const NEW_MOON_REF = Date.UTC(2027, 5, 4, 19, 41); // new moon 5 Jun 2027 03:41 WITA

export function sunTimes(dateStr, lat, lng, tzHours = 8) {
  const JD = Date.parse(dateStr + "T12:00:00Z") / 86400000 + 2440587.5;
  const T = (JD - 2451545) / 36525;
  const L0 = (280.46646 + T * (36000.76983 + 0.0003032 * T)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C = Math.sin(M * rad) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M * rad) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * rad) * 0.000289;
  const omega = 125.04 - 1934.136 * T;
  const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(omega * rad);
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(omega * rad);
  const decl = Math.asin(Math.sin(eps * rad) * Math.sin(lambda * rad)) / rad;
  const y = Math.tan((eps / 2) * rad) ** 2;
  const eq = (4 * (y * Math.sin(2 * L0 * rad) - 2 * e * Math.sin(M * rad) + 4 * e * y * Math.sin(M * rad) * Math.cos(2 * L0 * rad) - 0.5 * y * y * Math.sin(4 * L0 * rad) - 1.25 * e * e * Math.sin(2 * M * rad))) / rad;
  const ha = Math.acos(Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl * rad)) - Math.tan(lat * rad) * Math.tan(decl * rad)) / rad;
  const noon = 720 - 4 * lng - eq + tzHours * 60;
  const hhmm = (m) => { m = Math.round(m); return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); };
  return { sunrise: hhmm(noon - 4 * ha), sunset: hhmm(noon + 4 * ha) };
}

// Moon at 20:00 local time on the given date.
export function moon(dateStr, tzHours = 8) {
  const t = Date.parse(dateStr + "T20:00:00Z") - tzHours * 3600000;
  let phase = ((t - NEW_MOON_REF) / 86400000 / SYNODIC) % 1;
  if (phase < 0) phase += 1;
  const lit = (1 - Math.cos(2 * Math.PI * phase)) / 2;
  const age = phase * SYNODIC;
  const name =
    age < 1.2 || age > SYNODIC - 1.2 ? "New moon" :
    age < 6.4 ? "Waxing crescent" :
    age < 8.4 ? "First quarter" :
    age < 13.8 ? "Waxing gibbous" :
    age < 15.8 ? "Full moon" :
    age < 21.2 ? "Waning gibbous" :
    age < 23.2 ? "Last quarter" : "Waning crescent";
  return { phase, lit, age, name, waxing: phase < 0.5 };
}

// Small SVG of the moon as it looks after dusk near the equator: the lit edge
// points down toward the set sun, so a young crescent lies on its back like a smile.
export function moonSvg(m, size = 26) {
  const r = 11, c = 13;
  const rx = Math.abs(1 - 2 * m.lit) * r;
  const sweep = m.lit > 0.5 ? 1 : 0;
  const litPath = `M ${c} ${c - r} A ${r} ${r} 0 0 1 ${c} ${c + r} A ${rx.toFixed(2)} ${r} 0 0 ${sweep} ${c} ${c - r} Z`;
  const rot = m.waxing ? 90 : -90;
  return `<svg class="moon" width="${size}" height="${size}" viewBox="0 0 26 26" role="img" aria-label="${m.name}, ${Math.round(m.lit * 100)}% lit"><circle cx="13" cy="13" r="11" fill="#1c2c3f" stroke="rgba(255,255,255,.35)" stroke-width=".8"/><path d="${litPath}" fill="#f6ecd2" transform="rotate(${rot} 13 13)"/></svg>`;
}
