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
  weather: null, weatherError: '', spots: store.get('lp.spots', []),
  tab: 'forecast', mapKind: 'osm'
};
const dayCache = new Map();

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
  state.weather = null; state.weatherError = '';
  dayCache.clear();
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
  if (!force && near(cached, state.lat, state.lon) && Date.now() - cached.w.fetched < 6 * HOUR) {
    applyWeather(cached.w);
    return;
  }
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
  if (s.sunrise) out.rise = Weather.lightScore(w, s.sunrise.valueOf() - 25 * MIN, s.sunrise.valueOf() + 45 * MIN);
  if (s.sunset) {
    out.set = Weather.lightScore(w, s.sunset.valueOf() - 45 * MIN, s.sunset.valueOf() + 25 * MIN);
    const t0 = s.sunset.valueOf() + 90 * MIN, t1 = t0 + 4 * HOUR;
    const mid = new Date((t0 + t1) / 2);
    const mp = Astro.moonPosition(mid, state.lat, state.lon);
    out.night = Weather.nightScore(w, t0, t1, Astro.moonLight(mid).fraction, mp.altitude > 0);
  }
  return out;
}

/* Wolken-Leiste: oben Bewölkung (blau = klar, grau = bedeckt), unten Regenrisiko, Nacht abgedunkelt */
function stripSvg(d) {
  const w = state.weather;
  if (!w) return '';
  let r = '';
  for (let h = 0; h < 24; h++) {
    const ms = d.start.valueOf() + (h + 0.5) * HOUR;
    const c = Weather.at(w, 'cloud_cover', ms);
    const p = Weather.at(w, 'precipitation_probability', ms) || 0;
    const v = c == null ? 0 : c / 100;
    const col = 'rgb(' + Math.round(58 + v * 100) + ',' + Math.round(132 + v * 30) + ',' + Math.round(222 - v * 46) + ')';
    r += '<rect x="' + h * 10 + '" y="0" width="10.2" height="22" fill="' + col + '"/>';
    r += '<rect x="' + h * 10 + '" y="24" width="10.2" height="6" fill="#0A84FF" opacity="' + (0.12 + 0.88 * p / 100).toFixed(2) + '"/>';
  }
  const x = date => date ? ((date.valueOf() - d.start.valueOf()) / HOUR * 10) : null;
  const xr = x(d.sun.sunrise), xs = x(d.sun.sunset);
  if (xr != null) r += '<rect x="0" y="0" width="' + Math.max(0, xr) + '" height="22" fill="#000" opacity="0.5"/>';
  if (xs != null) r += '<rect x="' + Math.min(240, xs) + '" y="0" width="' + Math.max(0, 240 - xs) + '" height="22" fill="#000" opacity="0.5"/>';
  if (xr != null) r += '<rect x="' + (xr - 0.8) + '" y="0" width="1.6" height="30" fill="' + COL.rise + '"/>';
  if (xs != null) r += '<rect x="' + (xs - 0.8) + '" y="0" width="1.6" height="30" fill="' + COL.set + '"/>';
  return '<svg class="strip" viewBox="0 0 240 30" preserveAspectRatio="none" aria-hidden="true">' + r + '</svg>' +
    '<div class="axis"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>';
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
  }

  html += '<h2>' + ic('calendar') + '10-Tage-Vorhersage</h2>';
  days.forEach((d, i) => {
    const sc = scores[i];
    const event = (title, icon, color, time, s) =>
      '<div class="event" style="--c:' + color + '"><div class="t">' + ic(icon) + title + '</div>' +
      '<div class="mainline"><span class="time">' + (time ? TZ.time(time, state.tz) : '—') + '</span>' + ring(s, 36) + '</div>' +
      (s ? '<div class="lvl ' + s.level + '">' + esc(s.label) + '</div><div class="hint">' + esc(s.hints.join(' · ')) + '</div>'
        : '<div class="hint">' + (state.weather ? '' : 'Wetter fehlt') + '</div>') + '</div>';
    html += '<article class="card day" role="button" tabindex="0" data-day="' + d.key + '" aria-label="' + esc(dayLabel(i, d)) + ': Details öffnen">' +
      '<div class="head"><span class="d">' + esc(dayLabel(i, d)) + '</span><span class="m">' + esc(TZ.dateDay(d.noon, state.tz)) +
      ' · ' + Icons.moon(d.light.phase, 15) + Math.round(d.light.fraction * 100) + ' %</span></div>' +
      '<div class="events">' + event('Aufgang', 'sunrise', 'var(--orange)', d.sun.sunrise, sc.rise) +
      event('Untergang', 'sunset', 'var(--red)', d.sun.sunset, sc.set) + '</div>' +
      stripSvg(d) +
      '<div class="foot"><span class="stars">' + (sc.night ? ic('sparkles') + 'Sterne ' + sc.night.score : '') + '</span>' +
      dayFacts(d) + '</div></article>';
  });
  html += '<p class="note">Bewertung 0–100: Mittelhohe und hohe Wolken bei freiem Horizont geben die schönsten Farben. Tiefe Wolken, Regen und Dunst senken den Wert. ' +
    'Die Leiste zeigt die Bewölkung pro Stunde (blau = klar, grau = bedeckt, dunkel = Nacht) und darunter das Regenrisiko.</p>' +
    '<p class="note version">Lichtplaner v8</p></div>';
  el.innerHTML = html;
}

function dayFacts(d) {
  const w = state.weather;
  if (!w) return '';
  const s = Weather.summary(w, d.start.valueOf() + 6 * HOUR, d.start.valueOf() + 20 * HOUR);
  return '<span class="stats"><span>' + ic('thermo') + Math.round(s.temp) + '°</span><span>' + ic('wind') + Math.round(s.wind) +
    ' km/h</span><span>' + ic('drop') + Math.round(s.pop) + ' %</span></span>';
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

  const block = (title, icon, color, time, s) => {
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
      '</div></div>';
    return h;
  };
  html += '<h2>Morgens</h2>' + block('Sonnenaufgang', 'sunrise', 'var(--orange)', d.sun.sunrise, sc.rise);
  html += '<h2>Abends</h2>' + block('Sonnenuntergang', 'sunset', 'var(--red)', d.sun.sunset, sc.set);
  if (w) {
    html += '<h2>Stunde für Stunde</h2><div class="card"><canvas id="hourly" style="height:168px"></canvas>' +
      '<div class="legend-dots"><span><i style="--c:#c8cdd8"></i>Wolken</span><span><i style="--c:#0A84FF"></i>Regenrisiko</span>' +
      '<span><i style="--c:' + COL.rise + '"></i>Aufgang</span><span><i style="--c:' + COL.set + '"></i>Untergang</span></div></div>';
  }
  if (sc.night) {
    html += '<h2>Nacht</h2><div class="card"><div class="score-row">' + ring(sc.night, 56, 'lg') +
      '<div class="txt"><div class="lvl ' + sc.night.level + '">Sterne: ' + esc(sc.night.label) + '</div>' +
      '<div class="hint">Bewölkung ' + Math.round(sc.night.s.total) + ' %, Mond zu ' + Math.round(d.light.fraction * 100) + ' % beleuchtet</div></div></div></div>';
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
  if (t.closest('#refreshBtn')) { loadWeather(true); return; }
  const card = t.closest('.day[data-day], .hero[data-day]');
  if (card) { openDay(card.dataset.day); return; }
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
  resizeRaf = requestAnimationFrame(() => { if (state.tab === 'sun') updateSunFast(); if (map) map.invalidateSize(); });
});
darkMQ.addEventListener('change', () => {
  themeCache = null;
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
