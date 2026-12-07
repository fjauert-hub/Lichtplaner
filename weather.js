/* Wetterdaten (Open-Meteo, ohne Konto), Luft (Open-Meteo Air Quality), Weltraumwetter (NOAA SWPC)
   und die Bewertungen für Licht, Nebel, Sterne */
const Weather = (() => {
  const VARS = ['temperature_2m', 'precipitation_probability', 'precipitation', 'cloud_cover', 'cloud_cover_low',
    'cloud_cover_mid', 'cloud_cover_high', 'visibility', 'wind_speed_10m', 'wind_gusts_10m', 'relative_humidity_2m',
    'weather_code', 'dew_point_2m', 'direct_radiation', 'diffuse_radiation', 'wind_direction_10m'];
  const VERSION = 2;   /* ältere zwischengespeicherte Daten ohne neue Werte gelten als veraltet */

  async function fetchForecast(lat, lon) {
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat.toFixed(4) + '&longitude=' + lon.toFixed(4) +
      '&hourly=' + VARS.join(',') + '&timezone=auto&timeformat=unixtime&forecast_days=10&wind_speed_unit=kmh';
    const res = await fetch(url);
    if (!res.ok) throw new Error('Wetterdienst antwortet nicht (' + res.status + ')');
    const j = await res.json();
    const h = j.hourly;
    const w = { v: VERSION, tz: j.timezone, fetched: Date.now(), times: h.time.map(t => t * 1000), series: {} };
    for (const v of VARS) w.series[v] = h[v];
    return w;
  }

  /* Aerosole und Saharastaub (CAMS-Modell über Open-Meteo), 5 Tage */
  async function fetchAir(lat, lon) {
    const url = 'https://air-quality-api.open-meteo.com/v1/air-quality?latitude=' + lat.toFixed(4) + '&longitude=' + lon.toFixed(4) +
      '&hourly=aerosol_optical_depth,dust&timezone=auto&timeformat=unixtime&forecast_days=5';
    const res = await fetch(url);
    if (!res.ok) throw new Error('Luftdaten nicht erreichbar');
    const j = await res.json();
    return { fetched: Date.now(), times: j.hourly.time.map(t => t * 1000), series: { aod: j.hourly.aerosol_optical_depth, dust: j.hourly.dust } };
  }

  /* Kp-Index: gemessen und 3 Tage Vorhersage (NOAA Space Weather Prediction Center), Zeiten in UTC */
  async function fetchKp() {
    const res = await fetch('https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json');
    if (!res.ok) throw new Error('Weltraumwetter nicht erreichbar');
    const j = await res.json();
    const rows = Array.isArray(j[0]) ? j.slice(1).map(r => ({ time_tag: r[0], kp: r[1], observed: r[2] })) : j;
    const list = rows.map(r => ({ t: Date.parse(String(r.time_tag).replace(' ', 'T') + (/Z$/.test(r.time_tag) ? '' : 'Z')), kp: parseFloat(r.kp), kind: r.observed }))
      .filter(r => !isNaN(r.t) && !isNaN(r.kp));
    return { fetched: Date.now(), list };
  }

  /* Wert zu einem Zeitpunkt (linear zwischen den Stunden) */
  function at(w, key, ms) {
    if (!w) return null;
    const t = w.times, s = w.series[key];
    if (!t || !t.length || !s) return null;
    if (ms < t[0] - 3600000 || ms > t[t.length - 1] + 3600000) return null;
    if (ms <= t[0]) return s[0];
    if (ms >= t[t.length - 1]) return s[t.length - 1];
    const i = Math.min(t.length - 2, Math.floor((ms - t[0]) / 3600000));
    const f = (ms - t[i]) / 3600000;
    const a = s[i], b = s[i + 1];
    if (a == null) return b;
    if (b == null) return a;
    return a + (b - a) * f;
  }

  function avg(w, key, t0, t1) {
    let sum = 0, n = 0;
    for (let ms = t0; ms <= t1; ms += 900000) {
      const v = at(w, key, ms);
      if (v != null) { sum += v; n++; }
    }
    return n ? sum / n : null;
  }

  function summary(w, t0, t1) {
    const g = k => avg(w, k, t0, t1);
    return {
      total: g('cloud_cover'), low: g('cloud_cover_low'), mid: g('cloud_cover_mid'), high: g('cloud_cover_high'),
      pop: g('precipitation_probability') ?? 0, rain: g('precipitation') ?? 0, vis: g('visibility') ?? 24000,
      wind: g('wind_speed_10m'), gust: g('wind_gusts_10m'), temp: g('temperature_2m'), hum: g('relative_humidity_2m'),
      dew: g('dew_point_2m')
    };
  }

  function canvasFactor(x) {
    const pts = [[0, 0.45], [15, 0.7], [30, 0.95], [45, 1], [60, 1], [80, 0.65], [100, 0.3]];
    for (let i = 1; i < pts.length; i++) {
      if (x <= pts[i][0]) {
        const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
        return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
      }
    }
    return pts[pts.length - 1][1];
  }

  function label(score) {
    if (score >= 75) return 'Sehr gut';
    if (score >= 55) return 'Gut';
    if (score >= 35) return 'Mittel';
    return 'Schwach';
  }

  function level(score) {
    if (score >= 75) return 'great';
    if (score >= 55) return 'good';
    if (score >= 35) return 'mid';
    return 'weak';
  }

  /* Dunst aus der optischen Dicke der Aerosole (AOD bei 550 nm) */
  function haze(aod) {
    if (aod == null) return null;
    if (aod < 0.08) return { key: 'clear', label: 'Sehr klar', text: 'Sehr saubere Luft, weite Fernsicht' };
    if (aod < 0.2) return { key: 'light', label: 'Klar', text: 'Klare Luft, kräftige Farben' };
    if (aod < 0.4) return { key: 'some', label: 'Leichter Dunst', text: 'Etwas Dunst: wärmere Farben am Horizont' };
    if (aod < 0.7) return { key: 'hazy', label: 'Dunstig', text: 'Dunstig: Fernsicht und Kontrast leiden' };
    return { key: 'thick', label: 'Stark getrübt', text: 'Starker Dunst, Rauch oder Staub' };
  }

  /* Bewertung des Lichts rund um Sonnenauf-/-untergang im Zeitfenster [t0, t1] (ms), optional mit Aerosolen */
  function lightScore(w, t0, t1, air) {
    const s = summary(w, t0, t1);
    if (s.total == null) return null;
    const open = 1 - s.low / 100;
    const canvas = canvasFactor(Math.max(s.mid, s.high));
    let rainF = 1 - Math.min(0.8, (s.pop / 100) * 0.8);
    if (s.rain > 0.3) rainF *= 0.7;
    const visF = s.vis < 4000 ? 0.6 : s.vis < 8000 ? 0.85 : 1;
    const aod = air ? avg(air, 'aod', t0, t1) : null, dust = air ? avg(air, 'dust', t0, t1) : null;
    /* etwas Aerosol verstärkt Rot und Orange, zu viel macht flau */
    const aodF = aod == null ? 1 : aod < 0.08 ? 0.97 : aod < 0.35 ? 1.06 : aod < 0.6 ? 0.92 : 0.78;
    const score = Math.min(100, Math.round(100 * Math.pow(open, 1.5) * canvas * rainF * visF * aodF));

    const hints = [];
    if (s.pop > 50) hints.push('Regen wahrscheinlich (' + Math.round(s.pop) + ' %)');
    if (s.low > 60) hints.push('Tiefe Wolken verdecken den Horizont');
    else if (Math.max(s.mid, s.high) >= 25 && Math.max(s.mid, s.high) <= 75 && s.low < 30) hints.push('Mittel-/Hochwolken: gute Chance auf Farben');
    if (dust != null && dust > 40 && s.low <= 60) hints.push('Saharastaub: kräftiges Orange möglich');
    if (s.total < 10 && !hints.length) hints.push('Klarer Himmel: sauberes Licht, wenig Wolkenfarbe');
    if (s.total > 85 && s.low <= 60 && s.pop <= 50) hints.push('Geschlossene Wolkendecke: flaches Licht');
    if (s.vis < 4000) hints.push('Dunst oder Nebel (Sicht ' + (s.vis / 1000).toFixed(1).replace('.', ',') + ' km)');
    else if (aod != null && aod >= 0.6) hints.push('Starker Dunst in der Luft');
    return { score, label: label(score), level: level(score), hints: hints.slice(0, 2), s, aod, dust };
  }

  /* Sternenhimmel in der Nacht nach Sonnenuntergang */
  function nightScore(w, t0, t1, moonFraction, moonUp) {
    const s = summary(w, t0, t1);
    if (s.total == null) return null;
    const moonPenalty = moonFraction * (moonUp ? 1 : 0.15);
    const score = Math.round(100 * Math.pow(1 - s.total / 100, 1.3) * (1 - 0.6 * moonPenalty) * (s.pop > 50 ? 0.5 : 1));
    return { score, label: label(score), level: level(score), s };
  }

  /* Nebelchance (0–1) um einen Zeitpunkt: Taupunkt-Abstand, Wind, Sicht */
  function fogAt(w, ms) {
    const T = at(w, 'temperature_2m', ms), Td = at(w, 'dew_point_2m', ms);
    const wind = at(w, 'wind_speed_10m', ms), vis = at(w, 'visibility', ms);
    if (T == null || Td == null) return null;
    const spread = Math.max(0, T - Td);
    let p = spread <= 0.5 ? 0.8 : spread <= 1.5 ? 0.55 : spread <= 2.5 ? 0.3 : spread <= 4 ? 0.12 : 0.03;
    const wf = wind == null ? 1 : wind < 6 ? 1 : wind < 12 ? 0.7 : wind < 20 ? 0.4 : 0.15;
    p *= wf;
    if (vis != null && vis < 1000) p = Math.max(p, 0.9);
    else if (vis != null && vis < 3000) p = Math.max(p, 0.55);
    return { p: Math.min(1, p), spread, wind, vis };
  }
  function fogChance(w, t0, t1) {
    let best = null;
    for (let ms = t0; ms <= t1; ms += 1800000) { const f = fogAt(w, ms); if (f && (!best || f.p > best.p)) best = f; }
    return best;
  }

  /* Lichtcharakter: Anteil des gestreuten (weichen) Lichts am Gesamtlicht */
  function lightCharacter(w, ms) {
    const dir = at(w, 'direct_radiation', ms), dif = at(w, 'diffuse_radiation', ms);
    if (dir == null || dif == null) return null;
    const tot = dir + dif;
    if (tot < 15) return { key: 'dark', label: 'Dunkel', share: null, tot };
    const share = dif / tot;
    if (share > 0.8) return { key: 'soft', label: 'Weich', share, tot, text: 'Bedeckt: gestreutes Licht ohne harte Schatten' };
    if (share > 0.45) return { key: 'mixed', label: 'Gemischt', share, tot, text: 'Sonne und Wolken: wechselndes, lebendiges Licht' };
    return { key: 'hard', label: 'Hart', share, tot, text: 'Direkte Sonne: klare Schatten, hoher Kontrast' };
  }

  /* WMO-Wettercode → Symbol und Text */
  function wmo(code, day) {
    const c = code == null ? -1 : code;
    if (c <= 1) return { icon: day ? 'sun' : 'moon', text: c === 0 ? 'Klar' : 'Überwiegend klar' };
    if (c === 2) return { icon: day ? 'cloudSun' : 'cloudMoon', text: 'Teils bewölkt' };
    if (c === 3) return { icon: 'cloud', text: 'Bedeckt' };
    if (c === 45 || c === 48) return { icon: 'fog', text: 'Nebel' };
    if ((c >= 71 && c <= 77) || c === 85 || c === 86) return { icon: 'snow', text: 'Schnee' };
    if (c >= 95) return { icon: 'bolt', text: 'Gewitter' };
    if (c >= 51) return { icon: 'cloudRain', text: c < 60 ? 'Nieselregen' : 'Regen' };
    return { icon: 'cloud', text: '' };
  }

  return { fetchForecast, fetchAir, fetchKp, at, avg, summary, lightScore, nightScore, fogAt, fogChance, lightCharacter, haze, wmo, label, level, VERSION };
})();
