// Saggis Dashboard – läuft komplett im Browser. Daten kommen verschlüsselt (daten.enc.js), Eigenes liegt im Browser (localStorage)
// und geht über den Helfer am Desktop-PC (127.0.0.1:8791) nach Saggis Time, sobald der erreichbar ist.
'use strict';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const LS = {
  get: (k, d) => { try { const v = localStorage.getItem('sd_' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => localStorage.setItem('sd_' + k, JSON.stringify(v)),
};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const zz = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${zz(d.getMonth() + 1)}-${zz(d.getDate())}`;
const hhmm = d => `${zz(d.getHours())}:${zz(d.getMinutes())}`;
const minVon = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const alsDatum = s => new Date(s.length === 10 ? s + 'T00:00:00' : s);
const TAGE = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'], TAGE_LANG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const dauerText = m => m >= 60 ? `${Math.floor(m / 60)}:${zz(Math.round(m % 60))} h` : `${Math.round(m)} min`;

let D = null;          // entschlüsselte Daten
let helferAn = false;

// ---------- Entsperren ----------
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const zuB64 = a => btoa(String.fromCharCode(...new Uint8Array(a)));

async function holeVerschluesselt() {
  const t = await (await fetch('daten.enc.js?t=' + Date.now(), { cache: 'no-store' })).text();
  return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
}
async function schluesselAus(pw, enc) {
  const basis = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64(enc.salt), iterations: enc.iter, hash: 'SHA-256' }, basis, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
}
async function entschluesseln(key, enc) {
  const roh = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(enc.iv) }, key, b64(enc.data));
  return JSON.parse(new TextDecoder().decode(roh));
}
async function gemerkterSchluessel(enc) {
  const g = LS.get('key', null);
  if (!g || g.salt !== enc.salt) return null;
  return crypto.subtle.importKey('raw', b64(g.k), 'AES-GCM', true, ['decrypt']);
}
async function laden(pw) {
  const enc = await holeVerschluesselt();
  let key = pw ? await schluesselAus(pw, enc) : await gemerkterSchluessel(enc);
  if (!key) return false;
  D = await entschluesseln(key, enc);
  if (pw && $('#merken').checked) LS.set('key', { salt: enc.salt, k: zuB64(await crypto.subtle.exportKey('raw', key)) });
  window._key = key;
  return true;
}
async function neuLaden() {
  try {
    const enc = await holeVerschluesselt();
    D = await entschluesseln(window._key || await gemerkterSchluessel(enc), enc);
    alles();
  } catch (e) { console.warn('Neu laden', e); }
}
$('#sperrform').addEventListener('submit', async e => {
  e.preventDefault(); $('#sperrfehler').textContent = 'Entschlüssele …';
  try { if (await laden($('#pw').value)) return start(); } catch (x) { console.warn(x); }
  $('#sperrfehler').textContent = 'Das Passwort stimmt nicht.';
});
$('#sperrknopf').onclick = () => { localStorage.removeItem('sd_key'); location.reload(); };
(async () => { try { if (await laden(null)) start(); } catch { localStorage.removeItem('sd_key'); } })();

function start() {
  $('#sperre').hidden = true; $('#app').hidden = false;
  if (!LS.get('cds', null)) LS.set('cds', [
    { id: 'ava', name: 'Zeit mit Ava', art: 'woche', wtag: 3, zeit: '15:30' },
    { id: 'xmas', name: 'Heiligabend', art: 'einmal', datum: '2026-12-24', zeit: '00:00' },
    { id: 'sil', name: 'Silvester', art: 'einmal', datum: '2026-12-31', zeit: '23:59' },
  ]);
  alles(); takt(); setInterval(takt, 1000);
  helferPruefen(); setInterval(helferPruefen, 60000);
  setInterval(neuLaden, 10 * 60000);
}

// ---------- Helfer am PC ----------
async function api(pfad, body, warten = 6000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), warten);
  try {
    const r = await fetch(D.helfer.url + pfad, { method: body ? 'POST' : 'GET', signal: c.signal, headers: { 'X-Token': D.helfer.token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json(); if (!r.ok) throw new Error(j.fehler || 'Fehler'); return j;
  } finally { clearTimeout(t); }
}
async function helferPruefen() {
  try { await api('/ping', null, 2500); helferAn = true; } catch { helferAn = false; }
  $('#helferpunkt').classList.toggle('an', helferAn);
  $('#helferpunkt').title = helferAn ? 'Helfer am PC verbunden – Knöpfe und Buchungen gehen direkt nach Saggis Time' : 'Helfer am PC nicht erreichbar – Eingaben werden hier gemerkt und später übertragen';
  if (helferAn) { await abgleichen(); liveHeute(); }
}
function melden(t, fehler) {
  const m = $('#meldung'); m.textContent = t; m.hidden = false; m.classList.toggle('fehler', !!fehler);
  clearTimeout(melden.t); melden.t = setTimeout(() => m.hidden = true, 9000);
}
$$('[data-knopf]').forEach(b => b.onclick = async () => {
  if (!helferAn) return melden('Diese Knöpfe gehen nur, wenn der Desktop-PC an ist (Helfer „Saggis Dashboard“).', true);
  b.classList.add('laedt'); melden('Läuft … ' + b.textContent.trim());
  try { const r = await api('/knopf', { was: b.dataset.knopf }, 600000); melden(r.text); await neuLaden(); liveHeute(); }
  catch (e) { melden(e.message, true); }
  b.classList.remove('laedt');
});

// ---------- Kategorien ----------
const FARBE = { unterricht: '#5fa8ff', beruflich: '#9b8cff', privat: '#4fd1a5', schlaf: '#5b6478' };
const GNAME = { unterricht: 'Unterricht', beruflich: 'Beruflich', privat: 'Privat', schlaf: 'Schlaf' };
const gruppeVon = k => k === 'schlaf' ? 'schlaf' : k === 'unterricht' ? 'unterricht' : (D.gruppen.beruflich.includes(k) ? 'beruflich' : 'privat');
function katFarbe(k) {
  const g = gruppeVon(k), liste = g === 'privat' ? Object.keys(D.kat).filter(x => gruppeVon(x) === 'privat') : D.gruppen[g];
  const i = Math.max(0, liste.indexOf(k)), basis = { unterricht: [212, 100, 68], beruflich: [248, 100, 77], privat: [160, 60, 56], schlaf: [222, 12, 41] }[g];
  return `hsl(${basis[0] + (i % 2 ? 1 : -1) * i * 7}, ${basis[1]}%, ${basis[2] - (i % 3) * 7}%)`;
}
const BLOECKE = [
  ['Unterricht', 'unterricht'], ['Unterricht vorbereiten', 'planung'], ['Korrektur & Noten', 'korrektur'], ['Unterrichtsentwicklung', 'entwicklung'],
  ['Mails & Dienstliches', 'dienst'], ['Dienstl. Projekt', 'projekt'], ['Coding', 'technik'], ['Fahrt zur Arbeit', 'fahrt'],
  ['Zeit mit Ava', 'parenting'], ['Training', 'training'], ['Haushalt', 'haushalt'], ['Self-Improvement', 'selbst'],
  ['Finanzen', 'finanzen'], ['Freunde & Social', 'sozial'], ['Freizeit & Essen', 'freizeit'], ['Pause', 'pause'], ['Private Fahrt', 'unterwegs'],
];
const bloecke = () => [...BLOECKE.map(([n, k]) => ({ n, k })), ...LS.get('bloecke', [])];
function katAuswahl(sel) {
  const g = { unterricht: [], beruflich: [], privat: [], schlaf: [] };
  Object.entries(D.kat).forEach(([k, n]) => g[gruppeVon(k)].push([k, n]));
  return Object.entries(g).map(([gk, l]) => `<optgroup label="${GNAME[gk]}">${l.map(([k, n]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(n)}</option>`).join('')}</optgroup>`).join('');
}

// ---------- Uhr und Countdowns ----------
function takt() {
  const j = new Date();
  $('#uhr').innerHTML = `${hhmm(j)}<small>:${zz(j.getSeconds())}</small>`;
  $('#datum').textContent = j.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const l = LS.get('lauf', null);
  if (l) { const el = $('#laufdauer'); if (el) { const s = (j - new Date(l.start)) / 1000; el.textContent = `${Math.floor(s / 3600)}:${zz(Math.floor(s / 60) % 60)}:${zz(Math.floor(s % 60))}`; } }
  countdowns();
  if (j.getSeconds() === 0) { termineZeichnen(); }
}
function naechsteZeit(hm, ab = new Date()) { const d = new Date(ab); const [h, m] = hm.split(':').map(Number); d.setHours(h, m, 0, 0); if (d <= ab) d.setDate(d.getDate() + 1); return d; }
function stundenAb(j) {
  return (D.untis || []).filter(s => !s.ausfall).map(s => ({ ...s, start: new Date(`${s.d}T${zz(Math.floor(s.von / 60))}:${zz(s.von % 60)}:00`), ende: new Date(`${s.d}T${zz(Math.floor(s.bis / 60))}:${zz(s.bis % 60)}:00`) }));
}
function eigeneZiel(c, j) {
  if (c.art === 'einmal') return new Date(`${c.datum}T${c.zeit || '00:00'}:00`);
  if (c.art === 'tag') return naechsteZeit(c.zeit || '00:00', j);
  const d = naechsteZeit(c.zeit || '00:00', j); while (d.getDay() !== Number(c.wtag)) d.setDate(d.getDate() + 1); return d;
}
function cdText(ms, format) {
  if (ms <= 0) return 'jetzt';
  const s = ms / 1000, t = Math.floor(s / 86400), h = Math.floor(s / 3600), m = Math.floor(s / 60);
  if (format === 'tage') { const n = Math.ceil(s / 86400); return n === 1 ? 'morgen' : `${n} Tage`; }
  if (format === 'stunden') return `${(s / 3600).toFixed(1).replace('.', ',')} h`;
  if (t >= 2) return `${t} T ${Math.floor(s / 3600) % 24} h`;
  if (h >= 1) return `${h}:${zz(m % 60)} h`;
  return `${m}:${zz(Math.floor(s) % 60)}`;
}
function countdowns() {
  if (!D) return;
  const j = new Date(), l = [], heute = iso(j), st = stundenAb(j);
  l.push({ name: 'Schlafen gehen', ziel: naechsteZeit(D.einst.schlafen, j), info: 'Ziel ' + D.einst.schlafen + ' Uhr' });
  const n = st.find(s => s.start > j);
  if (n) l.push({ name: 'Nächster Unterricht', ziel: n.start, info: `${n.klasse} · ${n.fach}${n.raum ? ' · ' + n.raum : ''} · ${TAGE[n.start.getDay()]} ${hhmm(n.start)}` });
  const heuteSt = st.filter(s => s.d === heute);
  if (heuteSt.length && heuteSt[heuteSt.length - 1].ende > j) l.push({ name: 'Feierabend (Unterrichtsende)', ziel: heuteSt[heuteSt.length - 1].ende, info: hhmm(heuteSt[heuteSt.length - 1].ende) + ' Uhr' });
  const wt = j.getDay();
  if (wt >= 1 && wt <= 5) {
    const fr = new Date(j); fr.setDate(j.getDate() + (5 - wt)); const frIso = iso(fr);
    const frSt = st.filter(s => s.d === frIso); const e = frSt.length ? frSt[frSt.length - 1].ende : new Date(frIso + 'T16:00:00');
    l.push({ name: 'Wochenende', ziel: e, info: 'Freitag ' + hhmm(e) });
  } else l.push({ name: 'Wochenende 🎉', ziel: j, info: 'genießen' });
  const t = (D.termine || []).filter(x => x.art === 'termin' && alsDatum(x.start) > j)[0];
  if (t) l.push({ name: 'Nächster Termin', ziel: alsDatum(t.start), info: t.titel });
  LS.get('cds', []).forEach(c => l.push({ name: c.name, ziel: eigeneZiel(c, j), info: c.art === 'einmal' ? alsDatum(c.datum).toLocaleDateString('de-DE') : c.art === 'tag' ? 'täglich ' + c.zeit : `jeden ${TAGE_LANG[c.wtag]} ${c.zeit}`, eigen: c }));
  ['woche', 'monat', 'jahr'].forEach(e => (D.ziele[e]?.liste || [])
    .filter(z => z.faellig && z.prozent < 100).sort((a, b) => a.faellig.localeCompare(b.faellig)).slice(0, 6).forEach(z => l.push({ name: '🎯 ' + z.titel, ziel: new Date(z.faellig + 'T23:59:00'), info: 'Goal fällig ' + alsDatum(z.faellig).toLocaleDateString('de-DE') + ` · ${z.prozent} %`, format: 'tage' })));
  const html = l.filter(c => c.ziel - j > -60000).sort((a, b) => a.ziel - b.ziel).map((c, i) =>
    `<li data-i="${c.eigen ? esc(c.eigen.id) : ''}" class="${c.ziel - j < 3600e3 ? 'bald' : ''}"><span class="cdname">${esc(c.name)}</span><span class="cdwert">${cdText(c.ziel - j, c.eigen?.format || c.format)}</span><span class="cdziel">${esc(c.info)}</span></li>`).join('');
  if ($('#countdowns').innerHTML !== html) $('#countdowns').innerHTML = html;
}
$('#countdowns').onclick = e => { const li = e.target.closest('li'); if (li?.dataset.i) cdDialog(LS.get('cds', []).find(c => c.id === li.dataset.i)); };
$('#cdNeu').onclick = () => cdDialog(null);
function cdDialog(c) {
  const neu = !c; c = c || { id: 'c' + Date.now(), name: '', art: 'einmal', datum: iso(new Date()), zeit: '18:00', wtag: 1, format: 'auto' };
  dialog(neu ? 'Neuer Countdown' : 'Countdown ändern', `
    <label>Name<input name="name" value="${esc(c.name)}" placeholder="z. B. Urlaub, Prüfung, Zeugniskonferenz" required></label>
    <label>Wiederholung<select name="art"><option value="einmal">einmalig (Datum)</option><option value="tag">jeden Tag</option><option value="woche">jede Woche</option></select></label>
    <div class="zwei"><label>Datum<input type="date" name="datum" value="${c.datum || ''}"></label><label>Uhrzeit<input type="time" name="zeit" value="${c.zeit || '00:00'}"></label></div>
    <label>Wochentag (bei „jede Woche“)<select name="wtag">${TAGE_LANG.map((t, i) => `<option value="${i}" ${Number(c.wtag) === i ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    <label>Anzeige<select name="format"><option value="auto">automatisch</option><option value="tage">in Tagen</option><option value="stunden">in Stunden</option></select></label>`,
    f => { const l = LS.get('cds', []).filter(x => x.id !== c.id); l.push({ ...c, ...f }); LS.set('cds', l); countdowns(); },
    neu ? null : () => { LS.set('cds', LS.get('cds', []).filter(x => x.id !== c.id)); countdowns(); });
  $('#dlg [name=art]').value = c.art; $('#dlg [name=format]').value = c.format || 'auto';
}

// ---------- Termine ----------
function termineVon(tag) { return (D.termine || []).filter(t => t.start.slice(0, 10) <= tag && (t.ende || t.start).slice(0, 10) >= tag && (t.start.length > 10 ? t.start.slice(0, 10) === tag : true)); }
function terminLi(t, j, kompakt) {
  const s = alsDatum(t.start), e = alsDatum(t.ende || t.start), ganz = t.start.length === 10;
  const kl = [t.art, t.ausfall ? 'ausfall' : '', !ganz && e < j ? 'vorbei' : '', !ganz && s <= j && e > j ? 'jetzt' : ''].join(' ');
  return `<li class="${kl}" data-t="${esc(JSON.stringify({ titel: t.titel, start: t.start, ende: t.ende, art: t.art }))}"><span class="zeit">${ganz ? 'ganzt.' : hhmm(s) + (kompakt ? '' : '<br>' + hhmm(e))}</span><span><span class="titel">${t.ausfall ? 'Entfällt: ' : ''}${esc(t.titel)}</span>${t.ort && !kompakt ? `<div class="ort">${esc(t.ort)}</div>` : ''}</span></li>`;
}
function termineZeichnen() {
  const j = new Date(), heute = iso(j), h = termineVon(heute);
  $('#heutezahl').textContent = h.filter(t => t.art === 'unterricht' && !t.ausfall).length ? h.filter(t => t.art === 'unterricht' && !t.ausfall).length + ' Std.' : '';
  $('#heute').innerHTML = h.length ? h.map(t => terminLi(t, j)).join('') : '<div class="leer">Heute keine Termine – freier Tag.</div>';
  let w = '';
  for (let i = 1; i <= 7; i++) {
    const d = new Date(j); d.setDate(j.getDate() + i); const l = termineVon(iso(d));
    if (!l.length) continue;
    const u = l.filter(t => t.art === 'unterricht' && !t.ausfall), rest = l.filter(t => !(t.art === 'unterricht' && !t.ausfall));
    const ust = u.length ? `<li class="unterricht"><span class="zeit">${hhmm(alsDatum(u[0].start))}</span><span class="titel">Unterricht bis ${hhmm(alsDatum(u[u.length - 1].ende))}: ${esc([...new Set(u.map(x => x.titel.split(' · ').slice(0, 2).join(' ')))].join(', '))}</span></li>` : '';
    w += `<div class="tag"><div class="tagname">${TAGE_LANG[d.getDay()]}, ${d.getDate()}.${d.getMonth() + 1}.</div><ol class="zeitleiste kompakt">${ust}${rest.map(t => terminLi(t, j, true)).join('')}</ol></div>`;
  }
  $('#woche').innerHTML = w || '<div class="leer">Keine Termine in den nächsten 7 Tagen.</div>';
  const grenze = new Date(j); grenze.setDate(j.getDate() + 8);
  const sp = (D.termine || []).filter(t => t.art !== 'unterricht' && alsDatum(t.start) >= new Date(iso(grenze) + 'T00:00:00'));
  $('#spaeter').innerHTML = sp.length ? sp.slice(0, 25).map(t => { const s = alsDatum(t.start); return `<li><span class="zeit">${TAGE[s.getDay()]} ${s.getDate()}.${s.getMonth() + 1}.${t.start.length > 10 ? ' ' + hhmm(s) : ''}</span><span>${esc(t.titel)}</span></li>`; }).join('') : '<div class="leer">Nichts eingetragen.</div>';
  $('#ausTermin').innerHTML = h.filter(t => t.start.length > 10 && !t.ausfall).map((t, i) => `<button class="chip" style="--f:${FARBE[t.art === 'unterricht' ? 'unterricht' : 'privat']}" data-h="${i}">${hhmm(alsDatum(t.start))} ${esc(t.titel.slice(0, 40))}</button>`).join('') || '<span class="leer">Keine Termine heute.</span>';
  $$('#ausTermin [data-h]').forEach(b => b.onclick = () => { const t = h.filter(t => t.start.length > 10 && !t.ausfall)[b.dataset.h]; starten(t.art === 'unterricht' ? 'unterricht' : 'privat', t.titel); });
}
document.addEventListener('click', e => {
  const li = e.target.closest('.zeitleiste li[data-t]'); if (!li) return;
  const t = JSON.parse(li.dataset.t); if (t.start.length === 10) return;
  eintragDialog({ d: t.start.slice(0, 10), von: t.start.slice(11, 16), bis: (t.ende || t.start).slice(11, 16), kat: t.art === 'unterricht' ? 'unterricht' : 'privat', notiz: t.titel }, true);
});

// ---------- Jetzt mache ich ----------
const eintraege = () => LS.get('eintraege', []);
const eintraegeSetzen = l => { LS.set('eintraege', l); jetztZeichnen(); kuchen(); };
function starten(kat, notiz) {
  const l = LS.get('lauf', null);
  if (l) stoppen();
  if (l && l.kat === kat && l.notiz === notiz) return;
  LS.set('lauf', { kat, notiz: notiz || '', start: new Date().toISOString() }); jetztZeichnen();
}
function stoppen() {
  const l = LS.get('lauf', null); if (!l) return; LS.set('lauf', null);
  const s = new Date(l.start), e = new Date();
  if (e - s < 60000) { jetztZeichnen(); return; }
  const bis = iso(s) === iso(e) ? hhmm(e) : '23:59';
  eintraegeSetzen([...eintraege(), { id: 'e' + Date.now(), d: iso(s), von: hhmm(s), bis, kat: l.kat, notiz: l.notiz }]); abgleichen();
}
function jetztZeichnen() {
  const l = LS.get('lauf', null);
  $('#laeuft').className = 'laeuft' + (l ? '' : ' nichts');
  $('#laeuft').innerHTML = l
    ? `<span class="chip" style="--f:${katFarbe(l.kat)}">${esc(D.kat[l.kat])}</span><div class="was"><b>${esc(l.notiz || D.kat[l.kat])}</b><span class="leise klein">seit ${hhmm(new Date(l.start))}</span></div><span class="dauer" id="laufdauer"></span><button id="laufEdit" class="still klein">✎</button><button id="stopp">■ Stopp</button>`
    : 'Gerade läuft nichts. Tippe unten auf einen Block, um die Zeit zu starten.';
  if (l) { $('#stopp').onclick = stoppen; $('#laufEdit').onclick = () => dialog('Laufende Tätigkeit', `<label>Kategorie<select name="kat">${katAuswahl(l.kat)}</select></label><label>Beschreibung<input name="notiz" value="${esc(l.notiz)}"></label><label>Seit<input type="time" name="von" value="${hhmm(new Date(l.start))}"></label>`, f => { const s = new Date(l.start); const [h, m] = f.von.split(':'); s.setHours(h, m); LS.set('lauf', { ...l, kat: f.kat, notiz: f.notiz, start: s.toISOString() }); jetztZeichnen(); }, () => { LS.set('lauf', null); jetztZeichnen(); }); }
  $('#schnell').innerHTML = bloecke().map((b, i) => `<button class="chip ${l && l.kat === b.k && (l.notiz || '') === (b.notiz || (b.eigen ? b.n : '')) ? 'an' : ''}" style="--f:${katFarbe(b.k)}" data-b="${i}">${esc(b.n)}</button>`).join('');
  $$('#schnell [data-b]').forEach(x => x.onclick = () => { const b = bloecke()[x.dataset.b]; starten(b.k, b.notiz || (b.eigen ? b.n : '')); });
  const heute = iso(new Date()), h = eintraege().filter(e => e.d === heute && !e.weg).sort((a, b) => a.von.localeCompare(b.von));
  $('#eintraege').innerHTML = h.length ? h.map(e => `<li style="--f:${katFarbe(e.kat)}" data-id="${e.id}"><span class="zeit">${e.von}–${e.bis}</span><span>${esc(e.notiz || D.kat[e.kat])}<span class="leise klein"> · ${esc(D.kat[e.kat])}</span></span><span class="sync" title="${e.sid ? 'in Saggis Time' : 'wartet auf den PC'}">${e.sid ? '✓' : '⏳'}</span></li>`).join('') : '<div class="leer">Noch nichts erfasst. Saggis Time zählt PC-Zeit, Untis und Schlaf trotzdem automatisch.</div>';
  $$('#eintraege li').forEach(li => li.onclick = () => eintragDialog(eintraege().find(e => e.id === li.dataset.id)));
}
$('#nachtragen').onclick = () => { const h = eintraege().filter(e => e.d === iso(new Date())).sort((a, b) => b.bis.localeCompare(a.bis))[0]; const j = new Date(); eintragDialog({ d: iso(j), von: h ? h.bis : hhmm(new Date(j - 30 * 60000)), bis: hhmm(j), kat: 'privat', notiz: '' }, true); };
function eintragDialog(e, neu) {
  const vorl = termineVon(iso(new Date())).filter(t => t.start.length > 10);
  dialog(neu ? 'Zeit eintragen' : 'Eintrag ändern', `
    ${neu && vorl.length ? `<label>Vorlage aus Terminen<select name="vorlage"><option value="">–</option>${vorl.map((t, i) => `<option value="${i}">${t.start.slice(11, 16)} ${esc(t.titel)}</option>`).join('')}</select></label>` : ''}
    <label>Kategorie<select name="kat">${katAuswahl(e.kat)}</select></label>
    <label>Beschreibung<input name="notiz" value="${esc(e.notiz)}" placeholder="was genau?"></label>
    <div class="zwei"><label>Von<input type="time" name="von" value="${e.von}" required></label><label>Bis<input type="time" name="bis" value="${e.bis}" required></label></div>
    <label>Datum<input type="date" name="d" value="${e.d}" max="${iso(new Date())}"></label>
    <label class="merken" style="justify-content:flex-start"><input type="checkbox" name="block" style="width:auto"> als festen Block merken (Knopf oben)</label>`,
    f => {
      if (f.bis <= f.von) return melden('Das Ende muss nach dem Anfang liegen.', true), false;
      if (f.block) LS.set('bloecke', [...LS.get('bloecke', []), { n: f.notiz || D.kat[f.kat], k: f.kat, notiz: f.notiz, eigen: true }]);
      const l = eintraege().filter(x => x.id !== e.id);
      l.push({ ...e, id: e.id || 'e' + Date.now(), d: f.d, von: f.von, bis: f.bis, kat: f.kat, notiz: f.notiz, altSid: e.sid || e.altSid, sid: null });
      eintraegeSetzen(l); abgleichen();
    },
    neu ? null : () => { eintraegeSetzen(eintraege().map(x => x.id === e.id ? { ...x, weg: true } : x)); abgleichen(); });
  const v = $('#dlg [name=vorlage]');
  if (v) v.onchange = () => { const t = vorl[v.value]; if (!t) return; $('#dlg [name=von]').value = t.start.slice(11, 16); $('#dlg [name=bis]').value = (t.ende || t.start).slice(11, 16); $('#dlg [name=notiz]').value = t.titel; $('#dlg [name=kat]').value = t.art === 'unterricht' ? 'unterricht' : 'privat'; };
}
let gleichtAb = false;
async function abgleichen() {
  if (!helferAn || gleichtAb) return; gleichtAb = true;
  try {
    for (const e of eintraege()) {
      try {
        if (e.weg) { if (e.sid || e.altSid) await api('/eintrag_weg', { id: e.sid || e.altSid }); LS.set('eintraege', eintraege().filter(x => x.id !== e.id)); continue; }
        if (e.sid) continue;
        const r = await api('/eintrag', { d: e.d, von: e.von, bis: e.bis, kat: e.kat, notiz: e.notiz, alt: e.altSid || null });
        LS.set('eintraege', eintraege().map(x => x.id === e.id ? { ...x, sid: r.id, altSid: null } : x));
      } catch (x) { melden('Eintrag ' + e.von + ': ' + x.message, true); }
    }
    for (const q of LS.get('warteschlange', [])) {
      try { await api(q.p, q.b); } catch (x) { melden(x.message, true); }
      LS.set('warteschlange', LS.get('warteschlange', []).filter(y => y.id !== q.id));
    }
    if (!LS.get('warteschlange', []).length) LS.set('taskNeu', []);
    const alt = iso(new Date(Date.now() - 14 * 864e5)); LS.set('eintraege', eintraege().filter(x => x.d >= alt));
  } finally { gleichtAb = false; jetztZeichnen(); }
}
function senden(p, b) { LS.set('warteschlange', [...LS.get('warteschlange', []), { id: Date.now(), p, b }]); helferAn ? abgleichen() : melden('Gemerkt – wird übertragen, sobald der PC erreichbar ist.'); }

// ---------- Kuchendiagramm und Statistik ----------
let zeitraum = 1, liveSumme = null;
$$('#zeitraum button').forEach(b => b.onclick = () => { $$('#zeitraum button').forEach(x => x.classList.toggle('an', x === b)); zeitraum = +b.dataset.z; kuchen(); });
$('#mitSchlaf').onchange = kuchen;
async function liveHeute() { try { liveSumme = (await api('/tag?d=' + iso(new Date()))).summe; kuchen(); } catch { } }
function summeHeute() {
  if (liveSumme) return { ...liveSumme };
  const t = (D.tage || []).find(x => x.d === iso(new Date())); const s = { ...(t?.summe || {}) };
  eintraege().filter(e => e.d === iso(new Date()) && !e.sid && !e.weg).forEach(e => s[e.kat] = (s[e.kat] || 0) + minVon(e.bis) - minVon(e.von));
  return s;
}
function summeVon(n) {
  const heute = iso(new Date()), s = {};
  (D.tage || []).slice(-n).forEach(t => { const q = t.d === heute ? summeHeute() : t.summe; for (const [k, m] of Object.entries(q)) s[k] = (s[k] || 0) + m; });
  if (!(D.tage || []).some(t => t.d === heute)) for (const [k, m] of Object.entries(summeHeute())) s[k] = (s[k] || 0) + m;
  return s;
}
function bogen(a0, a1, r0, r1) {
  const p = (a, r) => [100 + r * Math.sin(a), 100 - r * Math.cos(a)], g = a1 - a0 > Math.PI ? 1 : 0;
  const [x0, y0] = p(a0, r1), [x1, y1] = p(a1, r1), [x2, y2] = p(a1, r0), [x3, y3] = p(a0, r0);
  return `M${x0},${y0}A${r1},${r1} 0 ${g} 1 ${x1},${y1}L${x2},${y2}A${r0},${r0} 0 ${g} 0 ${x3},${y3}Z`;
}
function kuchen() {
  if (!D) return;
  const s = summeVon(zeitraum), mitS = $('#mitSchlaf').checked;
  const g = {}; for (const [k, m] of Object.entries(s)) { const gr = gruppeVon(k); if (gr === 'schlaf' && !mitS) continue; if (m <= 0) continue; (g[gr] = g[gr] || { m: 0, k: {} }).m += m; g[gr].k[k] = m; }
  const ord = ['unterricht', 'beruflich', 'privat', 'schlaf'].filter(x => g[x]), ges = ord.reduce((a, x) => a + g[x].m, 0) || 1;
  let a = 0, svg = '';
  ord.forEach(gr => {
    const a1 = a + 2 * Math.PI * g[gr].m / ges; svg += `<path d="${bogen(a, Math.min(a1, a + 2 * Math.PI - 1e-4), 58, 96)}" fill="${FARBE[gr]}"><title>${GNAME[gr]}: ${dauerText(g[gr].m)}</title></path>`;
    let b = a; Object.entries(g[gr].k).sort((x, y) => y[1] - x[1]).forEach(([k, m]) => { const b1 = b + 2 * Math.PI * m / ges; svg += `<path d="${bogen(b, Math.min(b1, b + 2 * Math.PI - 1e-4), 44, 56)}" fill="${katFarbe(k)}"><title>${D.kat[k] || k}: ${dauerText(m)}</title></path>`; b = b1; });
    a = a1;
  });
  const dienst = (g.unterricht?.m || 0) + (g.beruflich?.m || 0);
  svg += `<text x="100" y="96" text-anchor="middle" fill="#e8ecf2" font-size="20" font-weight="600">${Math.round(100 * dienst / ges)} %</text><text x="100" y="114" text-anchor="middle" fill="#8b95a7" font-size="10">dienstlich</text>`;
  $('#kuchen').innerHTML = ord.length ? svg : '<text x="100" y="104" text-anchor="middle" fill="#8b95a7" font-size="12">noch keine Daten</text>';
  $('#legende').innerHTML = ord.map(gr => `<div class="leg haupt"><i style="background:${FARBE[gr]}"></i><span>${GNAME[gr]}</span><span>${dauerText(g[gr].m / zeitraum)}${zeitraum > 1 ? '<span class="leise klein">/Tag</span>' : ''}</span><span class="p">${Math.round(100 * g[gr].m / ges)} %</span></div>`
    + Object.entries(g[gr].k).sort((x, y) => y[1] - x[1]).map(([k, m]) => `<div class="leg unter"><span>${esc(D.kat[k] || k)}</span><span>${dauerText(m / zeitraum)}</span><span class="p">${Math.round(100 * m / ges)} %</span></div>`).join('')).join('');
  // Balken je Tag
  const n = zeitraum === 1 ? 7 : zeitraum, tage = (D.tage || []).slice(-n), max = 24 * 60;
  $('#balken').innerHTML = tage.map(t => { const q = t.d === iso(new Date()) ? summeHeute() : t.summe; const gg = {}; for (const [k, m] of Object.entries(q)) { const gr = gruppeVon(k); if (gr === 'schlaf' && !mitS) continue; gg[gr] = (gg[gr] || 0) + m; }
    const tip = `${TAGE[alsDatum(t.d).getDay()]} ${alsDatum(t.d).getDate()}.${alsDatum(t.d).getMonth() + 1}.\n` + ['unterricht', 'beruflich', 'privat', 'schlaf'].filter(x => gg[x]).map(x => `${GNAME[x]} ${dauerText(gg[x])}`).join('\n');
    return `<div class="b" style="height:100%" data-t="${esc(tip)}">${['unterricht', 'beruflich', 'privat', 'schlaf'].filter(x => gg[x]).map(x => `<span style="height:${100 * gg[x] / max}%;background:${FARBE[x]}"></span>`).join('')}</div>`; }).join('')
    + '';
  $('#balken').insertAdjacentHTML('afterend', '');
}

// ---------- Tasks & Goals: Beruflich / Privat ----------
// Beruflich = Goals mit Bereich dienst, noten, projekte, technik (wie das alte Goals-Widget), Tasks ohne Goal nach ihrer Kategorie.
const KAT = [
  { k: 'dienst', n: 'Beruflich', i: '💼', f: 'var(--beruflich)' },
  { k: 'privat', n: 'Privat', i: '🏡', f: 'var(--privat)' },
];
const klapp = LS.get('klapp', {});
const istAuf = (id, std) => klapp[id] ?? std;
const pz = (a, n) => n ? Math.round(100 * a / n) : 0;
const zahl = (n, eins, mehr) => `${n} ${n === 1 ? eins : mehr}`;

// Ring mit Prozent in der Mitte
function ring(p, farbe, gross) {
  const r = gross ? 30 : 22, s = gross ? 76 : 56, u = 2 * Math.PI * r, w = gross ? 8 : 6;
  return `<svg class="ring" viewBox="0 0 ${s} ${s}" width="${s}" height="${s}" aria-label="${p} Prozent">
    <circle cx="${s / 2}" cy="${s / 2}" r="${r}" stroke="var(--bg2)" stroke-width="${w}" fill="none"/>
    <circle cx="${s / 2}" cy="${s / 2}" r="${r}" stroke="${farbe}" stroke-width="${w}" fill="none" stroke-linecap="round"
      stroke-dasharray="${(u * Math.min(100, p) / 100).toFixed(1)} ${u.toFixed(1)}" transform="rotate(-90 ${s / 2} ${s / 2})" ${p ? '' : 'opacity="0"'}/>
    <text x="50%" y="50%" dy=".35em" text-anchor="middle" class="ringzahl ${gross ? 'gross' : ''}">${p}<tspan class="pc">%</tspan></text></svg>`;
}
const leiste = (p, farbe) => `<span class="leiste"><i style="width:${Math.min(100, p)}%;background:${farbe}"></i></span>`;

// Auf-/Zuklappen: Kopfzeile immer mit Pfeil und Hinweis
function klappKopf(id, std, inhalt, hinweis) {
  const auf = istAuf(id, std);
  return `<button type="button" class="klappkopf" data-klapp="${esc(id)}" aria-expanded="${auf}">
    <span class="pfeil">${auf ? '▾' : '▸'}</span>${inhalt}<span class="hinweis">${esc(hinweis || '')}${hinweis ? ' · ' : ''}${auf ? 'zuklappen' : 'aufklappen'}</span></button>`;
}
const klappKoerper = (id, std, html) => `<div class="klappkoerper" ${istAuf(id, std) ? '' : 'hidden'}>${html}</div>`;
function klappBinden(wurzel) {
  wurzel.querySelectorAll('[data-klapp]').forEach(b => b.onclick = () => {
    const id = b.dataset.klapp, k = b.nextElementSibling, auf = k.hidden;
    k.hidden = !auf; klapp[id] = auf; LS.set('klapp', klapp);
    b.setAttribute('aria-expanded', auf); b.querySelector('.pfeil').textContent = auf ? '▾' : '▸';
    const h = b.querySelector('.hinweis'); h.textContent = h.textContent.replace(/(auf|zu)klappen$/, auf ? 'zuklappen' : 'aufklappen');
  });
}

// Haken setzen: sofort im Dashboard umrechnen, dann an Saggis Time (oder merken, wenn der PC aus ist)
function haken(key, ok) {
  senden('/haken', { key, ok });
  const jetzt = new Date(), am = ok ? `${iso(jetzt)}T${hhmm(jetzt)}:00` : '';
  (D.tasks?.items || []).filter(t => t.key === key).forEach(t => { t.ok = ok; t.am = am; if (ok) t.spaet = false; });
  Object.values(D.ziele || {}).forEach(z => [...(z.dienst || []), ...(z.privat || [])].forEach(g => {
    g.kinder.forEach(x => { if (x.key === key) x.ok = ok; });
    if (g.eigen === key) { g.ok = ok; g.p = ok ? 100 : 0; }
    (g.tage || []).forEach(t => { if ('v:' + t.d === key) t.ok = ok; });
    if (g.tage) { const n = g.tage.filter(t => t.ok).length; g.p = pz(n, g.tage.length); g.info = `${n} von ${g.tage.length} Tagen`; }
    else if (g.kinder.length && g.kinder.some(x => x.key === key)) {
      const n = g.kinder.filter(x => x.ok).length, vorher = n + (ok ? -1 : 1);
      if (g.soll && Math.abs(Math.min(100, pz(vorher, g.soll)) - g.p) <= 1) g.p = Math.min(100, pz(n, g.soll));   // nur wenn Saggis Time genauso rechnet
      g.info = g.info.replace(/^\d+ (von|Tasks)/, (_, w) => `${n} ${w}`);
    }
  }));
  tasksZeichnen(); zieleZeichnen();
}
function hakenBinden(wurzel) {
  wurzel.querySelectorAll('input[data-k]').forEach(c => c.onchange = () => haken(c.dataset.k, c.checked));
  wurzel.querySelectorAll('button[data-v]').forEach(b => b.onclick = () => haken(b.dataset.v, b.dataset.ok !== '1'));
}

// ---------- Tasks ----------
function taskZahlen(liste) {
  const ok = liste.filter(t => t.ok).length;
  return { ok, n: liste.length, offen: liste.length - ok, p: pz(ok, liste.length) };
}
function tasksZeichnen() {
  const j = iso(new Date()), it = (D.tasks?.items || []).filter(t => t.haken !== false);
  const woche = it.filter(t => t.gruppe === 'woche');
  const heuteVon = t => t.d === j || t.bis_d === j || (!t.ok && t.spaet) || (t.ok && (t.am || '').slice(0, 10) === j);
  const zeile = t => {
    const wann = t.d === j ? (t.von != null ? zz(Math.floor(t.von / 60)) + ':' + zz(t.von % 60) : 'heute')
      : t.d ? TAGE[alsDatum(t.d).getDay()] + ' ' + alsDatum(t.d).getDate() + '.' : t.bis_d ? 'bis ' + alsDatum(t.bis_d).getDate() + '.' : 'Woche';
    return `<label class="task ${t.ok ? 'ok' : ''} ${t.spaet && !t.ok ? 'spaet' : ''}"><input type="checkbox" ${t.ok ? 'checked' : ''} data-k="${esc(t.key)}"><span class="tt">${esc(t.titel)}${t.goal ? `<span class="tm">🎯 ${esc(t.goal)}</span>` : ''}</span><span class="tm">${t.spaet && !t.ok ? 'überfällig · ' : ''}${wann}</span></label>`;
  };
  const sortiere = l => l.sort((a, b) => a.ok - b.ok || (a.d || '9').localeCompare(b.d || '9') || (a.von ?? 1441) - (b.von ?? 1441));

  const kacheln = KAT.map(k => {
    const w = woche.filter(t => (k.k === 'dienst') === !!t.dienst), h = w.filter(heuteVon);
    const zh = taskZahlen(h), zw = taskZahlen(w);
    return `<div class="kachel" style="--f:${k.f}">
      <div class="kachelname">${k.i} ${k.n}</div>
      <div class="ringe">
        <div class="ringfeld">${ring(zh.p, k.f)}<div><b>Heute</b><div class="klein">${zh.n ? `${zh.ok} von ${zh.n} erledigt` : 'nichts geplant'}</div><div class="klein ${zh.offen ? 'offen' : 'leise'}">${zh.offen ? zh.offen + ' offen' : zh.n ? 'alles erledigt ✓' : ''}</div></div></div>
        <div class="ringfeld">${ring(zw.p, k.f)}<div><b>Woche</b><div class="klein">${zw.ok} von ${zw.n} erledigt</div><div class="klein ${zw.offen ? 'offen' : 'leise'}">${zw.offen ? zw.offen + ' offen' : 'alles erledigt ✓'}</div></div></div>
      </div></div>`;
  }).join('');

  const abschnitte = KAT.map(k => {
    const w = woche.filter(t => (k.k === 'dienst') === !!t.dienst), h = sortiere(w.filter(heuteVon)), rest = sortiere(w.filter(t => !h.includes(t)));
    const zh = taskZahlen(h), zr = taskZahlen(rest);
    return `<div class="klapp" style="--f:${k.f}">
      ${klappKopf('t-' + k.k, true, `<span class="kname">${k.i} ${k.n}: heute &amp; überfällig</span>`, zh.n ? `${zh.offen} offen` : 'leer')}
      ${klappKoerper('t-' + k.k, true, (h.map(zeile).join('') || '<div class="leer">Für heute nichts offen 🎉</div>')
        + (rest.length ? `<div class="klapp unter">${klappKopf('t-' + k.k + '-rest', false, '<span class="kname">Rest der Woche</span>', `${zr.offen} offen, ${zr.ok} erledigt`)}${klappKoerper('t-' + k.k + '-rest', false, rest.map(zeile).join(''))}</div>` : ''))}
    </div>`;
  }).join('');

  const neu = LS.get('taskNeu', []);
  const el = $('#tasks');
  el.innerHTML = `<div class="kacheln">${kacheln}</div>${abschnitte}`
    + (neu.length ? `<h3>Neu (wartet auf den PC)</h3>${neu.map(t => `<div class="task"><span>⏳</span><span class="tt">${esc(t.titel)}</span><span class="tm">${t.d ? alsDatum(t.d).getDate() + '.' + (alsDatum(t.d).getMonth() + 1) + '.' : ''}</span></div>`).join('')}` : '');
  klappBinden(el); hakenBinden(el);
}
$('#taskNeu').onclick = () => dialog('Neue Task für später', `
  <label>Was ist zu tun?<input name="titel" required placeholder="z. B. Klausur BSHI5A korrigieren"></label>
  <div class="zwei"><label>Tag (leer = diese Woche)<input type="date" name="d" min="${iso(new Date())}"></label><label>Uhrzeit (optional)<input type="time" name="von"></label></div>`,
  f => { if (!f.titel.trim()) return false; LS.set('taskNeu', [...LS.get('taskNeu', []), f]); senden('/task', { titel: f.titel, d: f.d, von: f.von }); tasksZeichnen(); });

// ---------- Goals ----------
let ebene = 'woche';
$$('#zielreiter button').forEach(b => b.onclick = () => { $$('#zielreiter button').forEach(x => x.classList.toggle('an', x === b)); ebene = b.dataset.e; zieleZeichnen(); });
const schnitt = l => l.length ? Math.round(l.reduce((s, g) => s + g.p, 0) / l.length) : 0;
function goalZeile(g, f) {
  const id = `g-${ebene}-${g.id}`, fertig = g.ok || g.p >= 100;
  const kopf = `<span class="gtitel ${g.eigen && g.ok ? 'durch' : ''}">${esc(g.titel)}</span>${leiste(g.p, f)}<span class="gp">${g.p} %</span>`;
  if (g.tage) return `<div class="goal ${fertig ? 'fertig' : ''}"><div class="goalzeile"><span class="pfeil leise">•</span>${kopf}</div>
    <div class="tagknoepfe">${g.tage.map(t => `<button type="button" class="tagknopf ${t.ok ? 'ok' : ''} ${t.d === iso(new Date()) ? 'heute' : ''}" data-v="v:${t.d}" data-ok="${t.ok ? 1 : 0}" title="${t.name} ${t.ok ? 'vorbereitet' : 'noch nicht vorbereitet'}">${t.ok ? '✓ ' : ''}${t.name.slice(0, 2)}</button>`).join('')}<span class="tm">${esc(g.info)}</span></div></div>`;
  if (g.eigen) return `<div class="goal ${fertig ? 'fertig' : ''}"><label class="goalzeile"><input type="checkbox" data-k="${esc(g.eigen)}" ${g.ok ? 'checked' : ''}>${kopf}</label></div>`;
  if (!g.kinder.length) return `<div class="goal ${fertig ? 'fertig' : ''}"><div class="goalzeile"><span class="pfeil leise">•</span>${kopf}</div>${g.info ? `<div class="tm einr">${esc(g.info)}</div>` : ''}</div>`;
  const ok = g.kinder.filter(x => x.ok).length;
  return `<div class="goal klapp ${fertig ? 'fertig' : ''}">${klappKopf(id, false, kopf, g.info || `${ok} von ${zahl(g.kinder.length, 'Task', 'Tasks')}`)}
    ${klappKoerper(id, false, g.kinder.map(x => `<label class="task ${x.ok ? 'ok' : ''}"><input type="checkbox" data-k="${esc(x.key)}" ${x.ok ? 'checked' : ''}><span class="tt">${esc(x.titel)}</span><span class="tm">${x.d ? TAGE[alsDatum(x.d).getDay()] + ' ' + alsDatum(x.d).getDate() + '.' : ''}</span></label>`).join(''))}</div>`;
}
function zieleZeichnen() {
  const z = D.ziele?.[ebene], el = $('#ziele');
  if (!z || !(z.dienst?.length || z.privat?.length)) { el.innerHTML = `<div class="leer">Keine Goals ${ebene === 'jahr' ? 'für dieses Jahr' : 'in diesem Zeitraum'}.</div>`; return; }
  const alle = [...z.dienst, ...z.privat], fertigN = alle.filter(g => g.ok || g.p >= 100).length;
  const kopf = `<div class="gesamtzeile">${ring(schnitt(alle), 'var(--gold)', true)}<div><b>${esc(z.name)}</b>
    <div class="klein">${fertigN} von ${zahl(alle.length, 'Goal', 'Goals')} erreicht</div>
    <div class="klein leise">${KAT.map(k => `${k.i} ${k.n} ${schnitt(z[k.k])} %`).join(' · ')}</div></div></div>`;
  const teile = KAT.map(k => {
    const l = z[k.k], offen = l.filter(g => !(g.ok || g.p >= 100)), fertig = l.filter(g => g.ok || g.p >= 100), id = `z-${ebene}-${k.k}`, p = schnitt(l);
    const inhalt = (offen.map(g => goalZeile(g, k.f)).join('') || '<div class="leer">Alles erreicht 🎉</div>')
      + (fertig.length ? `<div class="klapp unter">${klappKopf(id + '-fertig', false, '<span class="kname">Erreicht</span>', zahl(fertig.length, 'Goal', 'Goals'))}${klappKoerper(id + '-fertig', false, fertig.map(g => goalZeile(g, k.f)).join(''))}</div>` : '');
    return `<div class="klapp abschnitt" style="--f:${k.f}">${klappKopf(id, true, `<span class="kname">${k.i} ${k.n}</span>${leiste(p, k.f)}<span class="gp">${p} %</span>`, `${zahl(l.length, 'Goal', 'Goals')}, ${offen.length} offen`)}${klappKoerper(id, true, l.length ? inhalt : '<div class="leer">Keine Goals</div>')}</div>`;
  }).join('');
  el.innerHTML = kopf + teile;
  klappBinden(el); hakenBinden(el);
}

// ---------- Schlaf, Apps ----------
function schlafZeichnen() {
  const l = (D.schlaf || []).slice(0, 14).reverse();
  $('#schlaf').innerHTML = l.map(s => { const h = s.min / 60; return `<div class="s ${h >= 7 ? 'gut' : h < 6 ? 'wenig' : ''}" style="height:${Math.min(100, 100 * h / 11)}%" data-t="${alsDatum(s.d).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' })}\n${dauerText(s.min)}${s.von ? '\n' + s.von.slice(11, 16) + '–' + (s.bis || '').slice(11, 16) : ''}"></div>`; }).join('')
    || '<div class="leer">Noch keine Schlafdaten von der Uhr.</div>';
}
function appsZeichnen() { $('#apps').innerHTML = D.apps.map(a => `<a href="${esc(a.url)}" target="_blank" rel="noopener">${a.icon} ${esc(a.name)}</a>`).join(''); }

// ---------- Dialog ----------
function dialog(titel, html, ok, weg) {
  const d = $('#dlg'); $('#dlgtitel').textContent = titel; $('#dlginhalt').innerHTML = html;
  $('#dlgweg').hidden = !weg; $('#dlgweg').onclick = () => { if (confirm('Wirklich löschen?')) { weg(); d.close(); } };
  $('#dlgab').onclick = () => d.close();
  $('#dlgform').onsubmit = ev => {
    ev.preventDefault();
    const f = {}; $$('#dlginhalt [name]').forEach(x => f[x.name] = x.type === 'checkbox' ? x.checked : x.value);
    if (ok(f) !== false) d.close();
  };
  d.showModal(); setTimeout(() => $('#dlginhalt input:not([type=checkbox]), #dlginhalt select')?.focus(), 30);
}

// ---------- alles zeichnen ----------
function alles() {
  const st = new Date(D.stand);
  $('#stand').textContent = `Daten von ${st.toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`;
  termineZeichnen(); jetztZeichnen(); kuchen(); tasksZeichnen(); zieleZeichnen(); schlafZeichnen(); appsZeichnen(); countdowns();
}
