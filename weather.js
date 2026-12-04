/* Wetterdaten (Open-Meteo, ohne Konto) und Bewertung des Lichts */
const Weather = (() => {
  const VARS = ['temperature_2m', 'precipitation_probability', 'precipitation', 'cloud_cover', 'cloud_cover_low',
    'cloud_cover_mid', 'cloud_cover_high', 'visibility', 'wind_speed_10m', 'wind_gusts_10m', 'relative_humidity_2m'];

  async function fetchForecast(lat, lon) {
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat.toFixed(4) + '&longitude=' + lon.toFixed(4) +
      '&hourly=' + VARS.join(',') + '&timezone=auto&timeformat=unixtime&forecast_days=10&wind_speed_unit=kmh';
    const res = await fetch(url);
    if (!res.ok) throw new Error('Wetterdienst antwortet nicht (' + res.status + ')');
    const j = await res.json();
    const h = j.hourly;
    const w = { tz: j.timezone, fetched: Date.now(), times: h.time.map(t => t * 1000), series: {} };
    for (const v of VARS) w.series[v] = h[v];
    return w;
  }

  /* Wert zu einem Zeitpunkt (linear zwischen den Stunden) */
  function at(w, key, ms) {
    const t = w.times, s = w.series[key];
    if (!t.length) return null;
    if (ms <= t[0]) return s[0];
    if (ms >= t[t.length - 1]) return s[t.length - 1];
    const i = Math.floor((ms - t[0]) / 3600000);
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
      wind: g('wind_speed_10m'), gust: g('wind_gusts_10m'), temp: g('temperature_2m'), hum: g('relative_humidity_2m')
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

  /* Bewertung des Lichts rund um Sonnenauf-/-untergang im Zeitfenster [t0, t1] (ms) */
  function lightScore(w, t0, t1) {
    const s = summary(w, t0, t1);
    if (s.total == null) return null;
    const open = 1 - s.low / 100;
    const canvas = canvasFactor(Math.max(s.mid, s.high));
    let rainF = 1 - Math.min(0.8, (s.pop / 100) * 0.8);
    if (s.rain > 0.3) rainF *= 0.7;
    const visF = s.vis < 4000 ? 0.6 : s.vis < 8000 ? 0.85 : 1;
    const score = Math.round(100 * Math.pow(open, 1.5) * canvas * rainF * visF);

    const hints = [];
    if (s.pop > 50) hints.push('Regen wahrscheinlich (' + Math.round(s.pop) + ' %)');
    if (s.low > 60) hints.push('Tiefe Wolken verdecken den Horizont');
    else if (Math.max(s.mid, s.high) >= 25 && Math.max(s.mid, s.high) <= 75 && s.low < 30) hints.push('Mittel-/Hochwolken: gute Chance auf Farben');
    if (s.total < 10 && !hints.length) hints.push('Klarer Himmel: sauberes Licht, wenig Wolkenfarbe');
    if (s.total > 85 && s.low <= 60 && s.pop <= 50) hints.push('Geschlossene Wolkendecke: flaches Licht');
    if (s.vis < 4000) hints.push('Dunst oder Nebel (Sicht ' + (s.vis / 1000).toFixed(1).replace('.', ',') + ' km)');
    return { score, label: label(score), level: level(score), hints: hints.slice(0, 2), s };
  }

  /* Sternenhimmel in der Nacht nach Sonnenuntergang */
  function nightScore(w, t0, t1, moonFraction, moonUp) {
    const s = summary(w, t0, t1);
    if (s.total == null) return null;
    const moonPenalty = moonFraction * (moonUp ? 1 : 0.15);
    const score = Math.round(100 * Math.pow(1 - s.total / 100, 1.3) * (1 - 0.6 * moonPenalty) * (s.pop > 50 ? 0.5 : 1));
    return { score, label: label(score), level: level(score), s };
  }

  return { fetchForecast, at, avg, summary, lightScore, nightScore, label, level };
})();
