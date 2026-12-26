const $ = id => document.getElementById(id);
const DATA_URL = 'data/garmin.enc.json';
const HELPER = 'http://127.0.0.1:4174/sync'; // helper.py บน Mac ของเจ้าของ
let activeKey = null;

/* ---------- ถอดรหัสในเบราว์เซอร์ ---------- */
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function deriveKey(pass, box) {
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(box.salt), iterations: box.iterations },
    raw, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
}
async function open(key, box) {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(box.iv) }, key, bytes(box.ciphertext));
  activeKey = key;
  return JSON.parse(new TextDecoder().decode(plain));
}
// เก็บเฉพาะคีย์แบบ non-extractable ไม่เก็บรหัสผ่าน
function store(mode, fn) {
  return new Promise((ok, fail) => {
    const req = indexedDB.open('tide', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('keys');
    req.onerror = () => fail(req.error);
    req.onsuccess = () => {
      const db = req.result, r = fn(db.transaction('keys', mode).objectStore('keys'));
      r.onsuccess = () => { ok(r.result); db.close(); };
      r.onerror = () => { fail(r.error); db.close(); };
    };
  });
}
const savedKey = () => store('readonly', s => s.get('key')).catch(() => null);

async function boot() {
  const demo = async () => show(await (await fetch('data/demo.json')).json(), true);
  if (new URLSearchParams(location.search).has('demo')) return demo();
  const res = await fetch(DATA_URL, { cache: 'no-cache' });
  if (res.status === 404) return demo();
  if (!res.ok) throw new Error(res.status);
  const box = await res.json();
  const key = await savedKey();
  if (key) { try { return show(await open(key, box), false); } catch { /* เปลี่ยนรหัสผ่านแล้ว ให้กรอกใหม่ */ } }
  $('lock').hidden = false;
  $('pass').focus();
  $('unlock').onsubmit = async e => {
    e.preventDefault();
    const button = e.target.querySelector('button');
    button.disabled = true; $('error').textContent = '';
    try {
      const k = await deriveKey($('pass').value, box);
      const data = await open(k, box);
      if ($('remember').checked) await store('readwrite', s => s.put(k, 'key')).catch(() => {});
      $('pass').value = ''; $('lock').hidden = true;
      show(data, false);
    } catch { $('error').textContent = 'รหัสผ่านไม่ถูกต้อง'; }
    button.disabled = false;
  };
}
$('forget').onclick = async () => { await store('readwrite', s => s.clear()).catch(() => {}); location.reload(); };

/* ---------- ปุ่มอัปเดต ---------- */
$('refresh').onclick = async () => {
  const button = $('refresh'), say = t => { $('notice').textContent = t; };
  button.disabled = true; button.textContent = 'กำลังอัปเดต…';
  say('กำลังดึงข้อมูลจาก Garmin ปกติไม่ถึงหนึ่งนาที');
  try {
    let res = null;
    try { res = await fetch(HELPER, { method: 'POST', headers: { 'X-Tide': '1' } }); } catch { /* ไม่ได้อยู่บน Mac หรือ helper ไม่ทำงาน */ }
    if (res) {
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      show(await open(activeKey, body), false);
      say('อัปเดตแล้ว');
    } else {
      const before = D.syncedAt;
      const latest = await fetch(DATA_URL, { cache: 'no-cache' });
      if (!latest.ok) throw new Error('โหลดข้อมูลจากเว็บไม่สำเร็จ');
      show(await open(activeKey, await latest.json()), false);
      say((D.syncedAt === before ? 'ยังไม่มีข้อมูลใหม่บนเว็บ' : 'โหลดข้อมูลล่าสุดบนเว็บแล้ว') + ' ถ้าจะดึงจาก Garmin ให้กดจาก Mac ด้วย Chrome');
    }
  } catch (e) { say('อัปเดตไม่สำเร็จ: ' + (e.message || 'ลองรีเฟรชหน้าแล้วเปิดใหม่')); }
  button.disabled = false; button.textContent = 'อัปเดต';
};

/* ---------- รูปแบบตัวเลข ---------- */
const n0 = v => v == null ? '–' : Math.round(v).toLocaleString('en-US');
const clock = m => { m = ((Math.round(m) % 1440) + 1440) % 1440; return String(m / 60 | 0).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const hm = m => m == null ? '–' : m < 59.5 ? `${Math.round(m)} นาที` : `${Math.round(m) / 60 | 0} ชม. ${Math.round(m) % 60} นาที`;
const day = (s, o = { day: 'numeric', month: 'short' }) => new Date(s + 'T00:00').toLocaleDateString('th-TH', o);
const longDay = s => day(s, { weekday: 'short', day: 'numeric', month: 'short' });
const mean = a => { a = a.filter(v => v != null); return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; };
const KIND = { running: 'วิ่ง', treadmill_running: 'วิ่งบนลู่', trail_running: 'วิ่งเทรล', cycling: 'ปั่นจักรยาน', road_biking: 'ปั่นจักรยาน', indoor_cycling: 'ปั่นในร่ม', virtual_ride: 'ปั่นในร่ม', strength_training: 'เวทเทรนนิง', walking: 'เดิน', hiking: 'เดินป่า', lap_swimming: 'ว่ายน้ำ', open_water_swimming: 'ว่ายน้ำ', yoga: 'โยคะ', other: 'อื่น ๆ' };
const kind = t => KIND[t] || t.replaceAll('_', ' ');

/* ---------- เครื่องมือวาดกราฟ ---------- */
const S = (parent, tag, attrs = {}, text) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  parent.append(e); return e;
};
const H = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
function canvas(id, height, label) {
  const box = $(id), w = Math.max(260, box.clientWidth);
  box.replaceChildren();
  return [S(box, 'svg', { viewBox: `0 0 ${w} ${height}`, height, role: 'img', tabindex: 0, 'aria-label': label }), w];
}
function tip(x, y, title, rows) {
  const t = $('tip');
  t.replaceChildren(H('div', 't', title), ...rows.map(([v, l]) => { const r = H('div'); r.append(H('b', '', v), H('span', 't', l)); return r; }));
  t.hidden = false;
  const r = t.getBoundingClientRect();
  t.style.left = Math.max(8, Math.min(x + 14, innerWidth - r.width - 8)) + 'px';
  t.style.top = (y - r.height - 12 < 8 ? y + 18 : y - r.height - 12) + 'px';
}
/** เมาส์ นิ้ว และปุ่มลูกศร ใช้ index เดียวกัน */
function hover(svg, count, xOf, paint) {
  let at = count - 1;
  const go = (i, y) => {
    at = Math.max(0, Math.min(count - 1, i));
    const r = svg.getBoundingClientRect();
    tip(r.left + xOf(at), y ?? r.top + 30, ...paint(at));
  };
  const off = () => { $('tip').hidden = true; paint(-1); };
  svg.onpointermove = svg.onpointerdown = e => {
    const x = e.clientX - svg.getBoundingClientRect().left;
    let best = 0;
    for (let i = 1; i < count; i++) if (Math.abs(xOf(i) - x) < Math.abs(xOf(best) - x)) best = i;
    go(best, e.clientY);
  };
  svg.onpointerleave = svg.onblur = off;
  svg.onfocus = () => { if (svg.matches(':focus-visible')) go(at); };
  svg.onkeydown = e => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); go(at + d); } if (e.key === 'Escape') off(); };
}
const step = (max, n = 3) => { const raw = max / n, p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 5, 10].find(k => k * p >= raw) * p; };
const topBar = (x, y, w, h) => { const r = Math.min(4, w / 2, h); return `M${x},${y + h}V${y + r}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}V${y + h}z`; };
const line = pts => { let d = '', pen = false; for (const [x, y] of pts) { if (y == null) { pen = false; continue; } d += `${pen ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`; pen = true; } return d; };
function dates(svg, days, xOf, y) {
  const width = xOf(days.length - 1) - xOf(0), every = Math.ceil(days.length / Math.max(2, Math.min(6, Math.floor(width / 72))));
  for (let i = days.length - 1; i >= 0; i -= every) S(svg, 'text', { x: xOf(i), y, 'text-anchor': i === days.length - 1 && days.length > 20 ? 'end' : 'middle' }, day(days[i].date));
}

/* ---------- กราฟวันนี้ ---------- */
function drawTide(D) {
  const { battery, hr, date } = D.today, sleep = D.days.at(-1).sleep;
  const acts = D.activities.filter(a => a.date === date);
  const [svg, w] = canvas('tide', 330, 'Body Battery และชีพจรตลอดวัน');
  const L = 30, R = w - 8, top = 34, base = 206, hTop = 238, hBase = 296;
  const x = m => L + Math.max(0, Math.min(1440, m)) / 1440 * (R - L), y = v => base - v / 100 * (base - top);
  for (const v of [0, 50, 100]) { S(svg, 'line', { class: 'grid', x1: L, x2: R, y1: y(v), y2: y(v) }); S(svg, 'text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, v); }
  for (let h = 0; h <= 24; h += w < 520 ? 6 : 3) S(svg, 'text', { x: x(h * 60), y: 318, 'text-anchor': h === 24 ? 'end' : 'middle' }, String(h).padStart(2, '0'));
  const lane = (a, b, c) => S(svg, 'rect', { x: x(a), y: 10, width: Math.max(4, x(b) - x(a)), height: 10, rx: 4, fill: `var(--${c})` });
  if (sleep) lane(sleep.start, sleep.end, 'sleep');
  acts.forEach(a => lane(a.start, a.start + a.minutes, 'effort'));
  if (battery.length) {
    const d = line(battery.map(([m, v]) => [x(m), y(v)])), last = battery.at(-1);
    S(svg, 'path', { d: `${d}L${x(last[0])},${base}L${x(battery[0][0])},${base}z`, fill: 'var(--energy)', opacity: .22 });
    S(svg, 'path', { d, fill: 'none', stroke: 'var(--energy)', 'stroke-width': 2, 'stroke-linejoin': 'round' });
    S(svg, 'circle', { cx: x(last[0]), cy: y(last[1]), r: 5, fill: 'var(--energy)', stroke: 'var(--surface)', 'stroke-width': 2 });
  }
  if (hr.length) {
    const hi = Math.max(...hr.map(p => p[1])), lo = Math.min(...hr.map(p => p[1]));
    const hy = v => hBase - (v - lo) / (hi - lo || 1) * (hBase - hTop);
    S(svg, 'text', { x: L, y: hTop - 8 }, `ชีพจร ${lo}–${hi} ครั้งต่อนาที`);
    S(svg, 'path', { d: line(hr.map(([m, v]) => [x(m), hy(v)])), fill: 'none', stroke: 'var(--ink-2)', 'stroke-width': 1.5, 'stroke-linejoin': 'round' });
  }
  const main = battery.length ? battery : hr;
  if (!main.length) return S(svg, 'text', { x: w / 2, y: 120, 'text-anchor': 'middle' }, 'วันนี้ยังไม่มีข้อมูลจากนาฬิกา');
  const cross = S(svg, 'line', { class: 'cross', y1: 6, y2: hBase, visibility: 'hidden' });
  hover(svg, main.length, i => x(main[i][0]), i => {
    cross.setAttribute('visibility', i < 0 ? 'hidden' : 'visible');
    if (i < 0) return;
    const m = main[i][0]; cross.setAttribute('x1', x(m)); cross.setAttribute('x2', x(m));
    const rows = [];
    if (battery.length) rows.push([battery[i][1], 'Body Battery']);
    const h = hr.reduce((b, p) => !b || Math.abs(p[0] - m) < Math.abs(b[0] - m) ? p : b, null);
    if (h && Math.abs(h[0] - m) < 15) rows.push([h[1], 'ครั้งต่อนาที']);
    if (sleep && m >= sleep.start && m < sleep.end) rows.push(['นอน', '']);
    acts.filter(a => m >= a.start && m < a.start + a.minutes).forEach(a => rows.push([kind(a.type), '']));
    return [clock(m), rows];
  });
}
function story(D) {
  const b = D.today.battery, s = D.days.at(-1).sleep;
  $('level').textContent = b.length ? b.at(-1)[1] : '–';
  if (!b.length) { $('story').textContent = 'วันนี้ยังไม่มีค่า ลอง sync นาฬิกาแล้วดึงข้อมูลใหม่'; return; }
  const peak = b.reduce((p, q) => q[1] >= p[1] ? q : p), used = peak[1] - b.at(-1)[1];
  $('story').textContent = `วันนี้ขึ้นสูงสุด ${peak[1]} ตอน ${clock(peak[0])}` + (used > 0 ? ` ลดลงมาแล้ว ${used}` : '') + (s ? ` หลังนอน ${hm(s.total)}` : '');
}

/* ---------- กราฟตามช่วงเวลา ---------- */
function drawNights(days) {
  const has = days.filter(d => d.sleep);
  const [svg, w] = canvas('nights', 260, 'ช่วงเวลาเข้านอนถึงตื่นของแต่ละคืน');
  if (!has.length) { $('sleepNote').textContent = 'ไม่มีข้อมูลการนอนในช่วงนี้'; $('stages').replaceChildren(); return; }
  $('sleepNote').textContent = `โดยเฉลี่ยเข้านอน ${clock(mean(has.map(d => d.sleep.start)))} ตื่น ${clock(mean(has.map(d => d.sleep.end)))}`;
  const lo = Math.floor(Math.min(...has.map(d => d.sleep.start)) / 120) * 120, hi = Math.ceil(Math.max(...has.map(d => d.sleep.end)) / 120) * 120;
  const L = 44, R = w - 4, T = 10, B = 226, band = (R - L) / days.length, bw = Math.min(20, Math.max(2, band - 2));
  const x = i => L + band * (i + .5), y = m => T + (m - lo) / (hi - lo) * (B - T);
  const gap = hi - lo > 960 ? 240 : 120;
  for (let m = lo; m <= hi; m += gap) { S(svg, 'line', { class: 'grid', x1: L, x2: R, y1: y(m), y2: y(m) }); S(svg, 'text', { x: L - 8, y: y(m) + 4, 'text-anchor': 'end' }, clock(m)); }
  const bars = days.map((d, i) => d.sleep && S(svg, 'rect', { class: 'bar', x: x(i) - bw / 2, width: bw, y: y(d.sleep.start), height: Math.max(2, y(d.sleep.end) - y(d.sleep.start)), rx: Math.min(4, bw / 2), fill: 'var(--sleep)' }));
  dates(svg, days, x, 250);
  hover(svg, days.length, x, i => {
    bars.forEach((b, j) => b?.classList.toggle('on', i === j));
    if (i < 0) return;
    const s = days[i].sleep;
    return [longDay(days[i].date), s ? [[hm(s.total), 'เวลาหลับ'], [`${clock(s.start)}–${clock(s.end)}`, ''], ...(s.score ? [[s.score, 'คะแนนการนอน']] : [])] : [['ไม่มีข้อมูล', '']]];
  });

  const parts = [['หลับลึก', 'deep'], ['REM', 'rem'], ['หลับตื้น', 'light'], ['ตื่น', 'awake']].map(([l, k], i) => [l, mean(has.map(d => d.sleep[k])), i + 1]);
  const total = parts.reduce((s, p) => s + p[1], 0) || 1, bar = H('div', 'stagebar'), leg = H('div', 'legend');
  bar.setAttribute('role', 'img');
  bar.setAttribute('aria-label', parts.map(p => `${p[0]} ${hm(p[1])}`).join(', '));
  for (const [label, v, i] of parts) {
    const share = v / total, seg = H('span', '', share > .09 ? Math.round(share * 100) + '%' : '');
    seg.style.cssText = `flex:${share} 1 0;background:var(--s${i});color:var(--on-s${i < 3 ? 12 : 34})` + (share > .09 ? '' : ';padding:0');
    seg.onpointermove = e => tip(e.clientX, e.clientY, 'เฉลี่ยต่อคืน', [[hm(v), label]]);
    seg.onpointerleave = () => { $('tip').hidden = true; };
    bar.append(seg);
    const k = H('span', 'k', `${label} ${hm(v)}`); k.style.setProperty('--c', `var(--s${i})`); leg.append(k);
  }
  $('stages').replaceChildren(bar, leg);
}
function drawLine(id, days, key, name, unit) {
  const [svg, w] = canvas(id, 200, name), vals = days.map(d => d[key]), ok = vals.filter(v => v != null);
  if (!ok.length) return S(svg, 'text', { x: w / 2, y: 90, 'text-anchor': 'middle' }, 'ไม่มีข้อมูลในช่วงนี้');
  const st = Math.max(2, step(Math.max(...ok) - Math.min(...ok) || 6)), lo = Math.floor(Math.min(...ok) / st) * st, hi = Math.max(lo + st, Math.ceil(Math.max(...ok) / st) * st);
  const L = 32, R = w - 34, T = 12, B = 166, x = i => L + (days.length > 1 ? i / (days.length - 1) : 1) * (R - L), y = v => B - (v - lo) / (hi - lo) * (B - T);
  for (let v = lo; v <= hi; v += st) { S(svg, 'line', { class: 'grid', x1: L, x2: R, y1: y(v), y2: y(v) }); S(svg, 'text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, v); }
  S(svg, 'path', { d: line(vals.map((v, i) => [x(i), v == null ? null : y(v)])), fill: 'none', stroke: 'var(--energy)', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
  const last = vals.findLastIndex(v => v != null), dot = { r: 5, fill: 'var(--energy)', stroke: 'var(--surface)', 'stroke-width': 2 };
  S(svg, 'circle', { ...dot, cx: x(last), cy: y(vals[last]) });
  S(svg, 'text', { class: 'end', x: x(last) + 9, y: y(vals[last]) + 5 }, n0(vals[last]));
  dates(svg, days, x, 190);
  const cross = S(svg, 'line', { class: 'cross', y1: T, y2: B, visibility: 'hidden' });
  hover(svg, days.length, x, i => {
    cross.setAttribute('visibility', i < 0 ? 'hidden' : 'visible');
    if (i < 0) return;
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i));
    return [longDay(days[i].date), [[n0(vals[i]), vals[i] == null ? 'ไม่มีข้อมูล' : unit]]];
  });
}
function drawBars(id, days, vals, name, unit, goal) {
  const [svg, w] = canvas(id, 200, name), max = Math.max(goal || 0, ...vals.map(v => v || 0)) || 1;
  const st = step(max), hi = Math.ceil(max / st) * st, L = 44, R = w - 4, T = 12, B = 166, band = (R - L) / days.length, bw = Math.min(24, Math.max(1.5, band - 2));
  const x = i => L + band * (i + .5), y = v => B - v / hi * (B - T);
  for (let v = 0; v <= hi; v += st) { S(svg, 'line', { class: 'grid', x1: L, x2: R, y1: y(v), y2: y(v) }); S(svg, 'text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, hi >= 10000 && v ? v / 1000 + 'K' : v); }
  const bars = vals.map((v, i) => v ? S(svg, 'path', { class: 'bar', d: topBar(x(i) - bw / 2, y(v), bw, B - y(v)), fill: 'var(--effort)' }) : null);
  if (goal) S(svg, 'line', { class: 'goal', x1: L, x2: R, y1: y(goal), y2: y(goal) });
  dates(svg, days, x, 190);
  hover(svg, days.length, x, i => {
    bars.forEach((b, j) => b?.classList.toggle('on', i === j));
    if (i < 0) return;
    return [longDay(days[i].date), [[n0(vals[i]), vals[i] == null ? 'ไม่มีข้อมูล' : unit], ...(goal && days[i].stepGoal ? [[n0(days[i].stepGoal), 'เป้าหมาย']] : [])]];
  });
}
function table(id, head, rows, left = 1) {
  const t = H('table'), tr = (cells, tag) => { const r = H('tr'); cells.forEach((c, i) => r.append(H(tag, i < left ? 'l' : '', c))); return r; };
  const th = H('thead'), tb = H('tbody');
  th.append(tr(head, 'th')); rows.forEach(r => tb.append(tr(r, 'td'))); t.append(th, tb);
  $(id).replaceChildren(rows.length ? t : H('p', 'note', 'ไม่มีกิจกรรมในช่วงนี้'));
}
function drawStats(D, days, prev) {
  const vo2 = D.activities.filter(a => a.vo2max && a.date <= days.at(-1).date).at(-1);
  const tile = (label, get, fmt, unit, dfmt = n0) => {
    const v = mean(days.map(get)), p = prev.some(d => get(d) != null) ? mean(prev.map(get)) : null, d = H('div');
    const val = H('dd', 'v', fmt(v)); if (unit) val.append(' ', H('small', '', unit));
    d.append(H('dt', '', label), val);
    if (v != null && p != null) { const x = Math.round(v) - Math.round(p); d.append(H('dd', 'd', x ? `${x > 0 ? 'เพิ่มขึ้น' : 'ลดลง'} ${dfmt(Math.abs(x))} เทียบกับ ${days.length} วันก่อนหน้า` : `เท่ากับ ${days.length} วันก่อนหน้า`)); }
    return d;
  };
  const tiles = [tile('นอนต่อคืน', d => d.sleep?.total, hm, '', hm), tile('HRV', d => d.hrv, n0, 'ms'), tile('ชีพจรขณะพัก', d => d.rhr, n0, 'bpm'), tile('ก้าวต่อวัน', d => d.steps, n0)];
  if (vo2) { const d = H('div'); d.append(H('dt', '', 'VO₂ max ล่าสุด'), H('dd', 'v', n0(vo2.vo2max)), H('dd', 'd', `วัดเมื่อ ${day(vo2.date)}`)); tiles.push(d); }
  $('stats').replaceChildren(...tiles);
}

let D, range = 28;
function render() {
  const days = D.days.slice(-range), prev = D.days.slice(-2 * range, -range), acts = D.activities.filter(a => a.date >= days[0].date);
  document.querySelectorAll('[data-range]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.range === range));
  $('span').textContent = `${day(days[0].date)} – ${day(days.at(-1).date, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  const minutes = days.map(d => acts.filter(a => a.date === d.date).reduce((s, a) => s + a.minutes, 0));
  drawTide(D); drawStats(D, days, prev.length === range ? prev : []); drawNights(days);
  drawLine('hrv', days, 'hrv', 'HRV ระหว่างนอน', 'ms'); drawLine('rhr', days, 'rhr', 'ชีพจรขณะพัก', 'ครั้งต่อนาที');
  const goal = days.findLast(d => d.stepGoal)?.stepGoal;
  document.querySelector('#steps').previousElementSibling.textContent = goal ? `ก้าวต่อวัน เส้นประคือเป้าหมายล่าสุด ${n0(goal)}` : 'ก้าวต่อวัน';
  drawBars('steps', days, days.map(d => d.steps), 'ก้าวต่อวัน', 'ก้าว', goal);
  drawBars('train', days, minutes, 'นาทีออกกำลังกายต่อวัน', 'นาที');
  table('activities', ['วันที่', 'ประเภท', 'เวลา', 'ระยะ (กม.)', 'ชีพจรเฉลี่ย', 'แคลอรี', 'Training load'],
    acts.slice().reverse().map(a => [longDay(a.date), kind(a.type), hm(a.minutes), a.km ? a.km.toFixed(1) : '–', n0(a.hr), n0(a.kcal), n0(a.load)]), 2);
  table('daily', ['วันที่', 'ก้าว', 'ออกกำลัง (นาที)', 'หลับ', 'เข้านอน', 'ตื่น', 'คะแนนนอน', 'HRV', 'ชีพจรพัก', 'Body Battery', 'ความเครียด'],
    days.map((d, i) => [longDay(d.date), n0(d.steps), n0(minutes[i]), hm(d.sleep?.total), d.sleep ? clock(d.sleep.start) : '–', d.sleep ? clock(d.sleep.end) : '–', n0(d.sleep?.score), n0(d.hrv), n0(d.rhr), d.bbHigh == null ? '–' : `${d.bbLow}–${d.bbHigh}`, n0(d.stress)]).reverse());
}
function show(data, demo) {
  D = data; $('app').hidden = false; $('forget').hidden = $('refresh').hidden = demo;
  $('synced').textContent = demo ? 'ข้อมูลสมมติ ไม่ใช่ของคนจริง' : 'อัปเดต ' + new Date(D.syncedAt).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  story(D); render();
}
document.querySelectorAll('[data-range]').forEach(b => { b.onclick = () => { range = +b.dataset.range; render(); }; });
let lastWidth = innerWidth;
addEventListener('resize', () => { if (D && innerWidth !== lastWidth) { lastWidth = innerWidth; render(); } });
boot().catch(() => document.body.prepend(H('p', 'wrap', 'โหลดข้อมูลไม่สำเร็จ ลองรีเฟรชหน้าอีกครั้ง')));
