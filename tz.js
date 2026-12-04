/* Zeitzonen-Hilfen ohne Bibliothek (Intl) */
const TZ = (() => {
  const fmtCache = {};
  function parts(date, tz) {
    const key = tz;
    if (!fmtCache[key]) {
      fmtCache[key] = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
      });
    }
    const o = {};
    for (const p of fmtCache[key].formatToParts(date)) if (p.type !== 'literal') o[p.type] = parseInt(p.value, 10);
    return o;
  }
  /* Abweichung der Zeitzone von UTC in ms am gegebenen Zeitpunkt */
  function offset(date, tz) {
    const p = parts(date, tz);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    return asUtc - Math.floor(date.valueOf() / 1000) * 1000;
  }
  /* Zeitpunkt für Jahr/Monat/Tag Uhrzeit in der Zeitzone (Monat 1–12, Tag darf überlaufen) */
  function zoned(y, m, d, h, mi, tz) {
    const guess = Date.UTC(y, m - 1, d, h || 0, mi || 0, 0);
    let t = guess - offset(new Date(guess), tz);
    t = guess - offset(new Date(t), tz);
    return new Date(t);
  }
  const dayKey = (date, tz) => {
    const p = parts(date, tz);
    return p.year + '-' + String(p.month).padStart(2, '0') + '-' + String(p.day).padStart(2, '0');
  };
  const startOfDay = (key, tz) => {
    const [y, m, d] = key.split('-').map(Number);
    return zoned(y, m, d, 0, 0, tz);
  };
  const addDays = (key, n) => {
    const [y, m, d] = key.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d + n));
    return t.getUTCFullYear() + '-' + String(t.getUTCMonth() + 1).padStart(2, '0') + '-' + String(t.getUTCDate()).padStart(2, '0');
  };
  const minutesOfDay = (date, tz) => { const p = parts(date, tz); return p.hour * 60 + p.minute + p.second / 60; };
  /* Formatierer sind teuer: pro Zeitzone und Format nur einmal anlegen */
  const fmts = {};
  const fmt = (kind, tz, opts) => {
    const k = kind + '|' + tz;
    return fmts[k] || (fmts[k] = new Intl.DateTimeFormat('de-DE', Object.assign({ timeZone: tz }, opts)));
  };
  const time = (date, tz) => date ? fmt('t', tz, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date) : '—';
  const dateLong = (date, tz) => fmt('l', tz, { weekday: 'long', day: 'numeric', month: 'long' }).format(date);
  const dateShort = (date, tz) => fmt('s', tz, { weekday: 'short', day: 'numeric', month: 'short' }).format(date);
  const dateDay = (date, tz) => fmt('d', tz, { day: 'numeric', month: 'short' }).format(date);
  const weekday = (date, tz) => fmt('w', tz, { weekday: 'long' }).format(date);
  const dateTime = (date, tz) => fmt('dt', tz, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
  return { parts, offset, zoned, dayKey, startOfDay, addDays, minutesOfDay, time, dateLong, dateShort, dateDay, weekday, dateTime };
})();
