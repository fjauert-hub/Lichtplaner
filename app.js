'use strict';

/* ---------- Hilfen ---------- */
const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);
const ic = Icons.svg;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* privat/voll */ } }
};
const MIN = 60000;
const HOUR = 3600000;

/* Farben für Karte und Zeichnungen (iOS-Systemfarben) */
const COL = { rise: '#FF9F0A', set: '#FF453A', moonrise: '#40C8E0', moonset: '#5E5CE6', sun: '#FFD60A', moon: '#F2F2F7' };
const darkMQ = window.matchMedia('(prefers-color-scheme: dark)');
let themeCache = null;
function theme() {
  if (themeCache) return themeCache;
  const cs = getComputedStyle(document.documentElement);
  const v = n => cs.getPropertyValue(n).trim();
  themeCache = {
    dark: darkMQ.matches, label: v('--label'), label2: v('--label2'), label3: v('--label3'), sep: v('--sep'),
    fill: v('--fill'), fill2: v('--fill2'), red: v('--red'), tint: v('--tint'), blue: v('--blue'),
    font: '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif'
  };
  return themeCache;
}

let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  requestAnimationFrame(() => t.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    t.classList.remove('show');
    toastTimer = setTimeout(() => { t.hidden = true; }, 350);
  }, 3200);
}

function fit(canvas) {
  const r = canvas.getBoundingClientRect();
  const d = window.devicePixelRatio || 1;
  const W = Math.max(1, Math.round(r.width * d)), H = Math.max(1, Math.round(r.height * d));
  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;
  const g = canvas.getContext('2d');
  g.setTransform(d, 0, 0, d, 0, 0);
  return { g, w: r.width, h: r.height };
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  if (g.roundRect) g.roundRect(x, y, w, h, r);
  else g.rect(x, y, w, h);
}

/* ---------- Zustand ---------- */
const savedLoc = store.get('lp.loc', { lat: 52.52, lon: 13.405, name: 'Berlin' });
const browserTz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) { return 'UTC'; } })();
const state = {
  lat: savedLoc.lat, lon: savedLoc.lon, name: savedLoc.name,
  tz: browserTz, dayKey: '', minutes: 720, userTime: false,
  weather: null, weatherError: '', spots: store.get('lp.spots', []), air: null, kp: null,
  tab: 'forecast', mapKind: 'osm'
};
const dayCache = new Map();
const mwCache = new Map();

function nowMinutes() { return Math.round(TZ.minutesOfDay(new Date(), state.tz)); }
function setToNow() {
  state.dayKey = TZ.dayKey(new Date(), state.tz);
  state.minutes = nowMinutes();
  state.userTime = false;
}
setToNow();

function instant() {
  const [y, m, d] = state.dayKey.split('-').map(Number);
  return TZ.zoned(y, m, d, 0, state.minutes, state.tz);   /* Wanduhrzeit, auch an Tagen mit Zeitumstellung */
}

/* ---------- Tagesdaten (Sonne/Mond) ---------- */
function getDay(key) {
  const ck = [state.lat.toFixed(4), state.lon.toFixed(4), state.tz, key].join('|');
  if (dayCache.has(ck)) return dayCache.get(ck);
  const start = TZ.startOfDay(key, state.tz);
  const noon = new Date(start.valueOf() + 12 * HOUR);
  const d = { key, start, noon };
  d.sun = Astro.sunTimes(noon, state.lat, state.lon);
  d.moon = Astro.moonTimes(start, state.lat, state.lon);
  d.light = Astro.moonLight(noon);
  d.sunCurve = []; d.moonCurve = [];
  for (let k = 0; k <= 144; k++) {
    const t = new Date(start.valueOf() + k * 10 * MIN);
    d.sunCurve.push(Astro.sunPosition(t, state.lat, state.lon).altitude);
    d.moonCurve.push(Astro.moonPosition(t, state.lat, state.lon).altitude);
  }
  dayCache.set(ck, d);
  return d;
}

const sunAz = date => Astro.sunPosition(date, state.lat, state.lon).azimuth;
const moonAz = date => Astro.moonPosition(date, state.lat, state.lon).azimuth;
function azText(date, kind) {
  if (!date) return '';
  const az = kind === 'moon' ? moonAz(date) : sunAz(date);
  return Math.round(az) + '° ' + Astro.compassName(az);
}

/* ---------- Ort ---------- */
function setLocation(lat, lon, name, fromGeo) {
  state.lat = lat; state.lon = lon;
  state.name = name || (lat.toFixed(3) + '°, ' + lon.toFixed(3) + '°');
  state.weather = null; state.weatherError = ''; state.air = null;
  dayCache.clear(); mwCache.clear();
  store.set('lp.loc', { lat, lon, name: state.name });
  renderAll();
  if (!name) reverseName(lat, lon);
  loadWeather(true);
  if (map) map.setView([lat, lon], fromGeo ? 13 : map.getZoom());
}

async function reverseName(lat, lon) {
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&accept-language=de&lat=' + lat + '&lon=' + lon);
    const j = await r.json();
    if (Math.abs(state.lat - lat) > 1e-9 || Math.abs(state.lon - lon) > 1e-9) return;
    const a = j.address || {};
    const nm = a.suburb || a.village || a.town || a.city || a.hamlet || a.county || j.name;
    const extra = a.city || a.town || a.village || a.state;
    if (nm) {
      state.name = nm + (extra && extra !== nm ? ', ' + extra : '');
      store.set('lp.loc', { lat, lon, name: state.name });
      renderHeader();
    }
  } catch (e) { /* offline: Koordinaten bleiben stehen */ }
}

/* ---------- Wetter laden ---------- */
const near = (c, lat, lon) => c && Math.abs(c.lat - lat) < 0.02 && Math.abs(c.lon - lon) < 0.02;

async function loadWeather(force) {
  const cached = store.get('lp.wx', null);
  if (!force && near(cached, state.lat, state.lon) && cached.w.v === Weather.VERSION && Date.now() - cached.w.fetched < 6 * HOUR) {
    applyWeather(cached.w);
    loadExtras(false);
    return;
  }
  loadExtras(force);
  const btn = $('#refreshBtn');
  btn.classList.add('spin');
  const lat = state.lat, lon = state.lon;
  try {
    const w = await Weather.fetchForecast(lat, lon);
    if (lat !== state.lat || lon !== state.lon) return;
    store.set('lp.wx', { lat, lon, w });
    state.weatherError = '';
    applyWeather(w);
  } catch (e) {
    if (lat !== state.lat || lon !== state.lon) return;
    state.weatherError = 'Wetter konnte nicht geladen werden. Bist du online?';
    if (near(cached, lat, lon)) {
      state.weatherError += ' Angezeigt werden gespeicherte Daten vom ' + TZ.dateTime(new Date(cached.w.fetched), state.tz) + '.';
      state.weather = cached.w;
    }
    renderAll();
    toast('Wetter nicht erreichbar');
  } finally {
    btn.classList.remove('spin');
  }
}

function applyWeather(w) {
  state.weather = w;
  if (w.tz && w.tz !== state.tz) {
    state.tz = w.tz;
    dayCache.clear();
    if (!state.userTime) setToNow();
  }
  renderAll();
}

/* Aerosole/Saharastaub (ortsabhängig) und Kp-Index (weltweit) laden, ohne die Vorhersage aufzuhalten */
function loadExtras(force) {
  const lat = state.lat, lon = state.lon;
  const ca = store.get('lp.air', null);
  if (!force && near(ca, lat, lon) && Date.now() - ca.a.fetched < 6 * HOUR) state.air = ca.a;
  else {
    Weather.fetchAir(lat, lon).then(a => {
      if (lat !== state.lat || lon !== state.lon) return;
      store.set('lp.air', { lat, lon, a }); state.air = a; renderForecast();
    }).catch(() => { if (near(ca, lat, lon) && lat === state.lat && lon === state.lon) { state.air = ca.a; renderForecast(); } });
  }
  const ck = store.get('lp.kp', null);
  if (!force && ck && Date.now() - ck.fetched < 3 * HOUR) state.kp = ck;
  else Weather.fetchKp().then(k => { store.set('lp.kp', k); state.kp = k; renderForecast(); }).catch(() => { if (ck) { state.kp = ck; renderForecast(); } });
}

/* ---------- Kopf ---------- */
function fmtCoord(v, pos, neg) { return Math.abs(v).toFixed(3) + '° ' + (v >= 0 ? pos : neg); }
function renderHeader() {
  $('#placeName').textContent = state.name;
  $('#placeSub').textContent = fmtCoord(state.lat, 'N', 'S') + ', ' + fmtCoord(state.lon, 'O', 'W') + ' · ' + state.tz.replace(/_/g, ' ');
}

/* ---------- Bausteine ---------- */
function dayLabel(i, d) {
  if (i === 0) return 'Heute';
  if (i === 1) return 'Morgen';
  return TZ.weekday(d.noon, state.tz);
}

function ring(sc, size, extra) {
  if (!sc) return '';
  size = size || 36;
  const sw = size >= 56 ? 6 : 4, r = (size - sw) / 2, c = 2 * Math.PI * r;
  const off = c * (1 - Math.max(0.025, Math.min(1, sc.score / 100)));
  return '<div class="ring ' + sc.level + (extra ? ' ' + extra : '') + '" style="width:' + size + 'px;height:' + size + 'px" ' +
    'role="img" aria-label="Bewertung ' + sc.score + ' von 100, ' + sc.label + '">' +
    '<svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '">' +
    '<circle class="track" cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke-width="' + sw + '"/>' +
    '<circle class="bar" cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke-width="' + sw + '" stroke-linecap="round" ' +
    'stroke-dasharray="' + c.toFixed(2) + '" stroke-dashoffset="' + off.toFixed(2) + '"/></svg><span>' + sc.score + '</span></div>';
}

const tile = (name, color) => '<span class="tile" style="--c:' + color + '">' + ic(name) + '</span>';

function sheetNav(title, sub) {
  return '<div class="sheet-nav"><div class="grab"></div><div class="nav-row"><span></span>' +
    '<div class="nav-title">' + esc(title) + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div>' +
    '<button class="done" id="closeSheet">Fertig</button></div></div>';
}

/* ---------- Bewertungen ---------- */
function scoresFor(d) {
  const w = state.weather;
  if (!w) return {};
  const out = {};
  const s = d.sun;
  if (s.sunrise) out.rise = Weather.lightScore(w, s.sunrise.valueOf() - 25 * MIN, s.sunrise.valueOf() + 45 * MIN, state.air);
  if (s.sunset) {
    out.set = Weather.lightScore(w, s.sunset.valueOf() - 45 * MIN, s.sunset.valueOf() + 25 * MIN, state.air);
    const t0 = s.sunset.valueOf() + 90 * MIN, t1 = t0 + 4 * HOUR;
    const mid = new Date((t0 + t1) / 2);
    const mp = Astro.moonPosition(mid, state.lat, state.lon);
    out.night = Weather.nightScore(w, t0, t1, Astro.moonLight(mid).fraction, mp.altitude > 0);
  }
  return out;
}

/* Wolken-Leiste: Bewölkung pro Stunde (blau = klar, grau = bedeckt), darunter Regenrisiko, Nacht abgedunkelt */
function stripSvg(d, showNow) {
  const w = state.weather;
  if (!w) return '';
  let r = '';
  for (let h = 0; h < 24; h++) {
    const ms = d.start.valueOf() + (h + 0.5) * HOUR;
    const c = Weather.at(w, 'cloud_cover', ms);
    const p = Weather.at(w, 'precipitation_probability', ms) || 0;
    const v = c == null ? null : c / 100;
    const col = v == null ? '#8e8e93' : 'rgb(' + Math.round(58 + v * 100) + ',' + Math.round(132 + v * 30) + ',' + Math.round(222 - v * 46) + ')';
    r += '<rect x="' + h * 10 + '" y="0" width="10.2" height="22" fill="' + col + '"' + (v == null ? ' opacity="0.35"' : '') + '/>';
    r += '<rect x="' + h * 10 + '" y="24" width="10.2" height="6" fill="#0A84FF" opacity="' + (0.12 + 0.88 * p / 100).toFixed(2) + '"/>';
  }
  const x = date => date ? ((date.valueOf() - d.start.valueOf()) / HOUR * 10) : null;
  const xr = x(d.sun.sunrise), xs = x(d.sun.sunset);
  if (xr != null) r += '<rect x="0" y="0" width="' + Math.max(0, xr) + '" height="22" fill="#000" opacity="0.5"/>';
  if (xs != null) r += '<rect x="' + Math.min(240, xs) + '" y="0" width="' + Math.max(0, 240 - xs) + '" height="22" fill="#000" opacity="0.5"/>';
  if (xr != null) r += '<rect x="' + (xr - 0.8) + '" y="0" width="1.6" height="30" fill="' + COL.rise + '"/>';
  if (xs != null) r += '<rect x="' + (xs - 0.8) + '" y="0" width="1.6" height="30" fill="' + COL.set + '"/>';
  if (showNow) { const xn = x(new Date()); if (xn > 0 && xn < 240) r += '<rect x="' + (xn - 1.2) + '" y="-1" width="2.4" height="24" rx="1" fill="#fff" stroke="rgba(0,0,0,.35)" stroke-width="0.6"/>'; }
  return '<svg class="strip" viewBox="0 0 240 30" preserveAspectRatio="none" aria-hidden="true">' + r + '</svg>';
}

/* Wert der Stunde (Codes wie Wettersymbole nicht mitteln) */
function hourVal(w, key, ms) {
  const s = w && w.series[key];
  if (!s) return null;
  const i = Math.round((ms - w.times[0]) / HOUR);
  return i >= 0 && i < s.length ? s[i] : null;
}
function lightPhase(ms) {
  const a = Astro.sunPosition(new Date(ms), state.lat, state.lon).altitude;
  return a > 6 ? 'day' : a > -4 ? 'golden' : a > -8 ? 'blue' : 'night';
}
const fmtKm = m => m >= 20000 ? 'über 20 km' : m >= 10000 ? Math.round(m / 1000) + ' km' : (m / 1000).toFixed(1).replace('.', ',') + ' km';
const pct = v => Math.round(v) + ' %';
const capsule = (v, c) => '<div class="capsule"><i style="width:' + Math.max(0, Math.min(100, Math.round(v))) + '%;--c:' + c + '"></i></div>';

/* ---------- Karte „Nächste 24 Stunden“ (wie die Stundenvorhersage in Apple Wetter) ---------- */
function hourlyCard(days, scores) {
  const w = state.weather;
  if (!w) return '';
  const now = Date.now(), end = now + 24 * HOUR, tz = state.tz;
  const m = TZ.minutesOfDay(new Date(now), tz);
  const first = Math.round((now + (60 - (m % 60)) * MIN) / MIN) * MIN;
  const items = [{ t: now, now: true }];
  for (let t = first; t < end; t += HOUR) items.push({ t });
  const evs = [];
  days.slice(0, 2).forEach((d, i) => {
    [['rise', d.sun.sunrise], ['set', d.sun.sunset]].forEach(([k, at]) => {
      if (at && at.valueOf() > now && at.valueOf() < end) { items.push({ t: at.valueOf(), ev: k }); evs.push({ t: at.valueOf(), k, d, i }); }
    });
  });
  items.sort((a, b) => a.t - b.t);

  /* Zusammenfassung in einem Satz: jetzt + nächstes Licht-Ereignis */
  const cur = Weather.wmo(hourVal(w, 'weather_code', now), lightPhase(now) !== 'night');
  const temp = Weather.at(w, 'temperature_2m', now);
  let sum = (cur.text || 'Aktuell') + (temp != null ? ', ' + Math.round(temp) + '°' : '') + '.';
  const nx = evs[0];
  if (nx) {
    const sc = scores[nx.i][nx.k], at = nx.d.sun[nx.k === 'rise' ? 'sunrise' : 'sunset'];
    sum += ' ' + (nx.k === 'rise' ? 'Sonnenaufgang' : 'Sonnenuntergang') + ' um ' + TZ.time(at, tz) + (sc ? ': ' + sc.label.toLowerCase() + (sc.hints[0] ? ', ' + sc.hints[0].charAt(0).toLowerCase() + sc.hints[0].slice(1) : '') : '') + '.';
    const g = nx.k === 'set' ? nx.d.sun.goldenEveningStart : nx.d.sun.blueMorningStart;
    if (g && g.valueOf() > now) sum += ' ' + (nx.k === 'set' ? 'Goldene' : 'Blaue') + ' Stunde ab ' + TZ.time(g, tz) + '.';
  }

  const cells = items.map(it => {
    if (it.ev) {
      return '<div class="hcell ev" style="--c:' + (it.ev === 'rise' ? COL.rise : COL.set) + '"><span class="hh">' + TZ.time(new Date(it.t), tz) + '</span>' +
        ic(it.ev === 'rise' ? 'sunrise' : 'sunset') + '<span class="hv">' + (it.ev === 'rise' ? 'Aufgang' : 'Unterg.') + '</span><i class="ph ' + lightPhase(it.t) + '"></i></div>';
    }
    const ph = lightPhase(it.t), wx = Weather.wmo(hourVal(w, 'weather_code', it.t), ph !== 'night');
    const T = Weather.at(w, 'temperature_2m', it.t), pop = hourVal(w, 'precipitation_probability', it.t);
    const hh = it.now ? 'Jetzt' : String(TZ.parts(new Date(it.t), tz).hour).padStart(2, '0');
    return '<div class="hcell' + (it.now ? ' now' : '') + '"><span class="hh">' + hh + '</span>' +
      '<span class="wx ' + wx.icon + '">' + ic(wx.icon) + (pop >= 30 ? '<small>' + Math.round(pop / 10) * 10 + ' %</small>' : '') + '</span>' +
      '<span class="hv">' + (T == null ? '–' : Math.round(T) + '°') + '</span><i class="ph ' + ph + '"></i></div>';
  }).join('');
  return '<div class="card hourly"><p class="summary">' + esc(sum) + '</p><div class="hscroll" role="list" aria-label="Nächste 24 Stunden">' + cells + '</div>' +
    '<div class="legend-dots ph-legend"><span><i class="golden"></i>Goldene Stunde</span><span><i class="blue"></i>Blaue Stunde</span></div></div>';
}

/* ---------- Kacheln „Licht & Bedingungen“ ---------- */
/* Grobe Faustregel: Kp, ab dem Polarlicht am Nordhorizont auf Fotos erscheint (Berlin ≈ 6, München ≈ 8) */
const needKp = () => Math.max(0, Math.min(9, Math.round((64 - Math.abs(Astro.geomagLat(state.lat, state.lon))) / 2)));
function kpStats() {
  if (!state.kp || !state.kp.list.length) return null;
  const now = Date.now(), list = state.kp.list;
  const win = (a, b) => list.filter(r => r.t + 3 * HOUR > a && r.t < b);
  const max = arr => arr.reduce((m, r) => Math.max(m, r.kp), 0);
  const nowR = list.filter(r => r.t <= now).pop();
  return { now: nowR ? nowR.kp : null, next24: max(win(now, now + 24 * HOUR)), next72: max(win(now, now + 72 * HOUR)), need: needKp() };
}

/* Die laufende bzw. nächste Nacht: [Sonnenuntergang, Sonnenaufgang] */
function nightSpan(days) {
  const now = Date.now(), d0 = days[0], d1 = days[1];
  const rise0 = d0.sun.sunrise, set0 = d0.sun.sunset, rise1 = d1.sun.sunrise;
  if (rise0 && now < rise0.valueOf()) return [now, rise0.valueOf()];
  const a = set0 ? set0.valueOf() : d0.start.valueOf() + 18 * HOUR, b = rise1 ? rise1.valueOf() : d1.start.valueOf() + 6 * HOUR;
  return [Math.max(now, a), b];
}

/* Milchstraße heute Nacht; sonst das nächste Datum, an dem das Zentrum zu sehen ist */
function milkyWay(days) {
  const key = [state.lat.toFixed(3), state.lon.toFixed(3), days[0].key, Math.floor(Date.now() / (30 * MIN))].join('|');
  if (mwCache.has(key)) return mwCache.get(key);
  const [a, b] = nightSpan(days);
  const out = { tonight: b > a ? Astro.milkyWayWindow(a, b, state.lat, state.lon) : null, next: null };
  if (!out.tonight) {
    for (let k = 1; k <= 366 && !out.next; k++) {
      const noon = TZ.zoned(...days[0].key.split('-').map(Number), 12, 0, state.tz).valueOf() + k * 24 * HOUR;
      const st = Astro.sunTimes(new Date(noon), state.lat, state.lon), st2 = Astro.sunTimes(new Date(noon + 24 * HOUR), state.lat, state.lon);
      if (!st.duskAstro || !st2.dawnAstro) continue;
      const win = Astro.milkyWayWindow(st.duskAstro.valueOf(), st2.dawnAstro.valueOf(), state.lat, state.lon, 30);
      if (win) out.next = win;
    }
  }
  mwCache.set(key, out);
  return out;
}

function wtile(kind, icon, title, value, vis, text) {
  return '<button class="wtile" data-tile="' + kind + '"><div class="wt-h">' + ic(icon) + esc(title) + '</div>' +
    '<div class="wt-v">' + value + '</div>' + (vis ? '<div class="wt-vis">' + vis + '</div>' : '') + '<div class="wt-t">' + text + '</div></button>';
}

/* Alle Kachel-Werte an einer Stelle berechnet: Kachel und Detail-Sheet nutzen dieselben Zahlen */
function conditions(days) {
  const w = state.weather, now = Date.now(), tz = state.tz, d0 = days[0], d1 = days[1];
  const c = {};
  /* Licht: jetzt, oder bei Nacht der Mittag des nächsten Tages */
  const lc = Weather.lightCharacter(w, now);
  if (lc && lc.key !== 'dark') c.light = { now: true, lc };
  else {
    const nd = d0.sun.sunrise && now < d0.sun.sunrise.valueOf() ? d0 : d1;
    c.light = { now: false, lc: Weather.lightCharacter(w, nd.sun.solarNoon.valueOf()), day: nd, rise: nd.sun.sunrise };
  }
  c.cloud = { total: Weather.at(w, 'cloud_cover', now), low: Weather.at(w, 'cloud_cover_low', now), mid: Weather.at(w, 'cloud_cover_mid', now), high: Weather.at(w, 'cloud_cover_high', now) };
  c.vis = { vis: Weather.at(w, 'visibility', now), aod: Weather.at(state.air, 'aod', now), dust: Weather.at(state.air, 'dust', now) };
  c.vis.haze = Weather.haze(c.vis.aod);
  /* Nebel am nächsten Morgen rund um den Sonnenaufgang */
  const fd = d0.sun.sunrise && now < d0.sun.sunrise.valueOf() + HOUR ? 0 : 1, fday = days[fd];
  if (fday.sun.sunrise) {
    const sr = fday.sun.sunrise.valueOf();
    c.fog = Object.assign({ when: fd === 0 ? 'Heute früh' : 'Morgen früh', day: fday }, Weather.fogChance(w, sr - 90 * MIN, sr + 60 * MIN) || { p: null });
  } else c.fog = { p: null };
  const [na, nb] = nightSpan(days);
  let minSpread = null;
  for (let t = na; t <= nb; t += HOUR) { const f = Weather.fogAt(w, t); if (f && (minSpread == null || f.spread < minSpread)) minSpread = f.spread; }
  c.fog.dew = minSpread;
  c.wind = { v: Weather.at(w, 'wind_speed_10m', now), g: Weather.at(w, 'wind_gusts_10m', now), dir: hourVal(w, 'wind_direction_10m', now) };
  c.mw = milkyWay(days);
  if (c.mw.tonight) c.mw.clouds = Weather.avg(w, 'cloud_cover', c.mw.tonight.start.valueOf(), c.mw.tonight.end.valueOf());
  c.kp = kpStats();
  const light = Astro.moonLight(new Date(now));
  c.moon = { light, d: d0, full: Astro.nextPhase(new Date(now), 0.5), newm: Astro.nextPhase(new Date(now), 0) };
  return c;
}

function tilesHtml(days) {
  if (!state.weather) return '';
  const c = conditions(days), tz = state.tz, now = Date.now();
  let h = '';
  /* Licht */
  {
    const lc = c.light.lc, share = lc && lc.share != null ? lc.share : null;
    const bar = share == null ? '' : '<div class="scale soft-hard"><i style="left:' + Math.round((1 - share) * 100) + '%"></i></div><div class="scale-lbl"><span>weich</span><span>hart</span></div>';
    const txt = c.light.now ? (lc.text || '') : 'Jetzt Nacht. ' + (c.light.rise ? 'Hell ab ' + TZ.time(c.light.rise, tz) + ', ' : '') + 'mittags eher ' + (lc ? lc.label.toLowerCase() : '–') + '.';
    h += wtile('light', 'lightSoft', 'Licht', c.light.now ? lc.label : 'Nacht', bar, esc(txt));
  }
  /* Wolken */
  {
    const k = c.cloud;
    const rows = [['Tief', k.low, 'var(--gray)'], ['Mittel', k.mid, 'var(--teal)'], ['Hoch', k.high, 'var(--blue)']]
      .map(r => '<div class="mini-bar"><span>' + r[0] + '</span>' + capsule(r[1] || 0, r[2]) + '</div>').join('');
    const txt = k.total == null ? '' : k.total < 15 ? 'Klarer Himmel' : k.low > 60 ? 'Vor allem tiefe Wolken' :
      Math.max(k.mid, k.high) > k.low ? 'Höhere Wolken: fangen Farben ein' : 'Aufgelockert bewölkt';
    h += wtile('cloud', 'cloud', 'Wolken', k.total == null ? '–' : pct(k.total), rows, esc(txt));
  }
  /* Fernsicht & Dunst */
  {
    const v = c.vis, hz = v.haze;
    let txt = hz ? hz.text : 'Aerosol-Daten werden geladen';
    if (v.dust != null && v.dust > 40) txt = 'Saharastaub in der Luft: tiefe Orangetöne möglich';
    h += wtile('vis', 'eye', 'Fernsicht', v.vis == null ? '–' : fmtKm(v.vis), capsule((v.vis || 0) / 200, 'var(--teal)') + (hz ? '<div class="wt-sub">' + esc(hz.label) + '</div>' : ''), esc(txt));
  }
  /* Nebel & Tau */
  {
    const f = c.fog;
    const p = f.p == null ? null : Math.round(f.p * 100);
    let txt = p == null ? 'Keine Daten' : f.when + ': ' + (p >= 60 ? 'gute Chance auf Nebelstimmung' : p >= 30 ? 'Nebel oder Dunst möglich' : 'kaum Nebel');
    if (f.dew != null && f.dew <= 2) txt += '. Objektiv kann nachts beschlagen';
    h += wtile('fog', 'fog', 'Nebel', p == null ? '–' : p + ' %', p == null ? '' : capsule(p, 'var(--gray)'), esc(txt));
  }
  /* Wind */
  {
    const k = c.wind, g = k.g || 0;
    const arrow = k.dir == null ? '' : '<span class="windarrow" style="transform:rotate(' + Math.round(k.dir + 180) + 'deg)">' + ic('navArrow') + '</span>';
    const txt = g < 12 ? 'Fast windstill: ideal für Spiegelungen' : g < 30 ? 'Für Stativ und Drohne unkritisch' : g < 45 ? 'Stativ beschweren, Drohne mit Vorsicht' : 'Sturmböen: Drohne am Boden lassen';
    h += wtile('wind', 'wind', 'Wind', k.v == null ? '–' : Math.round(k.v) + '<small> km/h</small>' + arrow,
      '<div class="wt-sub">Böen bis ' + Math.round(g) + ' km/h' + (k.dir != null ? ' · aus ' + Astro.compassName(k.dir) : '') + '</div>', esc(txt));
  }
  /* Milchstraße */
  {
    const mw = c.mw, t = mw.tonight;
    let val, txt;
    if (t) {
      val = TZ.time(t.start, tz) + '–' + TZ.time(t.end, tz);
      txt = 'Zentrum bis ' + Math.round(t.peak.altitude) + '° hoch im ' + Astro.compassName(t.peak.azimuth) + (t.moon > 0.3 ? ', Mond stört' : '') + (mw.clouds != null && mw.clouds > 60 ? ', aber bewölkt' : '');
    } else {
      val = 'Nicht sichtbar';
      txt = mw.next ? 'Zentrum wieder ab ' + TZ.dateDay(mw.next.start, tz) + ' (' + TZ.time(mw.next.start, tz) + ')' : 'Das Zentrum steht hier zu tief';
    }
    h += wtile('milky', 'galaxy', 'Milchstraße', t ? '<span class="sm">' + val + '</span>' : '<span class="sm">' + val + '</span>', '', esc(txt));
  }
  /* Polarlicht */
  {
    const k = c.kp;
    if (!k) h += wtile('aurora', 'aurora', 'Polarlicht', '–', '', 'Weltraumwetter wird geladen');
    else {
      const chance = k.next72 >= k.need;
      const vis = '<div class="scale kp"><u style="left:' + Math.round(k.need / 9 * 100) + '%"></u><i style="left:' + Math.round(Math.min(9, k.next72) / 9 * 100) + '%"></i></div><div class="scale-lbl"><span>Kp 0</span><span>hier ab ' + k.need + '</span><span>9</span></div>';
      const txt = chance ? 'Chance! Bis Kp ' + k.next72.toFixed(1).replace('.', ',') + ' in 3 Tagen erwartet' : 'Ruhig. Erwartet bis Kp ' + k.next72.toFixed(1).replace('.', ',') + ' in 3 Tagen';
      h += wtile('aurora', 'aurora', 'Polarlicht', 'Kp ' + (k.now == null ? '–' : k.now.toFixed(1).replace('.', ',')), vis, esc(txt));
    }
  }
  /* Mond */
  {
    const m = c.moon, d = m.d, L = m.light;
    let txt = Astro.phaseName(L.phase);
    const rise = d.moon.rise && d.moon.rise.valueOf() > now ? d.moon.rise : null, set = d.moon.set && d.moon.set.valueOf() > now ? d.moon.set : null;
    const ev = [rise && ['Aufgang', rise], set && ['Untergang', set]].filter(Boolean).sort((a, b) => a[1] - b[1])[0];
    if (ev) txt += ' · ' + ev[0] + ' ' + TZ.time(ev[1], tz);
    else if (m.full) txt += ' · Vollmond ' + TZ.dateDay(m.full, tz);
    h += wtile('moon', 'moon', 'Mond', Math.round(L.fraction * 100) + ' %', '<div class="wt-moon">' + Icons.moon(L.phase, 40) + '</div>', esc(txt));
  }
  return '<h2>' + ic('camera') + 'Licht &amp; Bedingungen</h2><div class="tiles">' + h + '</div>';
}

/* ---------- 10-Tage-Liste (eine Zeile pro Tag) ---------- */
function dayRow(d, i, sc) {
  const ev = (k, at, s) => '<span class="dev ' + k + '">' + (s ? ring(s, 30) : '<span class="ring-ph">' + ic(k === 'rise' ? 'sunrise' : 'sunset') + '</span>') +
    '<small>' + (at ? TZ.time(at, state.tz) : '—') + '</small></span>';
  const lbl = esc(dayLabel(i, d)) + ': Aufgang ' + (d.sun.sunrise ? TZ.time(d.sun.sunrise, state.tz) : '–') + (sc.rise ? ' ' + sc.rise.label : '') +
    ', Untergang ' + (d.sun.sunset ? TZ.time(d.sun.sunset, state.tz) : '–') + (sc.set ? ' ' + sc.set.label : '') + (sc.night ? ', Sterne ' + sc.night.label : '');
  return '<button class="drow" data-day="' + d.key + '" aria-label="' + lbl + '"><span class="dn">' + esc(i < 2 ? dayLabel(i, d) : TZ.weekday(d.noon, state.tz).slice(0, 2)) +
    '<small>' + esc(TZ.dateDay(d.noon, state.tz)) + '</small></span>' +
    ev('rise', d.sun.sunrise, sc.rise) + '<span class="dstrip">' + stripSvg(d, i === 0) +
    '<span class="dmeta">' + Icons.moon(d.light.phase, 12) + (sc.night ? '<span class="stars">' + ic('sparkles') + sc.night.score + '</span>' : '') + '</span></span>' +
    ev('set', d.sun.sunset, sc.set) + '</button>';
}

/* ---------- Vorhersage ---------- */
function renderForecast() {
  const el = $('#tab-forecast');
  const todayKey = TZ.dayKey(new Date(), state.tz);
  let html = '<div class="wrap">';
  if (state.weatherError) html += '<div class="card banner">' + ic('info') + '<span>' + esc(state.weatherError) + '</span></div>';
  if (!state.weather && !state.weatherError) html += '<div class="empty"><div class="spinner"></div>Wetter wird geladen …</div>';

  const days = [];
  for (let i = 0; i < 10; i++) days.push(getDay(TZ.addDays(todayKey, i)));
  const scores = days.map(scoresFor);

  if (state.weather) {
    let best = null;
    days.forEach((d, i) => {
      for (const kind of ['rise', 'set']) {
        const sc = scores[i][kind], at = d.sun[kind === 'rise' ? 'sunrise' : 'sunset'];
        if (!at || at.valueOf() < Date.now() - 20 * MIN) continue;   /* schon vorbei */
        if (sc && (!best || sc.score > best.sc.score)) best = { sc, d, kind, i };
      }
    });
    if (best) {
      const rise = best.kind === 'rise';
      html += '<div class="hero" role="button" tabindex="0" data-day="' + best.d.key + '">' +
        '<div class="eyebrow">' + ic('camera') + 'Bestes Licht der nächsten 10 Tage</div>' +
        '<div class="title">' + esc(dayLabel(best.i, best.d)) + ', ' + esc(TZ.dateDay(best.d.noon, state.tz)) + '</div>' +
        '<div class="sub">' + ic(rise ? 'sunrise' : 'sunset') + (rise ? 'Sonnenaufgang' : 'Sonnenuntergang') + ' um ' +
        TZ.time(best.d.sun[rise ? 'sunrise' : 'sunset'], state.tz) + '</div>' +
        '<div class="lvl">' + esc(best.sc.label) + '</div>' + ring(best.sc, 64, 'lg') + '</div>';
    }
    html += '<div class="list"><button class="row" id="cmpBtn">' + tile('map', 'var(--indigo)') + '<span class="lbl">Orte vergleichen<small>' +
      (state.spots.length ? 'Wo ist das Licht am besten? ' + (cmpPlaces().length) + ' Orte' : 'Sichere Orte, um ihr Licht zu vergleichen') + '</small></span><span class="trail">' + ic('chevRight') + '</span></button></div>';
    html += hourlyCard(days, scores);
  }

  html += '<h2>' + ic('calendar') + '10-Tage-Vorhersage</h2><div class="list days10">' + days.map((d, i) => dayRow(d, i, scores[i])).join('') + '</div>';
  if (state.weather) html += '<div class="legend-dots days-legend"><span><i style="--c:' + COL.rise + '"></i>Aufgang</span><span><i style="--c:' + COL.set + '"></i>Untergang</span><span>Leiste: Bewölkung, darunter Regenrisiko</span></div>';
  html += tilesHtml(days);
  html += '<p class="note">Ringe 0–100: Mittelhohe und hohe Wolken bei freiem Horizont geben die schönsten Farben. Tiefe Wolken, Regen und starker Dunst senken den Wert. ' +
    'Antippen zeigt Details zu jedem Tag und jeder Kachel.</p>' +
    '<p class="note version">Lichtplaner v11 · Daten: Open-Meteo, CAMS, NOAA SWPC, DWD</p></div>';
  const y = el.scrollTop, hs = el.querySelector('.hscroll'), hx = hs ? hs.scrollLeft : 0;
  el.innerHTML = html;
  el.scrollTop = y;
  const hs2 = el.querySelector('.hscroll'); if (hs2) hs2.scrollLeft = hx;
}

/* ---------- Ortsvergleich: wo ist das Licht am besten? ---------- */
const cmp = { kind: null, day: 0, wx: new Map() };
const cmpKey = p => p.lat.toFixed(3) + ',' + p.lon.toFixed(3);
function cmpPlaces() {
  const list = [{ name: state.name, lat: state.lat, lon: state.lon, here: true }];
  state.spots.forEach(s => { if (!list.some(p => Math.abs(p.lat - s.lat) < 0.01 && Math.abs(p.lon - s.lon) < 0.01)) list.push(s); });
  return list;
}
function cmpWeather(p) {
  if (p.here && state.weather) return state.weather;
  const c = cmp.wx.get(cmpKey(p));
  return c && c.w ? c.w : null;
}
/* Bewertung für einen Ort: gleiche Formel wie in der Vorhersage (ohne Dunstdaten, damit alle Orte gleich behandelt werden) */
function cmpScore(p, w, dayIdx, kind) {
  const tz = w.tz || state.tz;
  const key = TZ.addDays(TZ.dayKey(new Date(), tz), dayIdx);
  const noon = new Date(TZ.startOfDay(key, tz).valueOf() + 12 * HOUR);
  const sun = Astro.sunTimes(noon, p.lat, p.lon);
  if (kind === 'night') {
    if (!sun.sunset) return null;
    const t0 = sun.sunset.valueOf() + 90 * MIN, t1 = t0 + 4 * HOUR, mid = new Date((t0 + t1) / 2);
    return { at: new Date(t0), tz, sc: Weather.nightScore(w, t0, t1, Astro.moonLight(mid).fraction, Astro.moonPosition(mid, p.lat, p.lon).altitude > 0) };
  }
  const at = sun[kind === 'rise' ? 'sunrise' : 'sunset'];
  if (!at) return null;
  const t = at.valueOf();
  return { at, tz, sc: kind === 'rise' ? Weather.lightScore(w, t - 25 * MIN, t + 45 * MIN, null) : Weather.lightScore(w, t - 45 * MIN, t + 25 * MIN, null) };
}
function cmpDefault() {
  const d = getDay(TZ.dayKey(new Date(), state.tz)).sun, now = Date.now();
  if (d.sunrise && now < d.sunrise.valueOf() - 20 * MIN) return { kind: 'rise', day: 0 };
  if (d.sunset && now < d.sunset.valueOf() - 20 * MIN) return { kind: 'set', day: 0 };
  return { kind: 'rise', day: 1 };
}
function cmpLoad() {
  cmpPlaces().forEach(p => {
    if (p.here && state.weather) return;
    const k = cmpKey(p), c = cmp.wx.get(k);
    if (c && (c.loading || (c.w && Date.now() - c.w.fetched < 3 * HOUR))) return;
    cmp.wx.set(k, { loading: true, w: c && c.w });
    Weather.fetchForecast(p.lat, p.lon)
      .then(w => { cmp.wx.set(k, { w }); })
      .catch(() => { cmp.wx.set(k, { err: true, w: c && c.w }); })
      .then(() => { if ($('#cmpSheet')) $('#sheetBody').innerHTML = compareHtml(); });
  });
}
function compareHtml() {
  const places = cmpPlaces(), todayKey = TZ.dayKey(new Date(), state.tz);
  const KIND = { rise: ['Aufgang', 'sunrise'], set: ['Untergang', 'sunset'], night: ['Sterne', 'sparkles'] };
  let h = sheetNav('Orte vergleichen', places.length + ' Orte') + '<div id="cmpSheet">' +
    '<div class="segmented">' + Object.keys(KIND).map(k => '<button data-ck="' + k + '" class="' + (cmp.kind === k ? 'on' : '') + '">' + KIND[k][0] + '</button>').join('') + '</div>' +
    '<div class="segmented">' + [0, 1, 2, 3].map(i => { const d = getDay(TZ.addDays(todayKey, i)); return '<button data-cd="' + i + '" class="' + (cmp.day === i ? 'on' : '') + '">' + esc(i < 2 ? dayLabel(i, d) : TZ.weekday(d.noon, state.tz).slice(0, 2) + ' ' + TZ.dateDay(d.noon, state.tz)) + '</button>'; }).join('') + '</div>';
  const rows = places.map((p, i) => {
    const w = cmpWeather(p), c = cmp.wx.get(cmpKey(p));
    if (!w) return { p, i, wait: !(c && c.err), err: !!(c && c.err) };
    const r = cmpScore(p, w, cmp.day, cmp.kind);
    return { p, i, r, score: r && r.sc ? r.sc.score : -1 };
  });
  const ready = rows.filter(x => x.r && x.r.sc).sort((a, b) => b.score - a.score);
  const best = ready.length > 1 && ready[0].score > 0 ? ready[0] : null;
  h += '<div class="list cmp">' + ready.concat(rows.filter(x => !(x.r && x.r.sc))).map(x => {
    const name = esc(x.p.name) + (x.p.here ? ' <span class="cmp-here">aktuell</span>' : '') + (x === best ? ' <span class="cmp-best">' + ic('starFill') + 'Bester Ort</span>' : '');
    if (!x.r || !x.r.sc) return '<div class="row">' + '<span class="ring-ph">' + (x.wait ? '<span class="spinner small"></span>' : ic('info')) + '</span><span class="lbl">' + name + '<small>' + (x.wait ? 'Lade Wetter …' : x.err ? 'Wetter nicht erreichbar' : 'Keine Daten für diesen Tag') + '</small></span></div>';
    const past = cmp.day === 0 && x.r.at.valueOf() < Date.now() - 20 * MIN;
    const why = (x.r.sc.hints && x.r.sc.hints[0]) || x.r.sc.label;
    return '<button class="row cmp-row' + (past ? ' past' : '') + '" data-cgo="' + x.i + '">' + ring(x.r.sc, 44) + '<span class="lbl">' + name +
      '<small>' + ic(KIND[cmp.kind][1]) + ' ' + (cmp.kind === 'night' ? 'ab ' : '') + TZ.time(x.r.at, x.r.tz) + (past ? ' · vorbei' : '') + ' · ' + esc(why) + '</small></span><span class="trail">' + ic('chevRight') + '</span></button>';
  }).join('') + '</div>';
  h += '<p class="note">Antippen wechselt zu diesem Ort. ' + (state.spots.length ? 'Weitere Orte sicherst du über den Ortsnamen oben → „Aktuellen Ort sichern“.' : 'Sichere über den Ortsnamen oben weitere Orte, um sie hier zu vergleichen.') +
    ' Gleiche Bewertung wie in der Vorhersage, aber ohne Dunstdaten, damit alle Orte gleich behandelt werden.</p></div>';
  return h;
}
function openCompare() {
  if (!cmp.kind) Object.assign(cmp, cmpDefault());
  openSheet(compareHtml());
  cmpLoad();
}

/* ---------- Sheet ---------- */
let sheetCloseTimer = null, lastFocus = null;
function openSheet(html) {
  const sh = $('#sheet');
  clearTimeout(sheetCloseTimer);
  $('#sheetBody').innerHTML = html;
  lastFocus = document.activeElement;
  sh.hidden = false;
  const panel = $('#sheet .panel');
  panel.scrollTop = 0;
  panel.style.transform = '';
  void panel.offsetHeight;
  sh.classList.add('open');
  const done = $('#closeSheet');
  if (done) done.focus({ preventScroll: true });
}
function closeSheet() {
  const sh = $('#sheet');
  if (sh.hidden) return;
  chartRedraw = null;
  sh.classList.remove('open', 'dragging');
  $('#sheet .panel').style.transform = '';
  clearTimeout(sheetCloseTimer);
  sheetCloseTimer = setTimeout(() => { sh.hidden = true; $('#sheetBody').innerHTML = ''; }, 420);
  if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
}
const sheetOpen = () => !$('#sheet').hidden && $('#sheet').classList.contains('open');

/* Nach unten ziehen schließt das Sheet */
(function sheetDrag() {
  const sh = $('#sheet'), panel = $('#sheet .panel');
  let y0 = null, dy = 0, t0 = 0;
  panel.addEventListener('pointerdown', e => {
    if (!e.target.closest('.sheet-nav') || e.target.closest('button')) return;
    y0 = e.clientY; dy = 0; t0 = performance.now();
    panel.setPointerCapture(e.pointerId);
    sh.classList.add('dragging');
  });
  panel.addEventListener('pointermove', e => {
    if (y0 == null) return;
    dy = Math.max(0, e.clientY - y0);
    panel.style.transform = 'translateY(' + dy + 'px)';
  });
  const end = () => {
    if (y0 == null) return;
    const v = dy / Math.max(1, performance.now() - t0);
    y0 = null;
    sh.classList.remove('dragging');
    if (dy > 120 || (dy > 30 && v > 0.6)) closeSheet();
    else panel.style.transform = '';
  };
  panel.addEventListener('pointerup', end);
  panel.addEventListener('pointercancel', end);
  let ty = null, tdy = 0, tt = 0, live = false;
  panel.addEventListener('touchstart', e => {
    ty = null;
    if (e.touches.length > 1 || e.target.closest('.sheet-nav') || panel.scrollTop > 0 || e.target.closest('input, textarea, select')) return;
    ty = e.touches[0].clientY; tdy = 0; tt = performance.now(); live = false;
  }, { passive: true });
  panel.addEventListener('touchmove', e => {
    if (ty == null) return;
    tdy = e.touches[0].clientY - ty;
    if (!live) { if (tdy < -4 || panel.scrollTop > 0) { ty = null; return; } if (tdy < 8) return; live = true; sh.classList.add('dragging'); }
    e.preventDefault();
    panel.style.transform = 'translateY(' + Math.max(0, tdy - 8) + 'px)';
  }, { passive: false });
  const tend = () => {
    if (ty == null) return; ty = null;
    if (!live) return;
    sh.classList.remove('dragging');
    const v = tdy / Math.max(1, performance.now() - tt);
    if (tdy > 130 || (tdy > 50 && v > 0.6)) closeSheet(); else panel.style.transform = '';
  };
  panel.addEventListener('touchend', tend);
  panel.addEventListener('touchcancel', tend);
})();

/* ---------- Tages-Detail ---------- */
function openDay(key) {
  const d = getDay(key);
  const sc = scoresFor(d);
  const w = state.weather;
  let html = sheetNav(TZ.dateLong(d.noon, state.tz), state.name);

  const stat = (icon, k, v) => '<div class="stat"><div class="k">' + ic(icon) + k + '</div><div class="v">' + v + '</div></div>';
  const block = (title, icon, color, time, s, extra) => {
    if (!time) return '';
    let h = '<div class="card"><div class="section-head">' + tile(icon, color) +
      '<div class="tt"><b>' + title + '</b><small>Richtung ' + azText(time, 'sun') + '</small></div>' +
      '<div class="big">' + TZ.time(time, state.tz) + '</div></div>';
    if (!s) return h + '<div class="note" style="margin:0">Keine Wetterdaten.</div></div>';
    const bar = (name, v, c) => '<div class="bar-row"><span>' + name + '</span><div class="capsule"><i style="width:' + Math.round(v) +
      '%;--c:' + c + '"></i></div><span class="v">' + Math.round(v) + ' %</span></div>';
    h += '<div class="score-row">' + ring(s, 56, 'lg') + '<div class="txt"><div class="lvl ' + s.level + '">' + esc(s.label) + '</div>' +
      '<div class="hint">' + esc(s.hints.join(' · ') || 'Keine Besonderheiten') + '</div></div></div>' +
      '<div class="bars">' + bar('Tiefe Wolken', s.s.low, 'var(--gray)') + bar('Mittlere Wolken', s.s.mid, 'var(--teal)') +
      bar('Hohe Wolken', s.s.high, 'var(--blue)') + '</div>' +
      '<div class="stats-grid">' +
      '<div class="stat"><div class="k">' + ic('drop') + 'Regen</div><div class="v">' + Math.round(s.s.pop) + ' <small>% Risiko</small></div></div>' +
      '<div class="stat"><div class="k">' + ic('eye') + 'Sicht</div><div class="v">' + (s.s.vis / 1000).toFixed(1).replace('.', ',') + ' <small>km</small></div></div>' +
      '<div class="stat"><div class="k">' + ic('wind') + 'Wind</div><div class="v">' + Math.round(s.s.wind) + ' <small>km/h · Böen ' + Math.round(s.s.gust) + '</small></div></div>' +
      '<div class="stat"><div class="k">' + ic('thermo') + 'Temperatur</div><div class="v">' + Math.round(s.s.temp) + '° <small>' + Math.round(s.s.hum) + ' % Feuchte</small></div></div>' +
      (extra || '') + '</div></div>';
    return h;
  };
  /* Zusätzlich: Nebel und Dunst am Morgen, Dunst und Lichtcharakter am Abend */
  const hazeStat = s => { const hz = s && Weather.haze(s.aod); return stat('sparkles', 'Dunst', hz ? esc(hz.label) + (s.dust > 40 ? ' <small>Saharastaub</small>' : '') : '– <small>nur 5 Tage</small>'); };
  let mx = '', ex = '';
  if (w && d.sun.sunrise && sc.rise) {
    const sr = d.sun.sunrise.valueOf(), f = Weather.fogChance(w, sr - 90 * MIN, sr + 60 * MIN);
    mx = stat('fog', 'Nebel', f ? Math.round(f.p * 100) + ' <small>% Chance</small>' : '–') + hazeStat(sc.rise);
  }
  if (w && d.sun.sunset && sc.set) {
    const lc = Weather.lightCharacter(w, d.sun.sunset.valueOf() - 90 * MIN);
    ex = hazeStat(sc.set) + stat('lightSoft', 'Licht vorher', lc && lc.key !== 'dark' ? esc(lc.label) : '–');
  }
  html += '<h2>Morgens</h2>' + block('Sonnenaufgang', 'sunrise', 'var(--orange)', d.sun.sunrise, sc.rise, mx);
  html += '<h2>Abends</h2>' + block('Sonnenuntergang', 'sunset', 'var(--red)', d.sun.sunset, sc.set, ex);
  if (w) {
    html += '<h2>Stunde für Stunde</h2><div class="card"><canvas id="hourly" style="height:168px"></canvas>' +
      '<div class="legend-dots"><span><i style="--c:#c8cdd8"></i>Wolken</span><span><i style="--c:#0A84FF"></i>Regenrisiko</span>' +
      '<span><i style="--c:' + COL.rise + '"></i>Aufgang</span><span><i style="--c:' + COL.set + '"></i>Untergang</span></div></div>';
  }
  if (sc.night) {
    html += '<h2>Nacht</h2><div class="card"><div class="score-row">' + ring(sc.night, 56, 'lg') +
      '<div class="txt"><div class="lvl ' + sc.night.level + '">Sterne: ' + esc(sc.night.label) + '</div>' +
      '<div class="hint">Bewölkung ' + Math.round(sc.night.s.total) + ' %, Mond zu ' + Math.round(d.light.fraction * 100) + ' % beleuchtet</div></div></div>';
    /* Milchstraße, Polarlicht und Tau für diese Nacht */
    const nd = getDay(TZ.addDays(key, 1)), a = d.sun.sunset.valueOf(), b = nd.sun.sunrise ? nd.sun.sunrise.valueOf() : a + 12 * HOUR;
    const mw = Astro.milkyWayWindow(a, b, state.lat, state.lon);
    const kps = state.kp ? state.kp.list.filter(r => r.t + 3 * HOUR > a && r.t < b) : [];
    const kpMax = kps.reduce((m, r) => Math.max(m, r.kp), 0);
    let dew = null;
    for (let t = a; t <= b; t += HOUR) { const f = Weather.fogAt(w, t); if (f && (dew == null || f.spread < dew)) dew = f.spread; }
    html += '<div class="night-rows">' +
      '<div class="nrow">' + ic('galaxy') + '<span>Milchstraße</span><b>' + (mw ? TZ.time(mw.start, state.tz) + '–' + TZ.time(mw.end, state.tz) : 'nicht sichtbar') + '</b></div>' +
      (kps.length ? '<div class="nrow">' + ic('aurora') + '<span>Polarlicht</span><b>' + (kpMax >= needKp() ? 'Chance (Kp ' + kpMax.toFixed(1).replace('.', ',') + ')' : 'unwahrscheinlich') + '</b></div>' : '') +
      (dew != null ? '<div class="nrow">' + ic('drop') + '<span>Objektiv beschlagen</span><b>' + (dew <= 1.5 ? 'wahrscheinlich' : dew <= 3 ? 'möglich' : 'kaum') + '</b></div>' : '') +
      '</div></div>';
  }
  html += '<button class="btn-primary" id="toSun" data-day="' + key + '">' + ic('sunHorizon') + 'In Sonne &amp; Mond ansehen</button>';
  openSheet(html);
  if (w) drawHourly($('#hourly'), d);
}

function drawHourly(canvas, d) {
  const w = state.weather, th = theme();
  const { g, w: W, h: H } = fit(canvas);
  const left = 58, top = 4, rowH = 28, gap = 4;
  const colW = (W - left) / 24;
  const rows = [['Tief', 'cloud_cover_low'], ['Mittel', 'cloud_cover_mid'], ['Hoch', 'cloud_cover_high'], ['Regen', 'precipitation_probability']];
  g.clearRect(0, 0, W, H);
  g.font = '500 12px ' + th.font;
  g.textBaseline = 'middle';
  rows.forEach((r, ri) => {
    const y = top + ri * (rowH + gap);
    g.fillStyle = th.label2;
    g.textAlign = 'left';
    g.fillText(r[0], 0, y + rowH / 2);
    for (let h = 0; h < 24; h++) {
      const ms = d.start.valueOf() + (h + 0.5) * HOUR;
      const v = (Weather.at(w, r[1], ms) || 0) / 100;
      const x = left + h * colW;
      const rad = h === 0 || h === 23 ? 6 : 0;
      g.fillStyle = th.fill;
      roundRect(g, x, y, colW - 1.5, rowH, rad); g.fill();
      g.fillStyle = ri === 3 ? 'rgba(10,132,255,' + (0.08 + v * 0.92) + ')'
        : (th.dark ? 'rgba(220,226,240,' : 'rgba(110,118,135,') + (0.04 + v * 0.9) + ')';
      roundRect(g, x, y, colW - 1.5, rowH, rad); g.fill();
    }
  });
  const bottom = top + 4 * (rowH + gap);
  g.fillStyle = th.label3;
  g.textAlign = 'center';
  g.font = '11px ' + th.font;
  for (let h = 0; h <= 21; h += 3) g.fillText(String(h), left + (h + 0.5) * colW, bottom + 9);
  const mark = (date, color) => {
    if (!date) return;
    const x = left + (date.valueOf() - d.start.valueOf()) / HOUR * colW;
    g.fillStyle = color;
    roundRect(g, x - 1, top - 2, 2, bottom - top, 1); g.fill();
  };
  mark(d.sun.sunrise, COL.rise);
  mark(d.sun.sunset, COL.set);
}

/* ---------- Kachel-Details: Verlauf über 48 Stunden und kurze Erklärung ---------- */
let chartRedraw = null;

/* Liniendiagramm mit Nacht-Schattierung. o: { t0, t1, min, max, ticks, fmt, lines:[{fn, color, fill}], bars:[{t, dur, v, color, alpha}], line:{v, color} } */
function drawChart(canvas, o) {
  if (!canvas) return;
  const th = theme(), tz = state.tz;
  const { g, w: W, h: H } = fit(canvas);
  const L = 36, R = 8, T = 8, B = 22, pw = W - L - R, ph = H - T - B;
  const X = t => L + (t - o.t0) / (o.t1 - o.t0) * pw;
  const Y = v => T + ph - (Math.max(o.min, Math.min(o.max, v)) - o.min) / (o.max - o.min) * ph;
  g.clearRect(0, 0, W, H);
  /* Dämmerung und Nacht schattieren */
  const step = 20 * MIN;
  for (let t = o.t0; t < o.t1; t += step) {
    const a = Astro.sunPosition(new Date(t + step / 2), state.lat, state.lon).altitude;
    const op = a > 0 ? 0 : a > -6 ? 0.07 : a > -12 ? 0.13 : a > -18 ? 0.19 : 0.25;
    if (!op) continue;
    g.fillStyle = (th.dark ? 'rgba(120,130,200,' : 'rgba(40,50,110,') + (th.dark ? op * 0.8 : op) + ')';
    const x0 = Math.round(X(t)), x1 = Math.round(X(Math.min(o.t1, t + step)));   /* ganze Pixel: keine dunklen Nahtstreifen */
    g.fillRect(x0, T, x1 - x0, ph);
  }
  /* Raster und Achsen */
  g.font = '11px ' + th.font;
  g.lineWidth = 1;
  g.strokeStyle = th.sep;
  g.fillStyle = th.label3;
  g.textAlign = 'right'; g.textBaseline = 'middle';
  o.ticks.forEach(v => {
    const y = Math.round(Y(v)) + 0.5;
    g.beginPath(); g.moveTo(L, y); g.lineTo(W - R, y); g.stroke();
    g.fillText(o.fmt ? o.fmt(v) : String(v), L - 6, y);
  });
  g.textBaseline = 'top';
  for (let t = Math.ceil(o.t0 / HOUR) * HOUR; t <= o.t1; t += HOUR) {
    const hr = TZ.parts(new Date(t), tz).hour;
    if (hr % (o.t1 - o.t0 > 60 * HOUR ? 12 : 6)) continue;
    const x = X(t);
    const lbl = hr === 0 ? TZ.weekday(new Date(t + HOUR), tz).slice(0, 2) : String(hr);
    g.textAlign = x < L + 10 ? 'left' : x > W - R - 10 ? 'right' : 'center';
    g.fillStyle = hr === 0 ? th.label2 : th.label3;
    g.fillText(lbl, x, T + ph + 6);
    if (hr === 0) { g.strokeStyle = th.sep; g.beginPath(); g.moveTo(Math.round(x) + 0.5, T); g.lineTo(Math.round(x) + 0.5, T + ph); g.stroke(); }
  }
  /* Balken (Kp) */
  (o.bars || []).forEach(b => {
    const x0 = Math.max(L, X(b.t)), x1 = Math.min(W - R, X(b.t + b.dur));
    if (x1 <= x0) return;
    g.globalAlpha = b.alpha == null ? 1 : b.alpha;
    g.fillStyle = b.color;
    roundRect(g, x0 + 1, Y(b.v), Math.max(1, x1 - x0 - 2), T + ph - Y(b.v), 3); g.fill();
    g.globalAlpha = 1;
  });
  /* Linien */
  const pts = (o.lines || []).map(ln => {
    const p = [];
    for (let t = o.t0; t <= o.t1; t += step) { const v = ln.fn(t); p.push(v == null || isNaN(v) ? null : [X(t), Y(v)]); }
    return p;
  });
  (o.lines || []).forEach((ln, i) => {
    const p = pts[i];
    if (ln.fill) {
      let seg = [];
      const flush = () => {
        if (seg.length > 1) {
          const grd = g.createLinearGradient(0, T, 0, T + ph);
          grd.addColorStop(0, ln.color + '55'); grd.addColorStop(1, ln.color + '05');
          g.fillStyle = grd; g.beginPath(); g.moveTo(seg[0][0], T + ph);
          seg.forEach(q => g.lineTo(q[0], q[1]));
          g.lineTo(seg[seg.length - 1][0], T + ph); g.closePath(); g.fill();
        }
        seg = [];
      };
      p.forEach(q => { if (q) seg.push(q); else flush(); });
      flush();
    }
    g.strokeStyle = ln.color; g.lineWidth = 2.2; g.lineJoin = 'round'; g.lineCap = 'round';
    if (ln.dash) g.setLineDash(ln.dash);
    g.beginPath();
    let pen = false;
    p.forEach(q => { if (!q) { pen = false; return; } if (pen) g.lineTo(q[0], q[1]); else { g.moveTo(q[0], q[1]); pen = true; } });
    g.stroke();
    g.setLineDash([]);
  });
  /* Schwelle */
  if (o.line) {
    const y = Math.round(Y(o.line.v)) + 0.5;
    g.strokeStyle = o.line.color; g.lineWidth = 1.5; g.setLineDash([5, 4]);
    g.beginPath(); g.moveTo(L, y); g.lineTo(W - R, y); g.stroke(); g.setLineDash([]);
  }
  /* Jetzt */
  const now = Date.now();
  if (now > o.t0 && now < o.t1) {
    const x = Math.round(X(now)) + 0.5;
    g.strokeStyle = th.label2; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(x, T); g.lineTo(x, T + ph); g.stroke();
    (o.lines || []).forEach(ln => {
      const v = ln.fn(now);
      if (v == null || isNaN(v)) return;
      g.fillStyle = ln.color; g.strokeStyle = th.dark ? '#000' : '#fff'; g.lineWidth = 2;
      g.beginPath(); g.arc(x, Y(v), 4.5, 0, 2 * Math.PI); g.fill(); g.stroke();
    });
  }
}

/* Gerundete Obergrenze und drei Rasterlinien */
function niceMax(v, unit) { const m = Math.max(unit, Math.ceil(v / unit) * unit); return { max: m, ticks: [0, m / 2, m] }; }

const ABOUT = {
  light: 'Direktes Sonnenlicht wirft harte, klare Schatten und sorgt für hohen Kontrast: gut für Architektur und grafische Motive. ' +
    'Ist der Himmel bedeckt, wird das Licht von den Wolken gestreut. Es kommt dann von überall, Schatten verschwinden und Farben wirken satt. ' +
    'Das ist ideal für Porträts, Wald, Wasserfälle und Details. Das Diagramm zeigt beide Anteile in Watt pro Quadratmeter.',
  cloud: 'Tiefe Wolken (unter ca. 2 km) verdecken meist den Horizont und schlucken das Licht. Mittelhohe und hohe Wolken ' +
    '(Altocumulus, Cirrus) werden dagegen noch von der Sonne angestrahlt, wenn sie schon untergegangen ist, und leuchten dann orange und rot. ' +
    'Die besten Farben gibt es meist bei 30–70 % mittelhohen oder hohen Wolken und freiem Horizont.',
  vis: 'Die Fernsicht kommt aus dem Wettermodell, der Dunst aus der Aerosol-Vorhersage des europäischen Copernicus-Dienstes (CAMS). ' +
    'Die optische Dicke (AOD) gibt an, wie stark Staub, Ruß und Feuchtigkeit das Licht schwächen. Etwas Dunst macht Sonnenuntergänge wärmer, ' +
    'viel Dunst nimmt Kontrast und Fernsicht. Saharastaub färbt den Himmel milchig und die Sonne tief orange.',
  fog: 'Nebel entsteht, wenn die Luft bis auf ihren Taupunkt abkühlt: in klaren, windstillen Nächten, vor allem in Tälern, ' +
    'an Flüssen und Seen. Die Chance wird aus dem Abstand zwischen Temperatur und Taupunkt, dem Wind und der Sichtweite geschätzt. ' +
    'Liegt die Temperatur nachts nahe am Taupunkt, beschlägt auch das Objektiv: Eine Objektivheizung oder ein Handwärmer helfen.',
  wind: 'Ab etwa 30 km/h fängt ein leichtes Stativ an zu zittern, lange Belichtungen werden unscharf. Viele kleine Drohnen kommen ' +
    'bei Böen von 35–40 km/h an ihre Grenze. Fast windstille Phasen bei Sonnenauf- und -untergang sind ideal für Spiegelungen auf Seen.',
  milky: 'Das helle Zentrum der Milchstraße liegt im Sternbild Schütze. In Mitteleuropa steht es von etwa Februar bis Oktober nachts ' +
    'über dem Horizont, im Sommer am längsten, aber immer tief im Süden. Gezeigt wird die Zeit, in der es astronomisch dunkel ist ' +
    '(Sonne mehr als 18° unter dem Horizont) und das Zentrum mindestens 10° hoch steht. In Norddeutschland kommt es kaum höher als 8°, dort reichen ein paar Grad über freiem Südhorizont. Ein heller Mond und Lichtverschmutzung stören stark.',
  aurora: 'Der Kp-Index (0–9) misst, wie stark das Erdmagnetfeld gestört ist. Je höher er ist, desto weiter südlich sind Polarlichter zu sehen. ' +
    'Die Werte kommen vom Space Weather Prediction Center der NOAA: gemessen und als Vorhersage für 3 Tage in 3-Stunden-Schritten. ' +
    'Die Kamera sieht Polarlichter oft schon, bevor das Auge sie erkennt. Schau nach Norden, weg von Stadtlicht.',
  moon: 'Der Mond hellt den Nachthimmel stark auf. Für Sterne und Milchstraße sind die Tage um Neumond am besten. ' +
    'Ein schmaler Mond kurz nach Sonnenuntergang oder vor Sonnenaufgang ist dagegen ein schönes Motiv, ' +
    'und ein aufgehender Vollmond in der Blauen Stunde lässt sich gut mit Landschaft kombinieren.'
};

function openTile(kind) {
  if (!state.weather) return;
  const todayKey = TZ.dayKey(new Date(), state.tz);
  const days = [0, 1, 2].map(i => getDay(TZ.addDays(todayKey, i)));
  const c = conditions(days), w = state.weather, tz = state.tz, now = Date.now();
  const t0 = Math.floor((now - 6 * HOUR) / HOUR) * HOUR, t1 = t0 + 48 * HOUR;
  const val = (k, t) => Weather.at(w, k, t);
  const fmtN = v => String(Math.round(v * 10) / 10).replace('.', ',');
  const leg = items => '<div class="legend-dots">' + items.map(i => '<span><i style="--c:' + i[1] + '"></i>' + i[0] + '</span>').join('') + '</div>';
  const st = (icon, k, v) => '<div class="stat"><div class="k">' + ic(icon) + k + '</div><div class="v">' + v + '</div></div>';
  let title = '', icon = '', big = '', sent = '', chart = null, legend = '', stats = '';

  if (kind === 'light') {
    const lc = c.light.lc;
    title = 'Licht'; icon = 'lightSoft';
    big = c.light.now ? lc.label : 'Nacht';
    sent = c.light.now ? (lc.text || '') : 'Gerade ist es dunkel. ' + (lc && lc.text ? 'Mittags: ' + lc.text.charAt(0).toLowerCase() + lc.text.slice(1) + '.' : '');
    let mx = 0;
    for (let t = t0; t <= t1; t += HOUR) mx = Math.max(mx, (val('direct_radiation', t) || 0), (val('diffuse_radiation', t) || 0));
    const nm = niceMax(mx, 100);
    chart = { t0, t1, min: 0, max: nm.max, ticks: nm.ticks, lines: [
      { fn: t => val('diffuse_radiation', t), color: '#64D2FF', fill: true },
      { fn: t => val('direct_radiation', t), color: '#FFD60A', fill: true }] };
    legend = leg([['Direkte Sonne', '#FFD60A'], ['Gestreutes Licht', '#64D2FF']]) + '<p class="chart-unit">Watt pro m²</p>';
    /* Nächste Phasen mit weichem bzw. hartem Licht am Tag */
    const find = key => { if (c.light.now && c.light.lc.key === key) return now; for (let t = Math.ceil(now / HOUR) * HOUR; t < now + 48 * HOUR; t += HOUR) { const x = Weather.lightCharacter(w, t); if (x && x.key === key) return t; } return null; };
    const soft = find('soft'), hard = find('hard');
    const when = t => t == null ? 'nicht in 48 h' : t === now ? 'jetzt' : (TZ.dayKey(new Date(t), tz) === todayKey ? 'heute ' : TZ.weekday(new Date(t), tz).slice(0, 2) + ' ') + TZ.time(new Date(t), tz);
    stats = st('cloud', 'Weiches Licht', when(soft)) + st('sun', 'Hartes Licht', when(hard));
  } else if (kind === 'cloud') {
    title = 'Wolken'; icon = 'cloud';
    const k = c.cloud;
    big = k.total == null ? '–' : pct(k.total);
    sent = 'Gerade: tief ' + pct(k.low || 0) + ', mittel ' + pct(k.mid || 0) + ', hoch ' + pct(k.high || 0) + '.';
    chart = { t0, t1, min: 0, max: 100, ticks: [0, 50, 100], fmt: v => v + ' %', lines: [
      { fn: t => val('cloud_cover_high', t), color: '#0A84FF' },
      { fn: t => val('cloud_cover_mid', t), color: '#40C8E0' },
      { fn: t => val('cloud_cover_low', t), color: '#8E8E93', fill: true }] };
    legend = leg([['Tief', '#8E8E93'], ['Mittel', '#40C8E0'], ['Hoch', '#0A84FF']]);
  } else if (kind === 'vis') {
    title = 'Fernsicht & Dunst'; icon = 'eye';
    const v = c.vis;
    big = v.vis == null ? '–' : fmtKm(v.vis);
    sent = v.haze ? v.haze.text + '.' : 'Aerosol-Daten sind noch nicht da.';
    if (v.dust != null && v.dust > 40) sent += ' Gerade ist Saharastaub in der Luft.';
    chart = { t0, t1, min: 0, max: 30, ticks: [0, 15, 30], fmt: v => v + ' km', lines: [
      { fn: t => { const x = val('visibility', t); return x == null ? null : x / 1000; }, color: '#30B0C7', fill: true }] };
    legend = leg([['Sichtweite', '#30B0C7']]);
    if (state.air) {
      let amax = 0, dmax = 0, dmaxT = null;
      for (let t = now; t < now + 48 * HOUR; t += HOUR) {
        amax = Math.max(amax, Weather.at(state.air, 'aod', t) || 0);
        const du = Weather.at(state.air, 'dust', t) || 0;
        if (du > dmax) { dmax = du; dmaxT = t; }
      }
      stats = st('sparkles', 'Aerosole jetzt', v.aod == null ? '–' : fmtN(v.aod) + ' <small>AOD</small>') +
        st('sparkles', 'Max. 48 h', fmtN(amax) + ' <small>' + esc(Weather.haze(amax).label) + '</small>') +
        st('globe', 'Saharastaub', dmax > 40 ? Math.round(dmax) + ' <small>µg/m³ · ' + TZ.weekday(new Date(dmaxT), tz).slice(0, 2) + '</small>' : 'kaum');
    }
  } else if (kind === 'fog') {
    title = 'Nebel & Tau'; icon = 'fog';
    const f = c.fog;
    big = f.p == null ? '–' : Math.round(f.p * 100) + ' %';
    sent = f.p == null ? 'Keine Daten.' : f.when + ' rund um den Sonnenaufgang: ' + (f.p >= 0.6 ? 'gute Chance auf Nebel.' : f.p >= 0.3 ? 'Nebel oder Dunst möglich.' : 'eher kein Nebel.');
    chart = { t0, t1, min: 0, max: 100, ticks: [0, 50, 100], fmt: v => v + ' %', lines: [
      { fn: t => { const x = Weather.fogAt(w, t); return x ? x.p * 100 : null; }, color: '#AEAEB2', fill: true }] };
    legend = leg([['Nebelchance', '#AEAEB2']]);
    const fs = Weather.fogAt(w, now);
    if (fs) stats = st('thermo', 'Taupunkt-Abstand', fmtN(fs.spread) + ' <small>°C</small>') +
      st('drop', 'Objektiv nachts', f.dew == null ? '–' : f.dew <= 1.5 ? 'beschlägt' : f.dew <= 3 ? 'evtl. feucht' : 'trocken');
  } else if (kind === 'wind') {
    title = 'Wind'; icon = 'wind';
    const k = c.wind;
    big = k.v == null ? '–' : Math.round(k.v) + ' km/h';
    sent = 'Böen bis ' + Math.round(k.g || 0) + ' km/h' + (k.dir != null ? ', Wind aus ' + Astro.compassName(k.dir) : '') + '.';
    let mx = 0;
    for (let t = t0; t <= t1; t += HOUR) mx = Math.max(mx, val('wind_gusts_10m', t) || 0);
    const nm = niceMax(Math.max(mx, 30), 20);
    chart = { t0, t1, min: 0, max: nm.max, ticks: nm.ticks, line: { v: 35, color: '#FF9F0A' }, lines: [
      { fn: t => val('wind_gusts_10m', t), color: '#BF5AF2', dash: [4, 4] },
      { fn: t => val('wind_speed_10m', t), color: '#30B0C7', fill: true }] };
    legend = leg([['Wind', '#30B0C7'], ['Böen', '#BF5AF2'], ['Grenze Drohne (ca.)', '#FF9F0A']]) + '<p class="chart-unit">km/h</p>';
    /* Ruhigste Stunde rund um Sonnenauf-/untergang in den nächsten 2 Tagen */
    const calm = [];
    days.slice(0, 2).forEach(d => [['Aufgang', d.sun.sunrise], ['Untergang', d.sun.sunset]].forEach(([n, at]) => {
      if (at && at.valueOf() > now) calm.push([n, at, val('wind_gusts_10m', at.valueOf())]);
    }));
    stats = calm.slice(0, 2).map(x => st(x[0] === 'Aufgang' ? 'sunrise' : 'sunset', x[0] + ' ' + TZ.time(x[1], tz), x[2] == null ? '–' : 'Böen ' + Math.round(x[2]) + ' <small>km/h</small>')).join('');
  } else if (kind === 'milky') {
    title = 'Milchstraße'; icon = 'galaxy';
    const m = c.mw, n = m.tonight;
    big = n ? TZ.time(n.start, tz) + '–' + TZ.time(n.end, tz) : 'Nicht sichtbar';
    sent = n ? 'Das Zentrum steht bis zu ' + Math.round(n.peak.altitude) + '° hoch im ' + Astro.compassName(n.peak.azimuth) + ' (' + TZ.time(new Date(n.peak.t), tz) + ').' +
      (n.moon > 0.3 ? ' Der Mond hellt den Himmel auf.' : ' Kein störender Mond.') + (m.clouds != null ? ' Bewölkung im Mittel ' + pct(m.clouds) + '.' : '')
      : m.next ? 'Heute Nacht nicht. Das nächste Mal ab ' + TZ.dateLong(m.next.start, tz) + ', ' + TZ.time(m.next.start, tz) + '.' : 'Von hier aus steigt das Zentrum nie hoch genug über den Horizont.';
    /* Diagramm: heute Nacht, sonst die nächste Nacht mit sichtbarem Zentrum */
    const ref = n ? n.start.valueOf() : m.next ? m.next.start.valueOf() : nightSpan(days)[0];
    const mid = Math.floor((ref - (n ? 6 : 10) * HOUR) / HOUR) * HOUR;
    const above = v => v < -20 ? null : v;
    chart = { t0: mid, t1: mid + (n ? 16 : 14) * HOUR, min: -20, max: 90, ticks: [0, 45, 90], fmt: v => v + '°', line: { v: Astro.milkyWayMinAlt(state.lat), color: '#8E8E93' }, lines: [
      { fn: t => above(Astro.moonPosition(new Date(t), state.lat, state.lon).altitude), color: '#C7C7CC', dash: [4, 4] },
      { fn: t => above(Astro.galacticCenter(new Date(t), state.lat, state.lon).altitude), color: '#BF5AF2', fill: true }] };
    legend = leg([['Zentrum der Milchstraße', '#BF5AF2'], ['Mond', '#C7C7CC']]) +
      '<p class="chart-unit">Höhe über dem Horizont' + (!n && m.next ? ' · Nacht zum ' + esc(TZ.dateDay(m.next.start, tz)) : '') + ' · Linie = nötige Höhe</p>';
    stats = st('moon', 'Mond', Math.round(c.moon.light.fraction * 100) + ' <small>% beleuchtet</small>') +
      st('newMoon', 'Neumond', esc(TZ.dateDay(c.moon.newm, tz)));
  } else if (kind === 'aurora') {
    title = 'Polarlicht'; icon = 'aurora';
    const k = c.kp;
    if (!k) { big = '–'; sent = 'Die Daten der NOAA sind gerade nicht erreichbar.'; }
    else {
      big = 'Kp ' + (k.now == null ? '–' : fmtN(k.now));
      sent = 'Hier braucht es etwa Kp ' + k.need + ', damit Polarlicht am Nordhorizont auf Fotos erscheint. ' +
        (k.next72 >= k.need ? 'In den nächsten 3 Tagen werden bis zu Kp ' + fmtN(k.next72) + ' erwartet: Es lohnt sich, nachts nach Norden zu schauen.' : 'Erwartet werden höchstens Kp ' + fmtN(k.next72) + ': wohl kein Polarlicht.');
      const a = now - 24 * HOUR, b = now + 72 * HOUR;
      const col = v => v >= 7 ? '#FF453A' : v >= 5 ? '#FF9F0A' : v >= 4 ? '#FFD60A' : '#30D158';
      chart = { t0: a, t1: b, min: 0, max: 9, ticks: [0, 3, 6, 9], line: { v: k.need, color: '#FF453A' },
        bars: state.kp.list.filter(r => r.t + 3 * HOUR > a && r.t < b).map(r => ({ t: r.t, dur: 3 * HOUR, v: Math.max(0.15, r.kp), color: col(r.kp), alpha: r.kind === 'observed' ? 1 : r.kind === 'estimated' ? 0.75 : 0.5 })) };
      legend = leg([['ruhig', '#30D158'], ['aktiv', '#FFD60A'], ['Sturm', '#FF9F0A'], ['stark', '#FF453A']]) + '<p class="chart-unit">Kräftig = gemessen, blass = Vorhersage · Linie = nötig hier</p>';
      stats = st('aurora', 'Max. 24 h', 'Kp ' + fmtN(k.next24)) + st('aurora', 'Max. 3 Tage', 'Kp ' + fmtN(k.next72)) + st('globe', 'Geomag. Breite', Math.round(Math.abs(Astro.geomagLat(state.lat, state.lon))) + '°');
    }
  } else if (kind === 'moon') {
    title = 'Mond'; icon = 'moon';
    const m = c.moon, L = m.light, d = m.d;
    big = Math.round(L.fraction * 100) + ' %';
    sent = Astro.phaseName(L.phase) + '.';
    stats = st('moonrise', 'Aufgang', TZ.time(d.moon.rise, tz)) + st('moonset', 'Untergang', TZ.time(d.moon.set, tz)) +
      st('fullMoon', 'Vollmond', esc(TZ.dateDay(m.full, tz))) + st('newMoon', 'Neumond', esc(TZ.dateDay(m.newm, tz)));
  } else return;

  let html = sheetNav(title, state.name) +
    '<div class="card tile-detail"><div class="td-head">' + ic(icon) + '<div><div class="td-big">' + big + '</div><p>' + esc(sent) + '</p></div>' +
    (kind === 'moon' ? '<div class="td-moon">' + Icons.moon(c.moon.light.phase, 72) + '</div>' : '') + '</div>' +
    (chart ? '<canvas class="dchart" id="tileChart" role="img" aria-label="Verlauf ' + esc(title) + '"></canvas>' + legend : '') + '</div>';
  if (stats) html += '<div class="stats-grid tile-stats">' + stats + '</div>';
  if (kind === 'moon') html += '<button class="btn-primary" id="tileToSun">' + ic('sunHorizon') + 'Mondbahn in Sonne &amp; Mond</button>';
  html += '<h2>Über ' + esc(title) + '</h2><div class="card about"><p>' + ABOUT[kind] + '</p></div>';
  openSheet(html);
  if (chart) {
    chartRedraw = () => drawChart($('#tileChart'), chart);
    chartRedraw();
  }
}

/* ---------- Sonne & Mond ---------- */
function buildSunSkeleton() {
  $('#tab-sun').innerHTML = '<div class="wrap">' +
    '<div class="large-title"><h1 id="sunHead"></h1><p id="sunSub"></p></div>' +
    '<div class="pos-grid" id="nowBoxes"></div>' +
    '<h2>Kompass</h2><div class="card compass-card"><canvas id="compass" aria-label="Kompass mit Sonnen- und Mondrichtung" role="img"></canvas></div>' +
    '<h2>Tagesverlauf</h2><div class="card"><canvas id="graph" aria-label="Höhe von Sonne und Mond im Tagesverlauf. Ziehen setzt die Uhrzeit." role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="1440"></canvas>' +
    '<div class="legend-dots"><span><i style="--c:' + COL.sun + '"></i>Sonne</span><span><i style="--c:#c7c7cc"></i>Mond</span><span>Ziehen setzt die Uhrzeit</span></div></div>' +
    '<h2>Sonne</h2><div class="list" id="sunTimes"></div>' +
    '<h2>Mond</h2><div class="list" id="moonCard"></div>' +
    '<div id="tipsCard"></div></div>';
  const g = $('#graph');
  const setFrom = e => {
    const r = g.getBoundingClientRect();
    state.minutes = Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * 1440);
    state.userTime = true;
    onTimeChange();
  };
  /* Maus: sofort ziehen. Finger: erst bei waagerechter Bewegung (senkrecht scrollt die Seite) oder beim Tippen */
  let drag = null;
  g.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, live: e.pointerType !== 'touch' };
    if (drag.live) { g.setPointerCapture(e.pointerId); setFrom(e); }
  });
  g.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.live) {
      const dx = Math.abs(e.clientX - drag.x0), dy = Math.abs(e.clientY - drag.y0);
      if (dy > 8 && dy > dx) { drag = null; return; }
      if (dx < 6) return;
      drag.live = true;
      try { g.setPointerCapture(e.pointerId); } catch (err) { /* schon losgelassen */ }
    }
    setFrom(e);
  });
  g.addEventListener('pointerup', e => { if (drag && !drag.live && e.pointerId === drag.id) setFrom(e); drag = null; });
  g.addEventListener('pointercancel', () => { drag = null; });
  g.addEventListener('keydown', e => {
    const step = e.shiftKey ? 60 : 5;
    const k = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step, PageDown: -60, PageUp: 60 }[e.key];
    let m = k != null ? state.minutes + k : e.key === 'Home' ? 0 : e.key === 'End' ? 1440 : null;
    if (m == null) return;
    e.preventDefault();
    state.minutes = Math.max(0, Math.min(1440, m)); state.userTime = true; onTimeChange();
  });
}

function posBox(icon, color, title, pos) {
  return '<div class="pos" style="--c:' + color + '"><div class="k">' + ic(icon) + title + '</div>' +
    '<div class="v">' + Math.round(pos.azimuth) + '° <small>' + Astro.compassName(pos.azimuth) + '</small></div>' +
    '<div class="s">Höhe ' + (pos.altitude >= 0 ? '+' : '−') + Math.abs(pos.altitude).toFixed(1).replace('.', ',') + '° · ' +
    (pos.altitude > 0 ? 'sichtbar' : 'unter Horizont') + '</div></div>';
}

function updateSunFast() {
  if (state.tab !== 'sun') return;
  const t = instant();
  const sun = Astro.sunPosition(t, state.lat, state.lon), moon = Astro.moonPosition(t, state.lat, state.lon);
  const light = Astro.moonLight(t);
  $('#nowBoxes').innerHTML = posBox('sun', 'var(--orange)', 'Sonne', sun) + posBox('moon', 'var(--indigo)', 'Mond', moon);
  drawCompass($('#compass'), sun, moon);
  drawGraph($('#graph'), sun, moon);
  $('#graph').setAttribute('aria-valuenow', state.minutes);
  $('#graph').setAttribute('aria-valuetext', $('#clock').textContent + ' Uhr');
  const mc = $('#moonCanvas');
  if (mc) drawMoon(mc, light.phase);
  const mt = $('#moonTitle');
  if (mt) {
    mt.innerHTML = '<b>' + Astro.phaseName(light.phase) + '</b><div>' + Math.round(light.fraction * 100) + ' % beleuchtet</div>' +
      '<div>' + Math.round(light.distance).toLocaleString('de-DE') + ' km entfernt' + (light.distance < 361000 ? ' · Supermond' : '') + '</div>';
  }
  $$('#sunTimes .row[data-min], #moonCard .row[data-min]').forEach(r => r.classList.toggle('active', Math.abs(+r.dataset.min - state.minutes) <= 1));
}

function timeRow(icon, color, label, text, sub, date) {
  const m = date ? Math.round(TZ.minutesOfDay(date, state.tz)) : null;
  return '<div class="row' + (m != null ? ' tap' : '') + '"' + (m != null ? ' data-min="' + m + '" role="button" tabindex="0"' : '') + '>' +
    tile(icon, color) + '<span class="lbl">' + label + '</span>' +
    '<span class="val">' + text + (sub ? '<small>' + sub + '</small>' : '') + '</span></div>';
}

function updateSunDay() {
  if (state.tab !== 'sun') return;
  const d = getDay(state.dayKey), s = d.sun, tz = state.tz;
  $('#sunHead').textContent = TZ.dateLong(d.noon, tz);
  $('#sunSub').textContent = state.name;
  const range = (a, b) => TZ.time(a, tz) + ' – ' + TZ.time(b, tz);
  let h = '';
  if (!s.sunrise && !s.sunset) h += '<div class="row">' + tile('info', 'var(--gray)') + '<span class="lbl">Polartag oder Polarnacht: Die Sonne geht heute nicht auf oder nicht unter.</span></div>';
  const ev = [];
  if (s.dawnAstro) ev.push([s.dawnAstro, timeRow('sparkles', 'var(--indigo)', 'Astronomische Dämmerung', TZ.time(s.dawnAstro, tz), '', s.dawnAstro)]);
  if (s.blueMorningStart) ev.push([s.blueMorningStart, timeRow('blueHour', 'var(--blue)', 'Blaue Stunde', range(s.blueMorningStart, s.blueMorningEnd), 'morgens', s.blueMorningStart)]);
  if (s.sunrise) ev.push([s.sunrise, timeRow('sunrise', 'var(--orange)', 'Sonnenaufgang', TZ.time(s.sunrise, tz), azText(s.sunrise, 'sun'), s.sunrise)]);
  if (s.goldenMorningStart) ev.push([s.goldenMorningStart, timeRow('goldenHour', 'var(--yellow)', 'Goldene Stunde', range(s.goldenMorningStart, s.goldenMorningEnd), 'morgens', s.goldenMorningStart)]);
  ev.push([s.solarNoon, timeRow('noon', 'var(--orange)', 'Höchststand', TZ.time(s.solarNoon, tz), azText(s.solarNoon, 'sun'), s.solarNoon)]);
  if (s.goldenEveningStart) ev.push([s.goldenEveningStart, timeRow('goldenHour', 'var(--yellow)', 'Goldene Stunde', range(s.goldenEveningStart, s.goldenEveningEnd), 'abends', s.goldenEveningStart)]);
  if (s.sunset) ev.push([s.sunset, timeRow('sunset', 'var(--red)', 'Sonnenuntergang', TZ.time(s.sunset, tz), azText(s.sunset, 'sun'), s.sunset)]);
  if (s.blueEveningStart) ev.push([s.blueEveningStart, timeRow('blueHour', 'var(--blue)', 'Blaue Stunde', range(s.blueEveningStart, s.blueEveningEnd), 'abends', s.blueEveningStart)]);
  if (s.duskAstro) ev.push([s.duskAstro, timeRow('sparkles', 'var(--indigo)', 'Astronomische Nacht', 'ab ' + TZ.time(s.duskAstro, tz), '', s.duskAstro)]);
  ev.sort((x, y) => x[0] - y[0]).forEach(e => { h += e[1]; });
  if (s.sunrise && s.sunset) {
    const m = Math.round((s.sunset - s.sunrise) / MIN);
    h += '<div class="row">' + tile('sun', 'var(--gray)') + '<span class="lbl">Tageslänge</span><span class="val">' + Math.floor(m / 60) + ' h ' + (m % 60) + ' min</span></div>';
  }
  $('#sunTimes').innerHTML = h;

  const nf = Astro.nextPhase(instant(), 0.5), nn = Astro.nextPhase(instant(), 0);
  let mh = '<div class="moonrow"><canvas id="moonCanvas" role="img" aria-label="Mondphase"></canvas><div id="moonTitle"></div></div>';
  mh += timeRow('moonrise', 'var(--teal)', 'Mondaufgang', TZ.time(d.moon.rise, tz), azText(d.moon.rise, 'moon'), d.moon.rise);
  mh += timeRow('moonset', 'var(--indigo)', 'Monduntergang', TZ.time(d.moon.set, tz), azText(d.moon.set, 'moon'), d.moon.set);
  mh += '<div class="row">' + tile('fullMoon', 'var(--gray)') + '<span class="lbl">Nächster Vollmond</span><span class="val">' + (nf ? TZ.dateTime(nf, tz) : '—') + '</span></div>';
  mh += '<div class="row">' + tile('newMoon', 'var(--gray)') + '<span class="lbl">Nächster Neumond</span><span class="val">' + (nn ? TZ.dateTime(nn, tz) : '—') + '</span></div>';
  $('#moonCard').innerHTML = mh;

  const tips = buildTips(d);
  $('#tipsCard').innerHTML = tips.length ? '<h2>' + ic('camera') + 'Foto-Hinweise</h2><div class="list"><ul class="tips">' +
    tips.map(t => '<li>' + tile(t.icon, t.color) + '<span>' + esc(t.text) + '</span></li>').join('') + '</ul></div>' : '';
  updateSunFast();
}

function buildTips(d) {
  const out = [], s = d.sun, tz = state.tz;
  if (s.goldenEveningStart && s.goldenEveningEnd) {
    const m = Math.round((s.goldenEveningEnd - s.goldenEveningStart) / MIN);
    out.push({ icon: 'goldenHour', color: 'var(--yellow)', text: 'Goldene Stunde abends von ' + TZ.time(s.goldenEveningStart, tz) + ' bis ' + TZ.time(s.goldenEveningEnd, tz) +
      ' (' + m + ' min), Sonne im ' + Astro.compassName(sunAz(s.sunset || s.goldenEveningEnd)) + '.' });
  }
  if (s.blueEveningStart) out.push({ icon: 'blueHour', color: 'var(--blue)', text: 'Blaue Stunde abends von ' + TZ.time(s.blueEveningStart, tz) + ' bis ' + TZ.time(s.blueEveningEnd, tz) + '.' });
  const full = d.light.fraction > 0.9;
  if (full && d.moon.rise && s.sunset && Math.abs(d.moon.rise - s.sunset) < HOUR) {
    out.push({ icon: 'moonrise', color: 'var(--teal)', text: 'Fast voller Mond geht um ' + TZ.time(d.moon.rise, tz) + ' auf, nahe am Sonnenuntergang (Richtung ' + azText(d.moon.rise, 'moon') + '). Ideal für große Mondmotive am Horizont.' });
  }
  if (full && d.moon.set && s.sunrise && Math.abs(d.moon.set - s.sunrise) < HOUR) {
    out.push({ icon: 'moonset', color: 'var(--indigo)', text: 'Fast voller Mond geht um ' + TZ.time(d.moon.set, tz) + ' unter, nahe am Sonnenaufgang (Richtung ' + azText(d.moon.set, 'moon') + ').' });
  }
  if (d.light.fraction < 0.25) out.push({ icon: 'sparkles', color: 'var(--purple)', text: 'Wenig Mondlicht: gute Nacht für Sterne und Milchstraße, am besten weit weg von Stadtlicht.' });
  return out;
}

function drawCompass(canvas, sun, moon) {
  const th = theme();
  const { g, w, h } = fit(canvas);
  const cx = w / 2, cy = h / 2, r = Math.min(w, h) / 2 - 24;
  const pt = (az, rad) => [cx + rad * Math.sin(az * Math.PI / 180), cy - rad * Math.cos(az * Math.PI / 180)];
  g.clearRect(0, 0, w, h);
  g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fillStyle = th.fill; g.fill();
  for (let k = 0; k < 72; k++) {
    const major = k % 18 === 0, mid = k % 6 === 0, a = k * 5;
    const p1 = pt(a, r - 2), p2 = pt(a, r - (major ? 13 : mid ? 9 : 5));
    g.beginPath(); g.moveTo(p1[0], p1[1]); g.lineTo(p2[0], p2[1]);
    g.lineWidth = major ? 2 : 1; g.lineCap = 'round';
    g.strokeStyle = major ? th.label : mid ? th.label2 : th.label3; g.stroke();
  }
  g.font = '600 14px ' + th.font; g.textAlign = 'center'; g.textBaseline = 'middle';
  [['N', 0], ['O', 90], ['S', 180], ['W', 270]].forEach(([n, a]) => {
    const p = pt(a, r + 13); g.fillStyle = n === 'N' ? th.red : th.label; g.fillText(n, p[0], p[1]);
  });
  const d = getDay(state.dayKey);
  const tick = (date, kind, color) => {
    if (!date) return;
    const az = kind === 'moon' ? moonAz(date) : sunAz(date);
    const a = pt(az, r * 0.42), b = pt(az, r - 16);
    g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]);
    g.strokeStyle = color; g.lineWidth = 2; g.lineCap = 'round'; g.setLineDash([2, 5]); g.stroke(); g.setLineDash([]);
  };
  tick(d.sun.sunrise, 'sun', COL.rise); tick(d.sun.sunset, 'sun', COL.set);
  tick(d.moon.rise, 'moon', COL.moonrise); tick(d.moon.set, 'moon', COL.moonset);
  const body = (az, alt, color, size, stroke) => {
    const p = pt(az, r - 24);
    g.globalAlpha = alt > 0 ? 1 : 0.4;
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(p[0], p[1]); g.strokeStyle = color; g.lineWidth = 2.5; g.lineCap = 'round'; g.stroke();
    g.beginPath(); g.arc(p[0], p[1], size, 0, 7); g.fillStyle = color; g.fill();
    g.lineWidth = 2; g.strokeStyle = stroke; g.stroke();
    g.globalAlpha = 1;
  };
  const moonCol = th.dark ? '#f2f2f7' : '#8e8e93';
  body(moon.azimuth, moon.altitude, moonCol, 7, th.dark ? '#1c1c1e' : '#fff');
  body(sun.azimuth, sun.altitude, th.dark ? COL.sun : '#ffb800', 10, th.dark ? '#1c1c1e' : '#fff');
  g.beginPath(); g.arc(cx, cy, 4, 0, 7); g.fillStyle = th.label; g.fill();
}

function bandColor(alt) {
  if (alt < -18) return '#0b1030';
  if (alt < -12) return '#141c4a';
  if (alt < -8) return '#243583';
  if (alt < -4) return '#3d63c6';
  if (alt < 0) return '#e48a4a';
  if (alt < 6) return '#f5b04a';
  return '#7fbdf0';
}

function drawGraph(canvas, sunNow, moonNow) {
  const th = theme();
  const { g, w, h: H } = fit(canvas);
  const h = H - 20, d = getDay(state.dayKey), minA = -40, maxA = 90;
  const x = m => m / 1440 * w;
  const y = a => (maxA - Math.max(minA, Math.min(maxA, a))) / (maxA - minA) * h;
  g.clearRect(0, 0, w, H);
  g.save();
  roundRect(g, 0, 0, w, h, 10); g.clip();
  const cw = w / 144;
  for (let k = 0; k < 144; k++) {
    g.fillStyle = bandColor((d.sunCurve[k] + d.sunCurve[k + 1]) / 2);
    g.fillRect(k * cw, 0, cw + 0.6, h);
  }
  g.setLineDash([3, 4]); g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, y(0)); g.lineTo(w, y(0)); g.stroke(); g.setLineDash([]);
  const curve = (arr, color, lw, dash) => {
    g.beginPath();
    arr.forEach((v, k) => { if (k === 0) g.moveTo(x(k * 10), y(v)); else g.lineTo(x(k * 10), y(v)); });
    g.strokeStyle = color; g.lineWidth = lw; g.lineJoin = 'round'; g.setLineDash(dash || []); g.stroke(); g.setLineDash([]);
  };
  curve(d.moonCurve, 'rgba(255,255,255,0.85)', 1.5, [4, 4]);
  curve(d.sunCurve, COL.sun, 3);
  const cx = x(state.minutes);
  g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, h); g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 2; g.stroke();
  const dot = (a, r, fill) => {
    g.beginPath(); g.arc(cx, y(a), r, 0, 7); g.fillStyle = fill; g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 1; g.stroke();
  };
  dot(moonNow.altitude, 4.5, '#ffffff');
  dot(sunNow.altitude, 6.5, COL.sun);
  g.restore();
  g.font = '11px ' + th.font; g.fillStyle = th.label3; g.textBaseline = 'middle';
  [0, 6, 12, 18, 24].forEach(hr => {
    g.textAlign = hr === 0 ? 'left' : hr === 24 ? 'right' : 'center';
    g.fillText(String(hr), x(hr * 60), H - 8);
  });
}

function drawMoon(canvas, phase) {
  const th = theme();
  const { g, w, h } = fit(canvas);
  const cx = w / 2, cy = h / 2, r = Math.min(w, h) / 2 - 3;
  g.clearRect(0, 0, w, h);
  g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fillStyle = th.dark ? '#2c2c2e' : '#3a3a3c'; g.fill();
  const waxing = phase < 0.5, k = Math.cos(2 * Math.PI * phase), side = waxing ? 1 : -1;
  g.beginPath();
  const steps = 60;
  for (let i = 0; i <= steps; i++) {
    const t = -Math.PI / 2 + Math.PI * i / steps;
    const px = cx + side * r * Math.cos(t), py = cy + r * Math.sin(t);
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  for (let i = 0; i <= steps; i++) {
    const t = Math.PI / 2 - Math.PI * i / steps;
    g.lineTo(cx + side * k * r * Math.cos(t), cy + r * Math.sin(t));
  }
  g.closePath();
  const grad = g.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
  grad.addColorStop(0, '#fffdf3'); grad.addColorStop(1, '#e2dcc6');
  g.fillStyle = grad; g.fill();
}

/* ---------- Karte ---------- */
const OFM = 'https://tiles.openfreemap.org/styles/';
const ML = 'https://unpkg.com/maplibre-gl@5.6.0/dist/maplibre-gl.';
let mlReady = null;
function loadMapLibre() {
  const js = src => new Promise((ok, fail) => { const el = document.createElement('script'); el.src = src; el.onload = ok; el.onerror = fail; document.head.appendChild(el); });
  if (!mlReady) {
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = ML + 'css'; document.head.appendChild(css);
    mlReady = js(ML + 'js').then(() => js('https://unpkg.com/@maplibre/maplibre-gl-leaflet@0.1.3/leaflet-maplibre-gl.js'));
  }
  return mlReady;
}
let map = null, rayLayer = null, pinMarker = null, spotLayer = null, tiles = {};

function initMap() {
  if (map) { map.invalidateSize(); updateMap(); return; }
  map = L.map('map', { zoomControl: false, attributionControl: true }).setView([state.lat, state.lon], 12);
  map.attributionControl.setPrefix(false);
  /* Vektorkarte im Apple-Stil (OpenFreeMap über MapLibre, kostenlos, ohne Schlüssel), hell/dunkel passend zum iPhone.
     Fällt auf OpenStreetMap-Kacheln zurück, wenn MapLibre nicht lädt (offline, kein WebGL). */
  map.createPane('basePane').style.zIndex = 150;
  const darkQ = matchMedia('(prefers-color-scheme: dark)');
  tiles.osm = L.layerGroup();
  let gl = null;
  const setBase = () => {
    tiles.osm.clearLayers();
    if (window.L && L.maplibreGL) {
      gl = L.maplibreGL({ style: OFM + (darkQ.matches ? 'dark' : 'liberty'), pane: 'basePane', interactive: false,
        attribution: '© OpenFreeMap · © OpenMapTiles · © OpenStreetMap' });
      tiles.osm.addLayer(gl);
    } else {
      tiles.osm.addLayer(L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, pane: 'basePane', attribution: '© OpenStreetMap' }));
    }
  };
  loadMapLibre().then(setBase, setBase);
  darkQ.addEventListener('change', setBase);
  tiles.sat = L.layerGroup([
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      { maxZoom: 19, pane: 'basePane', attribution: 'Esri, Maxar, Earthstar Geographics' }),
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
      { maxZoom: 19, pane: 'basePane' })
  ]);
  tiles[state.mapKind].addTo(map);
  rayLayer = L.layerGroup().addTo(map);
  spotLayer = L.layerGroup().addTo(map);
  /* Einfach tippen setzt den Ort; Doppeltippen zoomt nur (Leaflet meldet vorher zwei einzelne Klicks) */
  let tapTimer = null;
  map.on('click', e => { clearTimeout(tapTimer); tapTimer = setTimeout(() => setLocation(e.latlng.lat, e.latlng.lng), 260); });
  map.on('dblclick zoomstart movestart', () => clearTimeout(tapTimer));
  map.on('zoomend moveend', updateRays);

  const tab = $('#tab-map');
  const ctrl = document.createElement('div');
  ctrl.className = 'map-ctrl';
  ctrl.innerHTML =
    '<button id="layerBtn" aria-label="Satellitenansicht">' + ic('globe') + '</button>' +
    '<button id="radarBtn" aria-label="Regenradar" aria-pressed="false">' + ic('cloudRain') + '</button>' +
    '<button id="locBtn" aria-label="Mein Standort">' + ic('location') + '</button>';
  L.DomEvent.disableClickPropagation(ctrl);
  tab.appendChild(ctrl);
  $('#layerBtn').onclick = () => {
    tiles[state.mapKind].remove();
    state.mapKind = state.mapKind === 'osm' ? 'sat' : 'osm';
    tiles[state.mapKind].addTo(map);
    const sat = state.mapKind === 'sat';
    $('#layerBtn').innerHTML = ic(sat ? 'map' : 'globe');
    $('#layerBtn').setAttribute('aria-label', sat ? 'Kartenansicht' : 'Satellitenansicht');
  };
  $('#radarBtn').onclick = radarToggle;
  $('#locBtn').onclick = useMyLocation;

  const bar = document.createElement('div');
  bar.className = 'radarbar'; bar.hidden = true;
  bar.innerHTML = '<div class="segmented" role="tablist"><button data-k="rain" class="on" role="tab">Regen</button><button data-k="cloud" role="tab">Wolken</button></div>' +
    '<div class="line"><button class="play" aria-label="Abspielen">' + ic('play') + '</button><span class="rt">—</span>' +
    '<input type="range" class="rs slider" min="0" max="0" value="0" aria-label="Radar-Zeitpunkt"></div>' +
    '<div class="rl"></div>';
  L.DomEvent.disableClickPropagation(bar);
  L.DomEvent.disableScrollPropagation(bar);
  bar.querySelectorAll('.segmented button').forEach(b => { b.onclick = () => radarSet(b.dataset.k); });
  bar.querySelector('.play').onclick = radarPlay;
  bar.querySelector('.rs').oninput = e => { radarStop(); radarFrame(+e.target.value); };
  tab.appendChild(bar);

  const lg = document.createElement('div');
  lg.className = 'map-legend';
  lg.innerHTML = '<div><i class="dash" style="--c:' + COL.rise + '"></i>Aufgang</div><div><i class="dash" style="--c:' + COL.set + '"></i>Untergang</div>' +
    '<div><i style="--c:' + COL.sun + '"></i>Sonne jetzt</div><div><i style="--c:#8e8e93"></i>Mond jetzt</div>';
  tab.appendChild(lg);
  updateMap();
}

function mkIcon(icon, color, label, dim) {
  return L.divIcon({
    className: '', iconSize: [0, 0],
    html: '<div class="mk' + (dim ? ' dim' : '') + '" style="--c:' + color + '"><b>' + ic(icon) + '</b>' + (label ? '<span>' + label + '</span>' : '') + '</div>'
  });
}

function updateMap() {
  if (!map || state.tab !== 'map') return;
  if (pinMarker) pinMarker.remove();
  pinMarker = L.marker([state.lat, state.lon], {
    icon: L.divIcon({ className: '', html: '<div class="pinmark"></div>', iconSize: [0, 0] }), interactive: false, zIndexOffset: 1000
  }).addTo(map);
  spotLayer.clearLayers();
  state.spots.forEach(s => {
    L.circleMarker([s.lat, s.lon], { radius: 7, color: '#fff', weight: 2.5, fillColor: '#FFCC00', fillOpacity: 1 })
      .bindTooltip(esc(s.name), { direction: 'top', offset: [0, -6] })
      .on('click', e => { L.DomEvent.stop(e); setLocation(s.lat, s.lon, s.name); }).addTo(spotLayer);
  });
  updateRays();
}

function updateRays() {
  if (!map || !rayLayer || state.tab !== 'map') return;
  rayLayer.clearLayers();
  const b = map.getBounds();
  /* Länge nach der kürzeren sichtbaren Kante, damit die Symbole im Bild bleiben */
  const kmLat = (b.getNorth() - b.getSouth()) * 111;
  const kmLon = (b.getEast() - b.getWest()) * 111 * Math.cos(state.lat * Math.PI / 180);
  const km = Math.max(0.05, Math.min(kmLat * 0.6, kmLon) * 0.36);
  const d = getDay(state.dayKey), t = instant();
  const add = (az, color, dash, weight, scale, icon, label, dim) => {
    const end = Astro.destination(state.lat, state.lon, az, km * scale);
    const pts = [[state.lat, state.lon], end];
    const op = dim ? 0.45 : 1;
    L.polyline(pts, { color: '#000', weight: weight + 3, opacity: 0.25 * op, interactive: false, lineCap: 'round' }).addTo(rayLayer);
    L.polyline(pts, { color, weight, dashArray: dash, opacity: op, interactive: false, lineCap: 'round' }).addTo(rayLayer);
    L.marker(end, { icon: mkIcon(icon, color, label, dim), interactive: false }).addTo(rayLayer);
  };
  if (d.sun.sunrise) add(sunAz(d.sun.sunrise), COL.rise, '1 9', 4, 1, 'sunrise', TZ.time(d.sun.sunrise, state.tz));
  if (d.sun.sunset) add(sunAz(d.sun.sunset), COL.set, '1 9', 4, 1, 'sunset', TZ.time(d.sun.sunset, state.tz));
  if (d.moon.rise) add(moonAz(d.moon.rise), COL.moonrise, '1 7', 3, 0.82, 'moonrise', TZ.time(d.moon.rise, state.tz));
  if (d.moon.set) add(moonAz(d.moon.set), COL.moonset, '1 7', 3, 0.82, 'moonset', TZ.time(d.moon.set, state.tz));
  const sp = Astro.sunPosition(t, state.lat, state.lon), mp = Astro.moonPosition(t, state.lat, state.lon);
  add(mp.azimuth, '#8e8e93', null, 4, 0.95, 'moon', null, mp.altitude <= 0);
  add(sp.azimuth, '#FFB800', null, 5, 1.12, 'sun', null, sp.altitude <= -6);
}

/* ---------- Wolken- und Regenradar (Deutscher Wetterdienst, WMS) ---------- */
const DWD_WMS = 'https://maps.dwd.de/geoserver/dwd/wms';
const radar = { on: false, kind: 'rain', caps: null, layer: null, frames: [], idx: 0, timer: null, loaded: 0, errors: 0, warned: false };

function isoDurationMs(str) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec((str || '').trim());
  if (!m) return 0;
  return ((+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60) * 1000;
}

function parseTimes(ext, count) {
  if (!ext) return [];
  const times = [];
  ext.split(',').map(x => x.trim()).filter(Boolean).forEach(p => {
    if (p.indexOf('/') >= 0) {
      const a = p.split('/'), t0 = Date.parse(a[0]), t1 = Date.parse(a[1]), st = isoDurationMs(a[2]);
      if (!isNaN(t0) && !isNaN(t1) && st > 0) {
        const n = Math.min(count, Math.floor((t1 - t0) / st) + 1);
        for (let k = n - 1; k >= 0; k--) times.push(t1 - k * st);
      }
    } else {
      const t = Date.parse(p);
      if (!isNaN(t)) times.push(t);
    }
  });
  times.sort((x, y) => x - y);
  return times.slice(-count);
}

/* Zeitpunkte je Ebene über den kleinen Ebenen-Dienst laden (die Gesamtliste ist rund 1 MB groß und braucht oft 20 s) */
const RADAR_LAYERS = {
  rain: ['Niederschlagsradar', 'RX-Produkt', 'WX-Produkt'],
  cloud: ['Satellite_meteosat_1km_euat_rgb_day_hrv_and_night_ir108_3h', 'Satellite_worldmosaic_3km_world_ir108_3h']
};
async function loadRadarCaps(kind) {
  const c = radar.caps && radar.caps[kind];
  if (c && Date.now() - c.at < 5 * MIN) return c;
  for (const name of RADAR_LAYERS[kind]) {
    try {
      const r = await fetch('https://maps.dwd.de/geoserver/dwd/' + name + '/wms?service=WMS&version=1.3.0&request=GetCapabilities');
      if (!r.ok) continue;
      const xml = new DOMParser().parseFromString(await r.text(), 'text/xml');
      const el = Array.from(xml.getElementsByTagName('Layer')).find(l =>
        Array.from(l.children).some(k => k.localName === 'Name' && k.textContent.trim().replace(/^dwd:/, '') === name));
      if (!el) continue;
      const dim = Array.from(el.children).find(k => (k.localName === 'Dimension' || k.localName === 'Extent') && (k.getAttribute('name') || '').toLowerCase() === 'time');
      const out = { name, time: dim ? dim.textContent.trim() : null, at: Date.now() };
      radar.caps = Object.assign(radar.caps || {}, { [kind]: out });
      return out;
    } catch (e) { /* nächste Ebene probieren */ }
  }
  return { name: RADAR_LAYERS[kind][0], time: null, at: 0 };
}

function setSliderFill(el) {
  const max = +el.max || 0, min = +el.min || 0;
  el.style.setProperty('--p', (max > min ? (el.value - min) / (max - min) * 100 : 0) + '%');
}

function radarStop() {
  if (radar.timer) { clearInterval(radar.timer); radar.timer = null; }
  const b = document.querySelector('.radarbar .play');
  if (b) { b.innerHTML = ic('play'); b.setAttribute('aria-label', 'Abspielen'); }
}

function radarFrame(i) {
  radar.idx = i;
  const t = radar.frames[i];
  if (radar.layer && t) radar.layer.setParams({ time: new Date(t).toISOString().replace('.000Z', 'Z') });
  const lbl = document.querySelector('.radarbar .rt'), sl = document.querySelector('.radarbar .rs');
  if (lbl) lbl.textContent = t ? TZ.time(new Date(t), state.tz) + (t > Date.now() + 120000 ? ' · Prognose' : ' Uhr') : 'Aktuell';
  if (sl) { sl.value = i; setSliderFill(sl); }
}

async function radarSet(kind) {
  radar.kind = kind;
  radarStop();
  if (radar.layer) { radar.layer.remove(); radar.layer = null; }
  $$('.radarbar .segmented button').forEach(b => b.classList.toggle('on', b.dataset.k === kind));
  /* Sofort das aktuelle Bild zeigen; die Zeitpunkte zum Abspielen kommen nach */
  radar.frames = []; radar.loaded = 0; radar.errors = 0; radar.warned = false;
  const known = radar.caps && radar.caps[kind];
  const layer = L.tileLayer.wms(DWD_WMS, { layers: known ? known.name : RADAR_LAYERS[kind][0], format: 'image/png', transparent: true, version: '1.3.0',
    opacity: kind === 'rain' ? 0.8 : 0.65, attribution: '© DWD' });
  layer.on('tileload', () => { radar.loaded++; });
  layer.on('tileerror', () => {
    radar.errors++;
    if (radar.errors >= 8 && radar.loaded === 0 && !radar.warned) {
      radar.warned = true;
      toast('Radar nicht erreichbar');
    }
  });
  radar.layer = layer;
  layer.addTo(map);
  const sl = document.querySelector('.radarbar .rs'), play = document.querySelector('.radarbar .play');
  sl.hidden = true; play.hidden = true;
  document.querySelector('.radarbar .rt').textContent = 'Aktuell';
  document.querySelector('.radarbar .rl').textContent = kind === 'rain' ? 'Blau = leichter Regen · Gelb/Rot = starker Regen · Quelle: DWD' : 'Satellitenbild, alle 3 Stunden · Quelle: DWD';
  const cap = await loadRadarCaps(kind);
  if (!radar.on || radar.kind !== kind || radar.layer !== layer) return;
  if (cap.name !== layer.wmsParams.layers) layer.setParams({ layers: cap.name });
  radar.frames = parseTimes(cap.time, kind === 'rain' ? 12 : 8);
  sl.max = Math.max(0, radar.frames.length - 1);
  sl.hidden = radar.frames.length < 2;
  play.hidden = radar.frames.length < 2;
  radarFrame(Math.max(0, radar.frames.length - 1));
}

function radarToggle() {
  radar.on = !radar.on;
  document.querySelector('.radarbar').hidden = !radar.on;
  const btn = $('#radarBtn');
  btn.classList.toggle('on', radar.on);
  btn.setAttribute('aria-pressed', String(radar.on));
  document.body.classList.toggle('radar-on', radar.on);
  if (radar.on) radarSet(radar.kind);
  else { radarStop(); if (radar.layer) { radar.layer.remove(); radar.layer = null; } }
}

function radarPlay() {
  if (radar.timer) { radarStop(); return; }
  if (radar.frames.length < 2) return;
  const b = document.querySelector('.radarbar .play');
  b.innerHTML = ic('pause'); b.setAttribute('aria-label', 'Anhalten');
  radar.timer = setInterval(() => radarFrame((radar.idx + 1) % radar.frames.length), 650);
}

/* ---------- Ort-Dialog ---------- */
function openPlaceSheet() {
  const h = sheetNav('Ort wählen') +
    '<label class="search">' + ic('search') + '<input type="search" id="q" placeholder="Ort oder Adresse suchen" autocomplete="off" autocapitalize="off" enterkeyhint="search"></label>' +
    '<div id="results"></div>' +
    '<div class="list">' +
    '<button class="row" id="geoBtn">' + tile('location', 'var(--blue)') + '<span class="lbl">Mein Standort</span></button>' +
    '<button class="row" id="saveSpot">' + tile('starFill', 'var(--yellow)') + '<span class="lbl">Aktuellen Ort sichern<small>' + esc(state.name) + '</small></span></button>' +
    '</div><h2>Meine Orte</h2><div id="spotList"></div>' +
    '<p class="note">Tipp: In der Karte auf eine beliebige Stelle tippen, um den Ort zu setzen.</p>';
  openSheet(h);
  renderSpotList();
  let timer = null;
  $('#q').addEventListener('input', e => {
    clearTimeout(timer);
    const v = e.target.value.trim();
    if (v.length < 2) { $('#results').innerHTML = ''; return; }
    timer = setTimeout(() => searchPlace(v), 300);
  });
}

let searchSeq = 0;
async function searchPlace(q) {
  const seq = ++searchSeq;
  try {
    const r = await fetch('https://geocoding-api.open-meteo.com/v1/search?count=6&language=de&format=json&name=' + encodeURIComponent(q));
    const j = await r.json();
    if (seq !== searchSeq || !$('#results')) return;
    const list = j.results || [];
    $('#results').innerHTML = list.length ? '<div class="list plain">' + list.map((p, i) =>
      '<button class="row" data-i="' + i + '"><span class="lbl">' + esc(p.name) + '<small>' + esc([p.admin1, p.country].filter(Boolean).join(', ')) + '</small></span>' +
      '<span class="trail">' + ic('chevRight') + '</span></button>').join('') + '</div>'
      : '<p class="note" style="margin:0 4px 12px">Keine Treffer.</p>';
    $('#results').querySelectorAll('[data-i]').forEach(el => {
      el.onclick = () => {
        const p = list[+el.dataset.i];
        closeSheet();
        setLocation(p.latitude, p.longitude, p.name + (p.admin1 ? ', ' + p.admin1 : ''), true);
      };
    });
  } catch (e) {
    if ($('#results')) $('#results').innerHTML = '<p class="note" style="margin:0 4px 12px">Suche nicht erreichbar.</p>';
  }
}

function renderSpotList() {
  const el = $('#spotList');
  if (!el) return;
  el.innerHTML = state.spots.length ? '<div class="list">' + state.spots.map((s, i) =>
    '<div class="row">' + tile('pin', 'var(--orange)') +
    '<button class="lbl" data-go="' + i + '" style="text-align:left">' + esc(s.name) + '<small>' + fmtCoord(s.lat, 'N', 'S') + ', ' + fmtCoord(s.lon, 'O', 'W') + '</small></button>' +
    '<button class="iconbtn" data-del="' + i + '" aria-label="' + esc(s.name) + ' löschen">' + ic('trash') + '</button></div>').join('') + '</div>'
    : '<div class="list"><div class="row"><span class="lbl" style="color:var(--label2)">Noch keine Orte gesichert.</span></div></div>';
}

function useMyLocation() {
  if (!navigator.geolocation) { toast('Standort wird nicht unterstützt'); return; }
  toast('Standort wird gesucht …');
  navigator.geolocation.getCurrentPosition(p => {
    closeSheet();
    setLocation(p.coords.latitude, p.coords.longitude, null, true);
  }, () => toast('Standort nicht verfügbar. Bitte in den Einstellungen freigeben.'),
  { enableHighAccuracy: true, timeout: 12000 });
}

/* ---------- Zeitleiste ---------- */
function updateTimebar() {
  const d = getDay(state.dayKey);
  $('#dayInput').value = state.dayKey;
  $('#dayLabel').textContent = state.dayKey === TZ.dayKey(new Date(), state.tz) ? 'Heute' : TZ.dateShort(d.noon, state.tz);
  const sl = $('#timeSlider');
  sl.value = state.minutes;
  setSliderFill(sl);
  const hh = Math.floor(state.minutes / 60), mm = state.minutes % 60;
  $('#clock').textContent = String(Math.min(hh, 24) % 24).padStart(2, '0') + ':' + String(state.minutes === 1440 ? 0 : mm).padStart(2, '0');
  $('#nowBtn').classList.toggle('on', !state.userTime);
}

let timeRaf = 0;
function onTimeChange() {
  if (timeRaf) return;
  timeRaf = requestAnimationFrame(() => {
    timeRaf = 0;
    updateTimebar();
    updateSunFast();
    updateRays();
  });
}

function onDayChange() {
  updateTimebar();
  updateSunDay();
  updateMap();
}

/* ---------- Gesamt ---------- */
function renderAll() {
  renderHeader();
  renderForecast();
  updateTimebar();
  updateSunDay();
  updateMap();
}

function updateHeaderShade() {
  const t = $('#tab-' + state.tab);
  $('#top').classList.toggle('scrolled', state.tab !== 'map' && t.scrollTop > 4);
}

function showTab(tab) {
  state.tab = tab;
  if (tab !== 'map') radarStop();
  $$('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + tab));
  $$('#tabbar button').forEach(b => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  const withTime = tab === 'map' || tab === 'sun';
  $('#timebar').hidden = !withTime;
  document.body.classList.toggle('has-timebar', withTime);
  ['forecast', 'map', 'sun'].forEach(t => document.body.classList.toggle('tab-' + t, t === tab));
  if (tab === 'map') initMap();
  if (tab === 'sun') updateSunDay();
  if (map && tab === 'map') setTimeout(() => map.invalidateSize(), 50);
  updateHeaderShade();
}

/* ---------- Ereignisse ---------- */
document.addEventListener('click', e => {
  const t = e.target;
  if (t.closest('#closeSheet') || t.classList.contains('backdrop')) { closeSheet(); return; }
  const tb = t.closest('#tabbar button');
  if (tb) { showTab(tb.dataset.tab); return; }
  if (t.closest('#placeBtn')) { openPlaceSheet(); return; }
  if (t.closest('#cmpBtn')) { openCompare(); return; }
  const ck = t.closest('[data-ck]'), cd = t.closest('[data-cd]');
  if (ck || cd) { if (ck) cmp.kind = ck.dataset.ck; if (cd) cmp.day = +cd.dataset.cd; $('#sheetBody').innerHTML = compareHtml(); return; }
  const cg = t.closest('[data-cgo]');
  if (cg) { const p = cmpPlaces()[+cg.dataset.cgo]; closeSheet(); if (!p.here) setLocation(p.lat, p.lon, p.name, true); return; }
  if (t.closest('#refreshBtn')) { loadWeather(true); return; }
  const card = t.closest('.drow[data-day], .hero[data-day]');
  if (card) { openDay(card.dataset.day); return; }
  const wt = t.closest('.wtile[data-tile]');
  if (wt) { openTile(wt.dataset.tile); return; }
  if (t.closest('#tileToSun')) { closeSheet(); showTab('sun'); return; }
  const toSun = t.closest('#toSun');
  if (toSun) {
    state.dayKey = toSun.dataset.day; state.userTime = true;
    const s = getDay(state.dayKey).sun;
    state.minutes = Math.round(TZ.minutesOfDay(s.sunset || s.solarNoon, state.tz));
    closeSheet(); showTab('sun'); onDayChange(); return;
  }
  if (t.closest('#geoBtn')) { useMyLocation(); return; }
  if (t.closest('#saveSpot')) {
    if (state.spots.some(s => Math.abs(s.lat - state.lat) < 1e-4 && Math.abs(s.lon - state.lon) < 1e-4)) { toast('Ort ist schon gesichert'); return; }
    state.spots.push({ name: state.name, lat: state.lat, lon: state.lon });
    store.set('lp.spots', state.spots); renderSpotList(); updateMap(); toast('Ort gesichert'); return;
  }
  const go = t.closest('[data-go]');
  if (go) { const s = state.spots[+go.dataset.go]; closeSheet(); setLocation(s.lat, s.lon, s.name, true); return; }
  const del = t.closest('[data-del]');
  if (del) { state.spots.splice(+del.dataset.del, 1); store.set('lp.spots', state.spots); renderSpotList(); updateMap(); return; }
  const row = t.closest('.row[data-min]');
  if (row) { state.minutes = +row.dataset.min; state.userTime = true; onTimeChange(); }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && sheetOpen()) { closeSheet(); return; }
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"][tabindex]')) {
    e.preventDefault();
    e.target.click();
  }
});

document.addEventListener('scroll', e => { if (e.target.classList && e.target.classList.contains('tab')) updateHeaderShade(); }, { capture: true, passive: true });

$('#timeSlider').addEventListener('input', e => { state.minutes = +e.target.value; state.userTime = true; onTimeChange(); });
$('#dayInput').addEventListener('change', e => { if (e.target.value) { state.dayKey = e.target.value; state.userTime = true; onDayChange(); } });
$('#dayInput').addEventListener('click', e => { try { e.target.showPicker(); } catch (err) { /* Safari öffnet selbst */ } });
$('#dayPrev').onclick = () => { state.dayKey = TZ.addDays(state.dayKey, -1); state.userTime = true; onDayChange(); };
$('#dayNext').onclick = () => { state.dayKey = TZ.addDays(state.dayKey, 1); state.userTime = true; onDayChange(); };
$('#nowBtn').onclick = () => { setToNow(); onDayChange(); };

window.addEventListener('online', () => { if (!state.weather || state.weatherError) loadWeather(true); });

let resizeRaf = 0;
window.addEventListener('resize', () => {
  cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(() => { if (state.tab === 'sun') updateSunFast(); if (map) map.invalidateSize(); if (chartRedraw && sheetOpen()) chartRedraw(); });
});
darkMQ.addEventListener('change', () => {
  themeCache = null;
  if (chartRedraw && sheetOpen()) chartRedraw();
  updateSunFast();
  const hc = $('#hourly');
  if (hc && sheetOpen()) { const key = $('#toSun') && $('#toSun').dataset.day; if (key) drawHourly(hc, getDay(key)); }
});
setInterval(() => {
  if (state.userTime || document.hidden) return;
  const key = state.dayKey;
  setToNow();
  if (state.dayKey !== key) { renderForecast(); onDayChange(); } else onTimeChange();
}, 60000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (!state.weather || Date.now() - state.weather.fetched > HOUR) loadWeather(!!state.weather);
  if (!state.userTime) { setToNow(); onDayChange(); }
});

/* ---------- Start ---------- */
Icons.hydrate();
buildSunSkeleton();
showTab('forecast');
renderAll();
loadWeather(false);
if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* ohne Offline-Hülle weiter */ });
}

/* Neue Version: Sobald der Service Worker eine neue Fassung übernommen hat, einen Hinweis zeigen.
   Beim Zurückkehren in die App und alle 30 Minuten wird nach Updates geschaut. */
(function () {
  if (!('serviceWorker' in navigator) || location.protocol.indexOf('http') !== 0) return;
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!had || document.getElementById('updBar')) return;
    const b = document.createElement('button');
    b.id = 'updBar'; b.className = 'glass'; b.setAttribute('role', 'status');
    b.innerHTML = Icons.svg('refresh') + '<span>Neue Version verfügbar</span><b>Neu laden</b>';
    b.addEventListener('click', () => location.reload());
    document.body.appendChild(b);
  });
  const check = () => navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => { /* offline */ });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  setInterval(check, 30 * 60 * 1000);
})();
