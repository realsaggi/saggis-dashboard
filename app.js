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
  alles(); seiteZeigen(seite); takt(); setInterval(takt, 1000);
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
  if (helferAn) { await abgleichen(); liveHeute(); if (!tagLive) tagLaden(); }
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
function senden(p, b) { LS.set('warteschlange', [...LS.get('warteschlange', []), { id: Date.now() + '-' + Math.random().toString(36).slice(2, 7), p, b }]); helferAn ? abgleichen() : melden('Gemerkt – wird übertragen, sobald der PC erreichbar ist.'); }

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
  svg += `<text x="100" y="96" text-anchor="middle" fill="#e8ecf2" font-size="22" font-weight="700">${Math.round(100 * dienst / ges)} %</text><text x="100" y="114" text-anchor="middle" fill="#8b95a7" font-size="10">dienstlich</text>`;
  $('#kuchen').innerHTML = ord.length ? svg : '<text x="100" y="104" text-anchor="middle" fill="#8b95a7" font-size="12">noch keine Daten</text>';
  $$('#kuchen path').forEach(p => p.onclick = () => zeitAufklappen(true));
  // Kacheln je Gruppe (Zeit pro Tag, Anteil, Balken)
  const pro = zeitraum > 1 ? '<span class="leise klein"> /Tag</span>' : '';
  $('#legende').innerHTML = ord.map(gr => `<button type="button" class="zkachel" style="--f:${FARBE[gr]}" data-gr="${gr}" title="Aufklappen: Beruflich · Goals · Privat">
      <span class="zkname"><i></i>${GNAME[gr]}</span><span class="zkzeit">${dauerText(g[gr].m / zeitraum)}${pro}</span>
      <span class="zkbalken"><i style="width:${Math.round(100 * g[gr].m / ges)}%"></i></span><span class="zkp">${Math.round(100 * g[gr].m / ges)} %</span></button>`).join('')
    || '<div class="leer">Für diesen Zeitraum ist noch nichts erfasst.</div>';
  $$('#legende .zkachel').forEach(k => k.onclick = () => zeitAufklappen(true));
  // Balken je Tag mit Tagesnamen
  const n = zeitraum === 1 ? 7 : zeitraum, tage = (D.tage || []).slice(-n), max = 24 * 60;
  $('#balken').innerHTML = tage.map(t => { const q = t.d === iso(new Date()) ? summeHeute() : t.summe; const gg = {}; for (const [k, m] of Object.entries(q)) { const gr = gruppeVon(k); if (gr === 'schlaf' && !mitS) continue; gg[gr] = (gg[gr] || 0) + m; }
    const tip = `${TAGE[alsDatum(t.d).getDay()]} ${alsDatum(t.d).getDate()}.${alsDatum(t.d).getMonth() + 1}.\n` + ['unterricht', 'beruflich', 'privat', 'schlaf'].filter(x => gg[x]).map(x => `${GNAME[x]} ${dauerText(gg[x])}`).join('\n');
    return `<div class="b ${t.d === iso(new Date()) ? 'heute' : ''}" style="height:100%" data-t="${esc(tip)}">${['unterricht', 'beruflich', 'privat', 'schlaf'].filter(x => gg[x]).map(x => `<span style="height:${100 * gg[x] / max}%;background:${FARBE[x]}"></span>`).join('')}</div>`; }).join('');
  $('#balkenachse').innerHTML = tage.map(t => `<span>${n > 10 ? (alsDatum(t.d).getDate() % 5 ? '' : alsDatum(t.d).getDate() + '.') : TAGE[alsDatum(t.d).getDay()]}</span>`).join('');
  zeitKlappZeichnen(g, ges);
}

// ---------- Aufklappen: links Beruflich, Mitte Goals, rechts Privat ----------
function zeitAufklappen(auf) { klapp['zeit-auf'] = auf ?? !klapp['zeit-auf']; LS.set('klapp', klapp); kuchen(); if (klapp['zeit-auf']) $('#zeitklapp').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
function zeitKlappZeichnen(g, ges) {
  const auf = !!klapp['zeit-auf'], el = $('#zeitklapp'), j = iso(new Date());
  const kopf = `<button type="button" class="zeitknopf ${auf ? 'auf' : ''}" aria-expanded="${auf}" id="zeitknopf">
    <span class="pfeil">${auf ? '▾' : '▸'}</span><span>💼 Beruflich</span><span class="zk-mitte">🎯 Goals</span><span>🏡 Privat</span>
    <span class="hinweis">${auf ? 'zuklappen' : 'aufklappen – Zeit, Tasks und Goals im Detail'}</span></button>`;
  if (!auf) { el.innerHTML = kopf; $('#zeitknopf').onclick = () => zeitAufklappen(false || !klapp['zeit-auf']); return; }
  const zeile = (k, m, f) => `<div class="zzeile"><span>${esc(D.kat[k] || k)}</span><span class="zzbalken"><i style="width:${Math.max(2, Math.round(100 * m / ges))}%;background:${f}"></i></span><span class="zzwert">${dauerText(m / zeitraum)}</span></div>`;
  const zeiten = grs => grs.flatMap(gr => Object.entries(g[gr]?.k || {}).map(([k, m]) => [k, m, katFarbe(k)])).sort((a, b) => b[1] - a[1]);
  const mins = grs => grs.reduce((a, gr) => a + (g[gr]?.m || 0), 0);
  const tasksVon = dn => woTasks().filter(t => !!t.dienst === dn);
  const spalte = (kat, grs, seite) => {
    const zt = zeiten(grs), m = mins(grs), w = tasksVon(kat.k === 'dienst'), h = w.filter(t => istHeute(t, j)), zh = zahlen(h), zw = zahlen(w);
    const offen = h.filter(t => !t.ok).sort((a, b) => (b.spaet ? 1 : 0) - (a.spaet ? 1 : 0)).slice(0, 6);
    return `<div class="zspalte ${seite}" style="--f:${kat.f}">
      <div class="zskopf"><span class="zsname">${kat.i} ${kat.n}</span><span class="zszeit">${dauerText(m / zeitraum)}${zeitraum > 1 ? '<small> /Tag</small>' : ''}</span><span class="leise klein">${Math.round(100 * m / ges)} % der erfassten Zeit</span></div>
      <h4>⏱ Zeit nach Kategorie</h4>${zt.map(([k, mm, f]) => zeile(k, mm, f)).join('') || '<div class="leer">Keine Zeit erfasst.</div>'}
      <h4>✅ Tasks</h4>
      <div class="zsringe"><div>${ring(zh.p, kat.f)}<span>Heute<br><b>${zh.ok}/${zh.n}</b></span></div><div>${ring(zw.p, kat.f)}<span>Woche<br><b>${zw.ok}/${zw.n}</b></span></div></div>
      ${offen.length ? `<ul class="zsliste">${offen.map(t => `<li class="${t.spaet ? 'spaet' : ''}">${t.spaet ? '!' : '○'} ${esc(t.titel)}</li>`).join('')}</ul>` : '<div class="leer">Heute nichts offen 🎉</div>'}
    </div>`;
  };
  const zw = D.ziele?.woche || { dienst: [], privat: [] }, alleG = [...zw.dienst, ...zw.privat];
  const offeneG = alleG.filter(x => !(x.ok || x.p >= 100)).sort((a, b) => b.p - a.p).slice(0, 7);
  const mitte = `<div class="zspalte mittig" style="--f:var(--gold)">
    <div class="zskopf"><span class="zsname">🎯 Goals der Woche</span><span class="zszeit">${schnitt(alleG)} %</span><span class="leise klein">${alleG.filter(x => x.ok || x.p >= 100).length} von ${zahl(alleG.length, 'Goal', 'Goals')} erreicht</span></div>
    <div class="zsgoalringe">${KAT.map(c => `<div>${ring(schnitt(zw[c.k] || []), c.f, true)}<span>${c.i} ${c.n}</span></div>`).join('')}</div>
    <h4>Als Nächstes</h4>
    ${offeneG.map(x => `<div class="zzeile goalz"><span>${B_ICON[x.bereich] || '•'} ${esc(x.titel)}</span><span class="zzbalken"><i style="width:${Math.max(2, x.p)}%;background:${DIENST_B.includes(x.bereich) ? 'var(--beruflich)' : 'var(--privat)'}"></i></span><span class="zzwert">${x.p} %</span></div>`).join('') || '<div class="leer">Alle Goals erreicht 🎉</div>'}
    <button type="button" class="klein still zsweiter" id="zuGoals">alle Goals ansehen ↓</button>
  </div>`;
  el.innerHTML = kopf + `<div class="zeitdetail">${spalte(KAT[0], ['unterricht', 'beruflich'], 'links')}${mitte}${spalte(KAT[1], ['privat'].concat($('#mitSchlaf').checked ? ['schlaf'] : []), 'rechts')}</div>`;
  $('#zeitknopf').onclick = () => zeitAufklappen(false);
  $('#zuGoals').onclick = () => $('#ziele').closest('.karte').scrollIntoView({ behavior: 'smooth', block: 'start' });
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
  return `<div role="button" tabindex="0" class="klappkopf" data-klapp="${esc(id)}" aria-expanded="${auf}">
    <span class="pfeil">${auf ? '▾' : '▸'}</span>${inhalt}<span class="hinweis">${esc(hinweis || '')}${hinweis ? ' · ' : ''}${auf ? 'zuklappen' : 'aufklappen'}</span></div>`;
}
const klappKoerper = (id, std, html) => `<div class="klappkoerper" ${istAuf(id, std) ? '' : 'hidden'}>${html}</div>`;
function klappBinden(wurzel) {
  wurzel.querySelectorAll('[data-klapp]').forEach(b => b.onkeydown = e => { if (e.target === b && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); b.click(); } });
  wurzel.querySelectorAll('[data-klapp]').forEach(b => b.onclick = e => {
    if (e.target.closest('.stift')) return;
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
  tasksZeichnen(); zieleZeichnen(); heuteKarteZeichnen(); if (klapp['zeit-auf']) kuchen();
}
function hakenBinden(wurzel) {
  wurzel.querySelectorAll('.stift').forEach(b => b.onclick = e => { e.preventDefault(); e.stopPropagation(); bearbeiten(b.dataset.s); });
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
    return `<label class="task ${t.ok ? 'ok' : ''} ${t.spaet && !t.ok ? 'spaet' : ''}"><input type="checkbox" ${t.ok ? 'checked' : ''} data-k="${esc(t.key)}"><span class="tt">${esc(t.titel)}${t.goal ? `<span class="tm">🎯 ${esc(t.goal)}</span>` : ''}</span><span class="tm">${t.spaet && !t.ok ? 'überfällig · ' : ''}${wann}</span>${stift(t.key)}</label>`;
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
$('#goalNeu').onclick = () => goalNeu();
$$('#zielreiter button').forEach(b => b.onclick = () => { $$('#zielreiter button').forEach(x => x.classList.toggle('an', x === b)); ebene = b.dataset.e; zieleZeichnen(); });
const schnitt = l => l.length ? Math.round(l.reduce((s, g) => s + g.p, 0) / l.length) : 0;
function goalZeile(g, f) {
  const id = `g-${ebene}-${g.id}`, fertig = g.ok || g.p >= 100;
  const kopf = `<span class="gtitel ${g.eigen && g.ok ? 'durch' : ''}">${esc(g.titel)}</span>${leiste(g.p, f)}<span class="gp">${g.p} %</span>${g.id === 'vorb' ? '<span class="stift-platz"></span>' : stift('z:' + g.id)}`;
  if (g.tage) return `<div class="goal ${fertig ? 'fertig' : ''}"><div class="goalzeile"><span class="pfeil leise">•</span>${kopf}</div>
    <div class="tagknoepfe">${g.tage.map(t => `<button type="button" class="tagknopf ${t.ok ? 'ok' : ''} ${t.d === iso(new Date()) ? 'heute' : ''}" data-v="v:${t.d}" data-ok="${t.ok ? 1 : 0}" title="${t.name} ${t.ok ? 'vorbereitet' : 'noch nicht vorbereitet'}">${t.ok ? '✓ ' : ''}${t.name.slice(0, 2)}</button>`).join('')}<span class="tm">${esc(g.info)}</span></div></div>`;
  if (g.eigen) return `<div class="goal ${fertig ? 'fertig' : ''}"><label class="goalzeile"><input type="checkbox" data-k="${esc(g.eigen)}" ${g.ok ? 'checked' : ''}>${kopf}</label></div>`;
  if (!g.kinder.length) return `<div class="goal ${fertig ? 'fertig' : ''}"><div class="goalzeile"><span class="pfeil leise">•</span>${kopf}</div>${g.info ? `<div class="tm einr">${esc(g.info)}</div>` : ''}</div>`;
  const ok = g.kinder.filter(x => x.ok).length;
  return `<div class="goal klapp ${fertig ? 'fertig' : ''}">${klappKopf(id, false, kopf, g.info || `${ok} von ${zahl(g.kinder.length, 'Task', 'Tasks')}`)}
    ${klappKoerper(id, false, g.kinder.map(x => `<label class="task ${x.ok ? 'ok' : ''}"><input type="checkbox" data-k="${esc(x.key)}" ${x.ok ? 'checked' : ''}><span class="tt">${esc(x.titel)}</span><span class="tm">${x.d ? TAGE[alsDatum(x.d).getDay()] + ' ' + alsDatum(x.d).getDate() + '.' : ''}</span>${stift(x.key)}</label>`).join(''))}</div>`;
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

// ---------- Goals und Tasks bearbeiten (✎) ----------
// Änderungen gelten sofort im Dashboard und gehen über den Helfer an Saggis Time (ist der PC aus, wartet die Änderung ⏳).
const DIENST_B = ['dienst', 'noten', 'projekte', 'technik'];
const bereiche = () => D.bereiche || [['dienst', 'Dienstliche Ziele'], ['noten', 'Noten'], ['projekte', 'Projekte'], ['technik', 'Fortbildung'], ['selbst', 'Self-Improvement'],
  ['parenting', 'Saggis Parenting'], ['sozial', 'Saggis Social'], ['finanzen', 'Saggis Finanzen'], ['haushalt', 'Saggis Haushalt'], ['reise', 'Saggis Reisen'],
  ['gesundheit', 'Saggis Gesundheit'], ['training', 'Saggis Training'], ['freizeit', 'Saggis Freizeit'], ['privat', 'Sonstiges Privates']].map(([b, name]) => ({ b, name, dienst: DIENST_B.includes(b) }));
const B_ICON = { dienst: '💼', noten: '📝', projekte: '🚌', technik: '💻', selbst: '🌱', parenting: '🧸', sozial: '💬', finanzen: '💶', haushalt: '🧹', reise: '✈️', gesundheit: '❤️', training: '🏋️', freizeit: '🎮', privat: '🏡' };
const STATUS = ['offen', 'in Arbeit', 'wartet', 'erledigt', 'entfällt'];

// Welche Einträge lassen sich ändern: eigene Tasks (t:), Goals (z:) und Schritte eines Goals (s:ID:… → das Goal)
function stift(key) {
  if (!/^(t|z|s):\d/.test(key || '')) return '<span class="stift-platz"></span>';
  return `<button type="button" class="stift" data-s="${esc(key)}" title="${key.startsWith('t:') ? 'Task' : 'Goal'} bearbeiten" aria-label="bearbeiten">✎</button>`;
}
function bearbeiten(key) {
  if (key.startsWith('t:')) return taskDialog(key);
  const id = key.split(':')[1]; goalDialog(id);
}
const alleGoalListen = () => Object.values(D.ziele || {}).flatMap(z => [z.dienst || [], z.privat || []]);
const goalVon = id => alleGoalListen().flat().find(g => String(g.id) === String(id));
const bereichAuswahl = sel => ['Beruflich', 'Privat'].map((n, i) => `<optgroup label="${i ? '🏡' : '💼'} ${n}">${bereiche().filter(b => b.dienst === !i)
  .map(b => `<option value="${b.b}" ${b.b === sel ? 'selected' : ''}>${B_ICON[b.b] || ''} ${esc(b.name)}</option>`).join('')}</optgroup>`).join('');

function goalDialog(id) {
  const g = goalVon(id); if (!g) return melden('Dieses Goal ist gerade nicht in den Daten.', true);
  dialog('Goal bearbeiten', `
    <label>Titel<input name="titel" required value="${esc(g.titel)}"></label>
    <div class="zwei"><label>Kategorie<select name="bereich">${bereichAuswahl(g.bereich)}</select></label>
    <label>Status<select name="status">${STATUS.map(s => `<option ${s === (g.status || (g.ok ? 'erledigt' : 'offen')) ? 'selected' : ''}>${s}</option>`).join('')}</select></label></div>
    <label>Frist (optional)<input type="date" name="faellig" value="${esc(g.faellig || '')}"></label>
    ${g.fest ? '<p class="klein leise">Dieses Goal kommt aus Saggis Teachings (Noten). Titel und Frist pflegst du besser dort.</p>' : ''}
    <p class="klein leise">💼 Beruflich = Dienstlich, Noten, Projekte, Fortbildung · alles andere 🏡 Privat.</p>`,
    f => {
      if (!f.titel.trim()) return false;
      const neu = { id: g.id, titel: f.titel.trim(), bereich: f.bereich, status: f.status, faellig: f.faellig };
      goalLokal(g.id, neu); senden('/ziel', neu); alles();
    },
    () => { goalWegLokal(g.id); senden('/ziel_weg', { id: g.id }); alles(); });
}
function goalNeu() {
  const n = { woche: 'diese Woche', monat: 'diesen Monat', jahr: 'dieses Jahr' }[ebene];
  dialog(`Neues Goal für ${n}`, `
    <label>Was willst du erreichen?<input name="titel" required placeholder="z. B. Car-Play-Modul einbauen"></label>
    <label>Kategorie<select name="bereich">${bereichAuswahl('privat')}</select></label>`,
    f => {
      if (!f.titel.trim()) return false;
      const tmp = 'neu' + Date.now(), z = D.ziele[ebene] || (D.ziele[ebene] = { name: n, dienst: [], privat: [], liste: [] });
      (DIENST_B.includes(f.bereich) ? z.dienst : z.privat).unshift({ id: tmp, titel: f.titel.trim(), bereich: f.bereich, p: 0, info: '⏳ wird angelegt', kinder: [], eigen: null, ok: false, status: 'offen', faellig: '', neu: true });
      senden('/ziel', { titel: f.titel.trim(), bereich: f.bereich, ebene }); alles();
    });
}
function goalLokal(id, f) {
  const fertig = f.status === 'erledigt';
  Object.values(D.ziele || {}).forEach(z => {
    for (const teil of ['dienst', 'privat']) {
      const i = (z[teil] || []).findIndex(g => String(g.id) === String(id)); if (i < 0) continue;
      const g = z[teil][i]; Object.assign(g, { titel: f.titel, bereich: f.bereich, status: f.status, faellig: f.faellig, ok: fertig });
      if (fertig) g.p = 100;
      z[teil].splice(i, 1);
      if (f.status !== 'entfällt') z[DIENST_B.includes(f.bereich) ? 'dienst' : 'privat'].push(g);
    }
  });
  (D.tasks?.items || []).filter(t => String(t.ziel) === String(id)).forEach(t => {
    t.bereich = f.bereich; t.dienst = DIENST_B.includes(f.bereich);
    if (t.key === 'z:' + id) { t.titel = f.titel; t.ok = fertig; } else if (t.goal) t.goal = f.titel;
  });
}
function goalWegLokal(id) {
  Object.values(D.ziele || {}).forEach(z => ['dienst', 'privat'].forEach(teil => { z[teil] = (z[teil] || []).filter(g => String(g.id) !== String(id)); }));
  if (D.tasks) D.tasks.items = D.tasks.items.filter(t => !(String(t.ziel) === String(id) && /^(z|s|g):/.test(t.key)))
    .map(t => String(t.ziel) === String(id) ? { ...t, ziel: null, goal: '', bereich: '' } : t);
}

function taskDialog(key) {
  const t = (D.tasks?.items || []).find(x => x.key === key); if (!t) return melden('Diese Task ist gerade nicht in den Daten.', true);
  const goals = ['woche', 'monat'].flatMap(e => [...(D.ziele?.[e]?.dienst || []), ...(D.ziele?.[e]?.privat || [])].map(g => ({ ...g, e })))
    .filter(g => /^\d+$/.test(String(g.id)) && g.status !== 'entfällt');
  const opt = l => l.map(g => `<option value="${g.id}" ${String(g.id) === String(t.ziel) ? 'selected' : ''}>${B_ICON[g.bereich] || ''} ${esc(g.titel)}${g.e === 'monat' ? ' (Monat)' : ''}</option>`).join('');
  dialog('Task bearbeiten', `
    <label>Was ist zu tun?<input name="titel" required value="${esc(t.titel)}"></label>
    <label>Tag (leer = irgendwann diese Woche)<input type="date" name="d" value="${esc(t.d || '')}"></label>
    <label>Gehört zum Goal<select name="ziel"><option value="">— kein Goal (zählt nach Kategorie) —</option>
      <optgroup label="💼 Beruflich">${opt(goals.filter(g => DIENST_B.includes(g.bereich)))}</optgroup>
      <optgroup label="🏡 Privat">${opt(goals.filter(g => !DIENST_B.includes(g.bereich)))}</optgroup></select></label>
    <p class="klein leise">Über das Goal landet die Task bei 💼 Beruflich oder 🏡 Privat.</p>`,
    f => {
      if (!f.titel.trim()) return false;
      const b = {}, g = goals.find(x => String(x.id) === f.ziel);
      if (f.titel.trim() !== t.titel) b.titel = t.titel = f.titel.trim();
      if (f.d !== (t.d || '')) { b.d = t.d = f.d; t.spaet = false; }
      if (f.ziel !== String(t.ziel ?? '')) {
        b.ziel = f.ziel ? +f.ziel : null; t.ziel = b.ziel; t.goal = g ? g.titel : ''; t.bereich = g ? g.bereich : ''; t.dienst = g ? DIENST_B.includes(g.bereich) : false;
        alleGoalListen().flat().forEach(x => { x.kinder = (x.kinder || []).filter(k => k.key !== key); });
        if (g) goalVon(g.id).kinder.push({ key, titel: t.titel, ok: t.ok, d: t.d || '' });
      }
      if (Object.keys(b).length) { senden('/task_aendern', { key, ...b }); alles(); }
    },
    () => {
      D.tasks.items = D.tasks.items.filter(x => x.key !== key);
      alleGoalListen().flat().forEach(x => { x.kinder = (x.kinder || []).filter(k => k.key !== key); });
      senden('/task_weg', { key }); alles();
    });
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

// ---------- Seite 2: Grafik ----------
// Alles aus denselben Daten wie Seite 1: Zeitfortschritt, Beruflich/Privat in 3D, Tempo, Woche Tag für Tag, Bereiche, Verlauf, Jahr.
let seite = location.hash === '#grafik' ? 2 : 1;
function seiteZeigen(n, push) {
  seite = n; $('.raster').hidden = n !== 1; $('#grafik').hidden = n !== 2;
  $$('#seitenwahl button').forEach(b => b.classList.toggle('an', +b.dataset.seite === n));
  if (push) history.pushState(null, '', n === 2 ? '#grafik' : location.pathname);
  if (n === 2 && D) grafikZeichnen();
  window.scrollTo(0, 0);
}
$$('#seitenwahl button').forEach(b => b.onclick = () => seiteZeigen(+b.dataset.seite, true));
window.addEventListener('popstate', () => seiteZeigen(location.hash === '#grafik' ? 2 : 1));

const istHeute = (t, j) => t.d === j || t.bis_d === j || (!t.ok && t.spaet) || (t.ok && (t.am || '').slice(0, 10) === j);
const woTasks = () => (D.tasks?.items || []).filter(t => t.haken !== false && t.gruppe === 'woche');
const FARBEN = { dienst: '#9b8cff', privat: '#4fd1a5' };

// Zahlen hochzählen lassen
function hochzaehlen(wurzel) {
  wurzel.querySelectorAll('[data-zahl]').forEach(el => {
    const ziel = +el.dataset.zahl, t0 = performance.now(), dauer = 900;
    const schritt = t => { const x = Math.min(1, (t - t0) / dauer), e = 1 - Math.pow(1 - x, 3); el.textContent = Math.round(ziel * e); if (x < 1) requestAnimationFrame(schritt); };
    requestAnimationFrame(schritt);
  });
}
// Ringe/Balken erst nach dem Einfügen füllen, damit sie sichtbar wachsen
function anwachsen(wurzel) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    wurzel.querySelectorAll('[data-dash]').forEach(c => c.setAttribute('stroke-dasharray', c.dataset.dash));
    wurzel.querySelectorAll('[data-w]').forEach(e => e.style.width = e.dataset.w);
    wurzel.querySelectorAll('[data-hoehe]').forEach(e => e.style.setProperty('--h', e.dataset.hoehe));
    wurzel.querySelectorAll('[data-sh]').forEach(e => e.style.height = e.dataset.sh);
    wurzel.querySelectorAll('.zeichnen').forEach(e => e.classList.add('los'));
    wurzel.querySelectorAll('[data-setze]').forEach(e => e.dataset.setze.split(';').forEach(p => { const [k, v] = p.split(':'); e.style.setProperty(k, v); }));
    setTimeout(() => wurzel.querySelectorAll('.schild').forEach(s => s.classList.add('da')), ruhig.matches ? 0 : 1250);
  }));
}
function ringG(p, farbe, groesse = 120, breite = 12, mitte = '') {
  const r = (groesse - breite) / 2, u = 2 * Math.PI * r, c = groesse / 2;
  return `<svg class="gring" viewBox="0 0 ${groesse} ${groesse}" width="${groesse}" height="${groesse}" role="img" aria-label="${p} Prozent">
    <circle cx="${c}" cy="${c}" r="${r}" stroke="var(--bg2)" stroke-width="${breite}" fill="none"/>
    <circle cx="${c}" cy="${c}" r="${r}" stroke="${farbe}" stroke-width="${breite}" fill="none" stroke-linecap="round" stroke-dasharray="0 ${u.toFixed(1)}"
      data-dash="${(u * Math.min(100, Math.max(0, p)) / 100).toFixed(1)} ${u.toFixed(1)}" transform="rotate(-90 ${c} ${c})" ${p > 0 ? '' : 'opacity="0"'}/>
    ${mitte}</svg>`;
}
function restText(ms) {
  const m = Math.max(0, Math.round(ms / 60000)), t = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60);
  return t >= 2 ? `noch ${t} Tage` : t === 1 ? `noch 1 Tag ${h} h` : h ? `noch ${h} h ${m % 60} min` : `noch ${m} min`;
}

// 1) Wie viel Zeit ist schon vorbei?
function zeitFortschritt() {
  const j = new Date(), [ah, am] = (D.einst?.aufstehen || '06:30').split(':').map(Number), [sh, sm] = (D.einst?.schlafen || '23:00').split(':').map(Number);
  const tA = new Date(j); tA.setHours(ah, am, 0, 0); const tE = new Date(j); tE.setHours(sh, sm, 0, 0); if (tE <= tA) tE.setDate(tE.getDate() + 1);
  const wA = new Date(j); wA.setHours(0, 0, 0, 0); wA.setDate(wA.getDate() - (wA.getDay() + 6) % 7); const wE = new Date(wA); wE.setDate(wE.getDate() + 7);
  const mA = new Date(j.getFullYear(), j.getMonth(), 1), mE = new Date(j.getFullYear(), j.getMonth() + 1, 1);
  const yA = new Date(j.getFullYear(), 0, 1), yE = new Date(j.getFullYear() + 1, 0, 1);
  const p = (a, e) => Math.max(0, Math.min(100, Math.round(100 * (j - a) / (e - a))));
  return [
    { k: 'tag', n: 'Tag', i: '☀️', p: p(tA, tE), rest: restText(tE - j), info: `wach ${D.einst?.aufstehen || '06:30'}–${D.einst?.schlafen || '23:00'}` },
    { k: 'woche', n: 'Woche', i: '📅', p: p(wA, wE), rest: restText(wE - j), info: D.ziele?.woche?.name || '' },
    { k: 'monat', n: 'Monat', i: '🗓️', p: p(mA, mE), rest: restText(mE - j), info: j.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' }) },
    { k: 'jahr', n: 'Jahr', i: '🎆', p: p(yA, yE), rest: restText(yE - j), info: String(j.getFullYear()) },
  ];
}

function zahlen(liste) { const ok = liste.filter(t => t.ok).length; return { ok, n: liste.length, offen: liste.length - ok, p: liste.length ? Math.round(100 * ok / liste.length) : 0 }; }
function kennzahlen() {
  const j = iso(new Date()), w = woTasks(), z = D.ziele || {};
  const k = {};
  KAT.forEach(c => {
    const l = w.filter(t => (c.k === 'dienst') === !!t.dienst);
    k[c.k] = { heute: zahlen(l.filter(t => istHeute(t, j))), woche: zahlen(l), gw: z.woche ? schnitt(z.woche[c.k] || []) : 0, gm: z.monat ? schnitt(z.monat[c.k] || []) : 0,
      goals: [...(z.woche?.[c.k] || [])], spaet: l.filter(t => !t.ok && t.spaet).length };
  });
  return k;
}

// ---------- 3D-Bühnen: drehbar, mit Ansichten und schwebenden Werten ----------
const ANSICHT = { schraeg: { x: 58, z: -34 }, vorne: { x: 78, z: 0 }, oben: { x: 12, z: 0 }, seite: { x: 64, z: -72 } };
const buehneZustand = id => LS.get('b3d_' + id, { ...ANSICHT.schraeg, modus: 'wiegen' });
// Quader: Boden bei --z, Höhe --h, Farbe --f. art: voll | glas
const quader = (art, h, z = 0, tip = '', extra = '') => `<div class="quader ${art}" data-setze="--h:${Math.max(1, h).toFixed(1)}px" style="--h:0px;--z:${z.toFixed(1)}px;${extra}" ${tip ? `data-tip="${esc(tip)}"` : ''}>${['oben', 'n', 's', 'o', 'w'].map(f => `<i class="f ${f}"></i>`).join('')}</div>`;
const schild = (text, hz, kl = '') => `<div class="schild ${kl}" style="--hz:${hz.toFixed(0)}px">${text}</div>`;
function buehne(id, breite, tiefe, inhalt, hinweis) {
  const s = buehneZustand(id);
  return `<div class="szene" data-szene="${id}"><div class="buehne ${s.modus}" style="width:${breite}px;height:${tiefe}px;--rx0:${s.x}deg;--rz0:${s.z}deg">${inhalt}</div></div>
    <div class="ansichten" data-fuer="${id}" role="group" aria-label="Ansicht">
      ${[['schraeg', '◢ Schräg'], ['vorne', '▭ Vorne'], ['seite', '◣ Seite'], ['oben', '▦ Oben']].map(([a, n]) => `<button type="button" data-a="${a}">${n}</button>`).join('')}
      <button type="button" data-a="drehen" class="${s.modus === 'drehen' ? 'an' : ''}" title="Langsam rundherum drehen">🔄 Drehen</button>
    </div>${hinweis ? `<p class="klein leise mitte">${hinweis}</p>` : ''}`;
}
function buehnenBinden(wurzel) {
  wurzel.querySelectorAll('[data-szene]').forEach(sz => {
    const id = sz.dataset.szene, b = sz.querySelector('.buehne'); let start = null;
    const setzen = (s, sanft) => {
      b.classList.toggle('sanft', !!sanft); b.style.setProperty('--rx0', s.x + 'deg'); b.style.setProperty('--rz0', s.z + 'deg');
      b.classList.remove('wiegen', 'drehen', 'still'); void b.offsetWidth; b.classList.add(s.modus); LS.set('b3d_' + id, s);
      wurzel.querySelectorAll(`[data-fuer="${id}"] [data-a="drehen"]`).forEach(x => x.classList.toggle('an', s.modus === 'drehen'));
    };
    sz.onpointerdown = e => { if (e.button) return; start = { x: e.clientX, y: e.clientY, s: buehneZustand(id), weg: 0 }; sz.setPointerCapture(e.pointerId); b.classList.add('zieht'); };
    sz.onpointermove = e => {
      if (!start) return; start.weg = Math.hypot(e.clientX - start.x, e.clientY - start.y);
      const s = { x: Math.max(8, Math.min(82, start.s.x - (e.clientY - start.y) * 0.3)), z: start.s.z + (e.clientX - start.x) * 0.45, modus: 'still' };
      b.style.setProperty('--rx0', s.x + 'deg'); b.style.setProperty('--rz0', s.z + 'deg'); start.neu = s;
    };
    sz.onpointerup = sz.onpointercancel = () => { if (!start) return; window._gezogen = start.weg > 6; b.classList.remove('zieht'); if (start.neu) setzen(start.neu); start = null; };
    wurzel.querySelectorAll(`[data-fuer="${id}"] button`).forEach(k => k.onclick = () => {
      const alt = buehneZustand(id);
      setzen(k.dataset.a === 'drehen' ? { ...alt, modus: alt.modus === 'drehen' ? 'wiegen' : 'drehen' } : { ...ANSICHT[k.dataset.a], modus: 'wiegen' }, true);
    });
  });
}

const reihenLegende = (a, b) => `<div class="legende-g"><span><i class="voll" style="--f:${FARBEN.dienst}"></i>💼 Beruflich (${a})</span><span><i class="voll" style="--f:${FARBEN.privat}"></i>🏡 Privat (${b})</span></div>`;
// 2) Beruflich und Privat als 3D-Säulen
function saeulen3d(k) {
  const spalten = [['heute', 'Tasks heute'], ['woche', 'Tasks Woche'], ['gw', 'Goals Woche'], ['gm', 'Goals Monat']], H = 120, Z = 92, R = 100;
  let html = '';
  KAT.forEach((c, r) => spalten.forEach(([s, n], i) => {
    const x = k[c.k][s], v = typeof x === 'object' ? x.p : x, h = Math.max(2, H * v / 100);
    const tip = `${c.i} ${c.n} · ${n}\n${v} % erledigt${typeof x === 'object' ? `\n${x.ok} von ${x.n} Tasks, ${x.offen} offen` : ''}`;
    html += `<div class="zelle" style="left:${i * Z + 22}px;top:${r * R + 24}px;--f:${FARBEN[c.k]}">${quader('glas', H, 0, tip)}${quader('voll', h, 0, tip)}${schild(`${v}<small>%</small>`, h + 14)}</div>`;
  }));
  const boden = spalten.map(([, n], i) => `<span class="bodentext" style="left:${i * Z + 6}px;top:${2 * R + 22}px">${n}</span>`).join('')
;
  const tabelle = `<details class="tabelle"><summary>▸ Zahlen als Tabelle</summary><table class="werte"><thead><tr><th></th>${spalten.map(([, n]) => `<th>${n}</th>`).join('')}</tr></thead><tbody>${KAT.map(c => `<tr><th><span class="punkt-f" style="background:${FARBEN[c.k]}"></span>${c.i} ${c.n}</th>${spalten.map(([s]) => { const x = k[c.k][s]; return `<td><b>${typeof x === 'object' ? x.p : x} %</b>${typeof x === 'object' ? `<small>${x.ok}/${x.n}</small>` : ''}</td>`; }).join('')}</tr>`).join('')}</tbody></table></details>`;
  return buehne('saeulen', 4 * Z + 22, 2 * R + 40, boden + html, 'Säule = erledigt · Glas = 100 % · ziehen zum Drehen, Säule antippen für Details') + reihenLegende('hinten', 'vorn') + tabelle;
}

// 4) Diese Woche als 3D-Türme: je Tag ein Turm Beruflich und einer Privat (unten erledigt, oben offen als Glas)
function wocheTuerme() {
  const w = woTasks(), j = iso(new Date()), mo = new Date(); mo.setHours(12, 0, 0, 0); mo.setDate(mo.getDate() - (mo.getDay() + 6) % 7);
  const tage = [...Array(7)].map((_, i) => { const d = new Date(mo); d.setDate(d.getDate() + i); return iso(d); });
  const ohne = w.filter(t => !t.d || t.d < tage[0] || t.d > tage[6]);
  const max = Math.max(1, ...tage.flatMap(d => KAT.map(c => w.filter(t => t.d === d && (c.k === 'dienst') === !!t.dienst).length)));
  const E = Math.min(30, 150 / max), Z = 88, R = 104;
  let html = '';
  tage.forEach((d, i) => {
    const name = TAGE[alsDatum(d).getDay()];
    html += `<span class="bodenfeld ${d === j ? 'heute' : ''}" style="left:${i * Z + 6}px;top:6px;width:${Z - 8}px;height:${2 * R + 4}px"></span>`
      + `<span class="bodentext tag ${d === j ? 'heute' : ''}" style="left:${i * Z + 8}px;top:${2 * R + 18}px">${name} ${alsDatum(d).getDate()}.</span>`;
    KAT.forEach((c, r) => {
      const l = w.filter(t => t.d === d && (c.k === 'dienst') === !!t.dienst), ok = l.filter(t => t.ok).length, of = l.length - ok;
      if (!l.length) return;
      const tip = `${name} ${alsDatum(d).getDate()}. · ${c.i} ${c.n}\n${ok} erledigt, ${of} offen\n${l.slice(0, 6).map(t => (t.ok ? '✓ ' : '○ ') + t.titel).join('\n')}${l.length > 6 ? '\n…' : ''}`;
      html += `<div class="zelle klein3d" style="left:${i * Z + 18}px;top:${r * R + 26}px;--f:${FARBEN[c.k]};--w:48px">
        ${ok ? quader('voll', ok * E, 0, tip) : ''}${of ? quader('glas offen', of * E, ok * E, tip) : ''}${schild(`${ok}/${l.length}`, l.length * E + 12, 'klein')}</div>`;
    });
  });
  const ohneTeile = KAT.flatMap(c => { const l = ohne.filter(t => (c.k === 'dienst') === !!t.dienst), ok = l.filter(t => t.ok).length; return [[c, 'ok', ok], [c, 'offen', l.length - ok]]; }).filter(x => x[2]);
  return reihenLegende('hintere Reihe', 'vordere Reihe') + buehne('woche', 7 * Z + 10, 2 * R + 12, html, 'Turm = Tasks des Tages · voll = erledigt · Glas = offen · Turm antippen zeigt die Tasks')
    + (ohne.length ? `<div class="ohnetag"><div class="klein"><b>Ohne festen Tag</b> (Woche, Monatsziele, Überfälliges): ${ohne.filter(t => t.ok).length} von ${ohne.length} erledigt</div>
    <div class="querbalken">${ohneTeile.map(([c, a, n]) => `<span class="${a}" style="--f:${FARBEN[c.k]}" data-w="${100 * n / ohne.length}%" data-tip="${c.i} ${c.n} ${a === 'ok' ? 'erledigt' : 'offen'}: ${n}">${n >= 3 ? n : ''}</span>`).join('')}</div></div>` : '')
    + `<div class="legende-g"><span><i class="voll" style="--f:${FARBEN.dienst}"></i>💼 erledigt</span><span><i class="hohl" style="--f:${FARBEN.dienst}"></i>💼 offen</span><span><i class="voll" style="--f:${FARBEN.privat}"></i>🏡 erledigt</span><span><i class="hohl" style="--f:${FARBEN.privat}"></i>🏡 offen</span></div>`;
}

// 5) Goals nach Bereich: Karten zum Umdrehen (vorne Ring, hinten die Goals)
let grafikEbene = 'woche';
function bereichKacheln() {
  const z = D.ziele?.[grafikEbene]; if (!z) return '<div class="leer">Keine Goals.</div>';
  const g = {}; [...z.dienst, ...z.privat].forEach(x => (g[x.bereich] = g[x.bereich] || []).push(x));
  const namen = Object.fromEntries(bereiche().map(b => [b.b, b.name]));
  return Object.entries(g).sort((a, b) => DIENST_B.includes(b[0]) - DIENST_B.includes(a[0]) || schnitt(b[1]) - schnitt(a[1])).map(([b, l], i) => {
    const p = schnitt(l), f = DIENST_B.includes(b) ? FARBEN.dienst : FARBEN.privat, ok = l.filter(x => x.ok || x.p >= 100).length;
    return `<div class="bkachel kipp" style="--f:${f};animation-delay:${i * 60}ms" tabindex="0" role="button" aria-label="${esc(namen[b] || b)}: ${p} Prozent. Umdrehen zeigt die Goals">
      <div class="binnen">
        <div class="bseite vorn">${ringG(p, f, 74, 8, `<text x="37" y="37" dy=".1em" text-anchor="middle" class="bicon">${B_ICON[b] || '•'}</text>`)}
          <div><div class="bname">${esc(namen[b] || b)}</div><div class="bp"><span data-zahl="${p}">0</span> %</div><div class="klein leise">${ok} von ${zahl(l.length, 'Goal', 'Goals')} erreicht</div><div class="umdrehen">↻ Goals ansehen</div></div></div>
        <div class="bseite hinten"><div class="bname">${B_ICON[b] || ''} ${esc(namen[b] || b)}</div>
          ${l.map(x => `<div class="bgoal"><span>${esc(x.titel)}</span><span class="bgl"><i style="width:${x.p}%;background:${f}"></i></span><b>${x.p} %</b></div>`).join('')}</div>
      </div></div>`;
  }).join('');
}
function kartenBinden(wurzel) {
  wurzel.querySelectorAll('.bkachel').forEach(k => {
    const um = () => k.classList.toggle('gedreht');
    k.onclick = um; k.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); um(); } };
  });
}

// Karten neigen sich zur Maus (nur mit Maus, nicht bei „weniger Bewegung“)
const ruhig = matchMedia('(prefers-reduced-motion: reduce)');
function kippenBinden(wurzel) {
  wurzel.querySelectorAll('.kipp').forEach(k => {
    k.onpointermove = e => {
      if (e.pointerType !== 'mouse' || ruhig.matches) return;
      const r = k.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
      k.style.setProperty('--ky', (x * 14).toFixed(1) + 'deg'); k.style.setProperty('--kx', (-y * 14).toFixed(1) + 'deg');
      k.style.setProperty('--gx', ((x + .5) * 100).toFixed(0) + '%'); k.style.setProperty('--gy', ((y + .5) * 100).toFixed(0) + '%'); k.classList.add('kippt');
    };
    k.onpointerleave = () => { k.style.setProperty('--kx', '0deg'); k.style.setProperty('--ky', '0deg'); k.classList.remove('kippt'); };
  });
}

// Infos zum Antippen oder Drüberfahren (ersetzt title, geht auch am Handy)
function tippBinden() {
  if (window._tipp) return; window._tipp = true;
  const t = document.createElement('div'); t.id = 'tipp'; t.hidden = true; t.setAttribute('role', 'tooltip'); document.body.appendChild(t);
  let zu = null;
  const zeigen = (el, x, y) => {
    t.textContent = el.dataset.tip; t.hidden = false;
    const b = t.offsetWidth, h = t.offsetHeight; t.style.left = Math.max(8, Math.min(innerWidth - b - 8, x + 14)) + 'px'; t.style.top = Math.max(8, y - h - 14 < 8 ? y + 18 : y - h - 14) + 'px';
  };
  document.addEventListener('pointermove', e => { const el = e.target.closest?.('[data-tip]'); if (e.pointerType !== 'mouse') return; if (el && $('#grafik') && !$('#grafik').hidden) zeigen(el, e.clientX, e.clientY); else t.hidden = true; });
  document.addEventListener('click', e => { const el = e.target.closest?.('[data-tip]'); if (!el || $('#grafik').hidden || window._gezogen) { window._gezogen = false; return; } zeigen(el, e.clientX, e.clientY); clearTimeout(zu); zu = setTimeout(() => t.hidden = true, 3500); });
  document.addEventListener('scroll', () => t.hidden = true, { passive: true });
}

// Sprungleiste oben auf Seite 2
const ABSCHNITTE = [['g-stand', '🎯 Stand'], ['g-zeit', '⏳ Zeit'], ['g-3d', '🧊 3D'], ['g-tempo', '🏁 Tempo'], ['g-woche', '📆 Woche'], ['g-heute', '✅ Heute'], ['g-bereiche', '🗂️ Bereiche'], ['g-verlauf', '📈 Verlauf'], ['g-jahr', '🎆 Jahr']];
function sprungleiste() {
  return `<nav class="sprung" aria-label="Abschnitte">${ABSCHNITTE.map(([id, n]) => `<button type="button" data-ziel="${id}">${n}</button>`).join('')}</nav>`;
}
function sprungBinden(wurzel) {
  wurzel.querySelectorAll('.sprung button').forEach(b => b.onclick = () => document.getElementById(b.dataset.ziel)?.scrollIntoView({ behavior: ruhig.matches ? 'auto' : 'smooth', block: 'start' }));
  const knoepfe = Object.fromEntries([...wurzel.querySelectorAll('.sprung button')].map(b => [b.dataset.ziel, b]));
  window._beob?.disconnect();
  window._beob = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) Object.values(knoepfe).forEach(b => b.classList.toggle('an', b === knoepfe[e.target.id])); }), { rootMargin: '-45% 0px -50% 0px' });
  ABSCHNITTE.forEach(([id]) => { const s = document.getElementById(id); if (s) window._beob.observe(s); });
}

// 3) Tempo: liegst du vor oder hinter der Zeit?
function tempo(k, zeit) {
  const woche = zeit.find(z => z.k === 'woche').p;
  return KAT.map(c => {
    const p = k[c.k].woche.p, diff = p - woche, winkel = -90 + 180 * Math.min(100, p) / 100, zw = -90 + 180 * woche / 100;
    const urteil = Math.abs(diff) < 5 ? ['im Plan', '⚖️'] : diff > 0 ? [`${diff} % vor der Zeit`, '🚀'] : [`${-diff} % hinter der Zeit`, '🐢'];
    return `<div class="tacho" style="--f:${FARBEN[c.k]}"><div class="tachoname">${c.i} ${c.n}</div>
      <svg viewBox="0 0 200 118" class="tachosvg" role="img" aria-label="${c.n}: ${p} Prozent erledigt, Woche zu ${woche} Prozent vorbei">
        <path d="M20 100 A80 80 0 0 1 180 100" stroke="var(--bg2)" stroke-width="16" fill="none" stroke-linecap="round"/>
        <path class="zeichnen" pathLength="100" d="M20 100 A80 80 0 0 1 180 100" stroke="${FARBEN[c.k]}" stroke-width="16" fill="none" stroke-linecap="round" style="--bis:${100 - Math.min(100, p)}"/>
        <line x1="100" y1="100" x2="100" y2="14" stroke="var(--gold)" stroke-width="2" stroke-dasharray="4 4" transform="rotate(${zw} 100 100)"/>
        <g class="nadel" style="--winkel:${winkel}deg"><line x1="100" y1="100" x2="100" y2="30" stroke="var(--text)" stroke-width="3" stroke-linecap="round"/><circle cx="100" cy="100" r="6" fill="var(--text)"/></g>
      </svg>
      <div class="tachowert"><b><span data-zahl="${p}">0</span> %</b> erledigt · Woche <b>${woche} %</b> vorbei</div>
      <div class="urteil">${urteil[1]} ${urteil[0]}</div></div>`;
  }).join('') + '<p class="klein leise mitte">Weiße Nadel = erledigte Tasks der Woche · goldene Linie = wie viel der Woche schon vorbei ist</p>';
}

// 6) Verlauf: Goals der letzten 8 Wochen und Monate des Jahres
function verlaufLinien() {
  const l = (D.verlauf?.wochen || []); if (l.length < 2) return '<div class="leer">Noch zu wenig Verlauf.</div>';
  const W = 640, H = 230, L = 40, R = 90, O = 14, U = 30, x = i => L + i * (W - L - R) / (l.length - 1), y = p => O + (H - O - U) * (1 - p / 100);
  const linie = k => l.map((w, i) => w.n ? `${i && l[i - 1].n ? 'L' : 'M'}${x(i).toFixed(1)} ${y(w[k]).toFixed(1)}` : '').join(' ');   // Wochen ohne Goals = Lücke
  const letzte = l[l.length - 1];
  let ly = { dienst: y(letzte.dienst), privat: y(letzte.privat) }; if (Math.abs(ly.dienst - ly.privat) < 18) { const m = (ly.dienst + ly.privat) / 2, o = ly.dienst <= ly.privat ? -1 : 1; ly = { dienst: m + o * 9, privat: m - o * 9 }; }
  return `<svg viewBox="0 0 ${W} ${H}" class="verlauf" role="img" aria-label="Goals der letzten 8 Wochen in Prozent">
    ${[0, 50, 100].map(p => `<line x1="${L}" x2="${W - R}" y1="${y(p)}" y2="${y(p)}" class="gitter"/><text x="${L - 8}" y="${y(p)}" dy=".32em" text-anchor="end" class="achse">${p} %</text>`).join('')}
    ${l.map((w, i) => `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" class="achse ${i === l.length - 1 ? 'jetzt' : ''}">${w.name}</text>`).join('')}
    ${KAT.map(c => `<path class="zeichnen" pathLength="100" style="--bis:0" d="${linie(c.k)}" stroke="${FARBEN[c.k]}" stroke-width="2.5" fill="none" stroke-linejoin="round"/>`).join('')}
    ${KAT.map(c => l.map((w, i) => !w.n ? '' : `<g class="punkt-hover" data-tip="${w.name} · ${c.i} ${c.n}: ${w[c.k]} %"><circle cx="${x(i)}" cy="${y(w[c.k])}" r="14" fill="transparent"/><circle cx="${x(i)}" cy="${y(w[c.k])}" r="4.5" fill="${FARBEN[c.k]}" stroke="var(--karte)" stroke-width="2"/><title>${w.name} · ${c.n}: ${w[c.k]} % (${zahl(w.n, 'Goal', 'Goals')} insgesamt)</title></g>`).join('')).join('')}
    ${KAT.map(c => `<text x="${W - R + 10}" y="${ly[c.k]}" dy=".32em" class="endlabel">${c.i} ${letzte[c.k]} %</text>`).join('')}
  </svg>`;
}
function monateBalken() {
  const l = D.verlauf?.monate || []; if (!l.length) return '';
  return `<div class="monate">${l.map(m => `<div class="monat ${m.n ? '' : 'leer'}" data-tip="${m.name}: ${m.n ? `💼 ${m.dienst} % · 🏡 ${m.privat} %` : 'keine Goals'}">
    <div class="mbalken">${KAT.map(c => `<span style="--f:${FARBEN[c.k]}" data-sh="${m.n ? Math.max(2, m[c.k]) : 0}%"></span>`).join('')}</div><div class="mname">${m.name}</div></div>`).join('')}</div>`;
}

// 7) Das Jahr in Wochen
function jahrPunkte() {
  const j = new Date(), jahr = j.getFullYear(), kw = d => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7); };
  const jetzt = kw(j), n = kw(new Date(jahr, 11, 28)), werte = Object.fromEntries((D.verlauf?.wochen || []).filter(w => w.n).map(w => [+w.p.slice(-2), w]));
  return `<div class="jahrpunkte">${[...Array(n)].map((_, i) => { const w = i + 1, v = werte[w];
    return `<span class="wp ${w < jetzt ? 'vorbei' : w === jetzt ? 'jetzt' : ''} ${v ? 'mitwert' : ''}" style="animation-delay:${i * 12}ms;${v ? `--d:${v.dienst};--p:${v.privat}` : ''}" data-tip="KW ${w}${v ? ` · 💼 ${v.dienst} % · 🏡 ${v.privat} %` : w < jetzt ? ' · vorbei' : w === jetzt ? ' · diese Woche' : ''}">${w === jetzt ? '●' : ''}</span>`; }).join('')}</div>
    <p class="klein leise">KW ${jetzt} von ${n} · ${n - jetzt} Wochen bleiben ${jahr}. Wochen mit Goals zeigen links 💼 und rechts 🏡 (je heller, desto mehr erreicht).</p>`;
}

// 8) Heute: erledigt und offen als Liste
function heuteListe() {
  const j = iso(new Date()), l = woTasks().filter(t => istHeute(t, j));
  const z = t => `<li class="${t.ok ? 'ok' : t.spaet ? 'spaet' : ''}" style="--f:${t.dienst ? FARBEN.dienst : FARBEN.privat}"><span class="hk">${t.ok ? '✓' : t.spaet ? '!' : '○'}</span>${t.dienst ? '💼' : '🏡'} ${esc(t.titel)}</li>`;
  return `<div class="heutelisten"><div><h3>✓ Heute erledigt (${l.filter(t => t.ok).length})</h3><ul>${l.filter(t => t.ok).map(z).join('') || '<li class="leer">Noch nichts – los geht’s!</li>'}</ul></div>
    <div><h3>○ Heute noch offen (${l.filter(t => !t.ok).length})</h3><ul>${l.filter(t => !t.ok).map(z).join('') || '<li class="leer">Alles erledigt 🎉</li>'}</ul></div></div>`;
}

function grafikZeichnen() {
  const k = kennzahlen(), zeit = zeitFortschritt(), el = $('#grafikinhalt');
  const alleG = D.ziele?.woche ? [...D.ziele.woche.dienst, ...D.ziele.woche.privat] : [];
  const kopf = (id, t, extra = '') => `<h2>${t}${extra}</h2>`;
  el.innerHTML = sprungleiste() + `<div class="grafikraster">
  <section id="g-stand" class="gkarte breit2 held">
    <div class="heldtext"><h2>Wo stehe ich gerade?</h2><p class="leise">${esc(new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' }))} · ${esc(D.ziele?.woche?.name || '')}</p></div>
    <div class="heldzahlen">${KAT.map(c => `<button type="button" class="heldkat kipp" style="--f:${FARBEN[c.k]}" data-ziel-seite="1" title="Zu den Tasks auf Seite 1">${ringG(k[c.k].woche.p, FARBEN[c.k], 132, 14, `<text x="66" y="62" text-anchor="middle" class="gzahl"><tspan data-zahl="${k[c.k].woche.p}">0</tspan>%</text><text x="66" y="86" text-anchor="middle" class="gklein">Tasks Woche</text>`)}
      <div><div class="heldname">${c.i} ${c.n}</div><div><b data-zahl="${k[c.k].woche.ok}">0</b> erledigt · <b>${k[c.k].woche.offen}</b> offen</div><div class="klein leise">heute ${k[c.k].heute.ok} von ${k[c.k].heute.n}${k[c.k].spaet ? ` · <span class="rot">${k[c.k].spaet} überfällig</span>` : ''}</div><div class="klein leise">Goals Woche ${k[c.k].gw} % · Monat ${k[c.k].gm} %</div><div class="weiter">zu den Tasks →</div></div></button>`).join('')}
      <button type="button" class="heldkat kipp" style="--f:var(--gold)" data-ziel-seite="1" title="Zu den Goals auf Seite 1">${ringG(schnitt(alleG), 'var(--gold)', 132, 14, `<text x="66" y="62" text-anchor="middle" class="gzahl"><tspan data-zahl="${schnitt(alleG)}">0</tspan>%</text><text x="66" y="86" text-anchor="middle" class="gklein">Goals Woche</text>`)}
      <div><div class="heldname">🎯 Gesamt</div><div><b>${alleG.filter(g => g.ok || g.p >= 100).length}</b> von ${alleG.length} Goals erreicht</div><div class="weiter">zu den Goals →</div></div></button>
    </div>
  </section>
  <section id="g-zeit" class="gkarte breit2">${kopf('g-zeit', '⏳ Wie viel Zeit ist schon vorbei?')}<div class="zeitringe">${zeit.map(z => `<div class="zeitring kipp" data-tip="${z.n}: ${z.p} % vorbei, ${100 - z.p} % noch offen · ${z.rest}">${ringG(z.p, 'var(--gold)', 104, 10, `<text x="52" y="46" text-anchor="middle" class="zicon">${z.i}</text><text x="52" y="70" text-anchor="middle" class="gzahl klein2"><tspan data-zahl="${z.p}">0</tspan>%</text>`)}
    <div class="zname">${z.n}</div><div class="zbalken"><i data-w="${z.p}%"></i></div><div class="klein"><b>${z.p} %</b> vorbei · <b>${100 - z.p} %</b> offen</div><div class="klein leise">${z.rest}</div><div class="klein leise">${esc(z.info)}</div></div>`).join('')}</div></section>
  <section id="g-3d" class="gkarte">${kopf('g-3d', '🧊 Beruflich und Privat in 3D')}${saeulen3d(k)}</section>
  <section id="g-tempo" class="gkarte">${kopf('g-tempo', '🏁 Tempo dieser Woche')}<div class="tachos">${tempo(k, zeit)}</div></section>
  <section id="g-woche" class="gkarte breit2">${kopf('g-woche', '📆 Diese Woche als 3D-Türme')}${wocheTuerme()}</section>
  <section id="g-heute" class="gkarte">${kopf('g-heute', '✅ Heute')}${heuteListe()}</section>
  <section id="g-bereiche" class="gkarte">${kopf('g-bereiche', '🗂️ Goals nach Bereich', ` <span class="reiter" id="grafikreiter"><button data-e="woche" class="${grafikEbene === 'woche' ? 'an' : ''}">Woche</button><button data-e="monat" class="${grafikEbene === 'monat' ? 'an' : ''}">Monat</button></span>`)}<p class="klein leise">Karte antippen zum Umdrehen: hinten stehen die einzelnen Goals.</p><div class="bkacheln">${bereichKacheln()}</div></section>
  <section id="g-verlauf" class="gkarte">${kopf('g-verlauf', '📈 Goals der letzten 8 Wochen')}${verlaufLinien()}<div class="legende-g"><span><i class="voll" style="--f:${FARBEN.dienst}"></i>💼 Beruflich</span><span><i class="voll" style="--f:${FARBEN.privat}"></i>🏡 Privat</span></div></section>
  <section id="g-jahr" class="gkarte">${kopf('g-jahr', `🗓️ Goals Monat für Monat ${new Date().getFullYear()}`)}${monateBalken()}<div class="legende-g"><span><i class="voll" style="--f:${FARBEN.dienst}"></i>💼 Beruflich</span><span><i class="voll" style="--f:${FARBEN.privat}"></i>🏡 Privat</span></div>
    <h3>🎆 Das Jahr in Wochen</h3>${jahrPunkte()}</section></div>`;
  $$('#grafikreiter button').forEach(b => b.onclick = () => { grafikEbene = b.dataset.e; const alt = scrollY; grafikZeichnen(); scrollTo(0, alt); });
  el.querySelectorAll('[data-ziel-seite]').forEach(b => b.onclick = () => { seiteZeigen(1, true); ($(b.title.includes('Goals') ? '#ziele' : '#tasks')).closest('.karte').scrollIntoView({ block: 'start' }); });
  buehnenBinden(el); kartenBinden(el); kippenBinden(el); tippBinden(); sprungBinden(el); anwachsen(el); hochzaehlen(el);
}

// ---------- Seite 1: Heute erledigt | Goal wählen + Tasks anlegen | Heute noch dran ----------
let goalWahl = LS.get('goalWahl', null), goalFilter = LS.get('goalFilter', 'alle');
function heuteKarteZeichnen() {
  if (!D || !$('#heutekarte')) return;
  const j = iso(new Date()), l = woTasks().filter(t => istHeute(t, j));
  const erledigt = l.filter(t => t.ok), offen = l.filter(t => !t.ok).sort((a, b) => (b.spaet ? 1 : 0) - (a.spaet ? 1 : 0) || (a.von ?? 1441) - (b.von ?? 1441));
  const zeile = t => `<label class="hzeile ${t.ok ? 'ok' : ''} ${t.spaet && !t.ok ? 'spaet' : ''}" style="--f:${t.dienst ? 'var(--beruflich)' : 'var(--privat)'}">
      ${String(t.key).startsWith('neu:') ? '<span class="warte">⏳</span>' : `<input type="checkbox" data-k="${esc(t.key)}" ${t.ok ? 'checked' : ''}>`}
      <span class="htitel">${t.dienst ? '💼' : '🏡'} ${esc(t.titel)}${t.goal ? `<small>🎯 ${esc(t.goal)}</small>` : ''}</span>
      <span class="hzeit">${t.spaet && !t.ok ? 'überfällig' : t.von != null ? zz(Math.floor(t.von / 60)) + ':' + zz(t.von % 60) : ''}</span></label>`;
  const pz2 = l.length ? Math.round(100 * erledigt.length / l.length) : 0;

  // Goals zum Auswählen (Woche und Monat, offene zuerst)
  const goals = ['woche', 'monat'].flatMap(e => [...(D.ziele?.[e]?.dienst || []), ...(D.ziele?.[e]?.privat || [])].map(g => ({ ...g, e })))
    .filter(g => /^\d+$/.test(String(g.id)) && g.status !== 'entfällt')
    .filter(g => goalFilter === 'alle' || (goalFilter === 'dienst') === DIENST_B.includes(g.bereich))
    .sort((a, b) => (a.ok || a.p >= 100) - (b.ok || b.p >= 100) || (a.e === 'woche' ? 0 : 1) - (b.e === 'woche' ? 0 : 1) || b.p - a.p);
  const g = goals.find(x => String(x.id) === String(goalWahl)) || null;
  const kachel = x => `<button type="button" class="gkachel ${String(x.id) === String(goalWahl) ? 'an' : ''} ${x.ok || x.p >= 100 ? 'fertig' : ''}" data-g="${x.id}" style="--f:${DIENST_B.includes(x.bereich) ? 'var(--beruflich)' : 'var(--privat)'}" title="${esc(x.titel)}">
      <span class="gbild">${B_ICON[x.bereich] || '🎯'}</span><span class="gtext">${esc(x.titel)}</span>
      <span class="gfort"><i style="width:${x.p}%"></i></span><span class="gzahl2">${x.p} %${x.e === 'monat' ? ' · Monat' : ''}</span></button>`;
  const detail = g ? (() => {
    const kinder = (goalVon(g.id)?.kinder || []);
    return `<div class="gdetail" style="--f:${DIENST_B.includes(g.bereich) ? 'var(--beruflich)' : 'var(--privat)'}">
      <div class="gdkopf"><span class="gdbild">${B_ICON[g.bereich] || '🎯'}</span><div><b>${esc(g.titel)}</b><div class="klein leise">${esc(g.bname || '')} · ${g.p} % ${g.info ? '· ' + esc(g.info) : ''}</div></div>${stift('z:' + g.id)}</div>
      ${kinder.length ? kinder.map(x => `<label class="hzeile ${x.ok ? 'ok' : ''}">${String(x.key).startsWith('neu:') ? '<span class="warte">⏳</span>' : `<input type="checkbox" data-k="${esc(x.key)}" ${x.ok ? 'checked' : ''}>`}<span class="htitel">${esc(x.titel)}</span><span class="hzeit">${x.d ? TAGE[alsDatum(x.d).getDay()] + ' ' + alsDatum(x.d).getDate() + '.' : ''}</span></label>`).join('') : '<div class="leer">Noch keine Tasks – leg unten die erste an.</div>'}
      <form class="gneu" id="gneu"><input name="titel" placeholder="Neue Task für dieses Goal …" required><input name="d" type="date" min="${j}" title="Tag (leer = diese Woche)"><button type="submit">+ Anlegen</button></form>
    </div>`;
  })() : '<div class="gdetail leerwahl">👆 Tippe oben auf ein Goal: Dann siehst du seine Tasks und kannst neue dafür anlegen.</div>';

  $('#heutekarte').innerHTML = `
    <div class="hspalte erledigt"><div class="hkopf"><span>✓ Heute erledigt</span><b>${erledigt.length}</b></div>
      <div class="hfort"><i style="width:${pz2}%"></i></div><div class="klein leise">${erledigt.length} von ${l.length} geschafft · ${pz2} %</div>
      <div class="hliste">${erledigt.map(zeile).join('') || '<div class="leer">Noch nichts – los geht’s! 💪</div>'}</div></div>
    <div class="hspalte goalwahl"><div class="hkopf"><span>🎯 Goal wählen → Tasks anlegen</span>
      <span class="reiter" id="goalfilter">${[['alle', 'Alle'], ['dienst', '💼'], ['privat', '🏡']].map(([k, n]) => `<button type="button" data-f="${k}" class="${goalFilter === k ? 'an' : ''}">${n}</button>`).join('')}</span></div>
      <div class="gkacheln">${goals.map(kachel).join('') || '<div class="leer">Keine Goals.</div>'}</div>${detail}</div>
    <div class="hspalte offen"><div class="hkopf"><span>○ Heute noch dran</span><b>${offen.length}</b></div>
      <div class="klein leise">${offen.filter(t => t.spaet).length ? `<span class="rot">${offen.filter(t => t.spaet).length} überfällig</span> · ` : ''}abhaken, sobald erledigt</div>
      <div class="hliste">${offen.map(zeile).join('') || '<div class="leer">Alles erledigt 🎉</div>'}</div></div>`;
  const el = $('#heutekarte');
  hakenBinden(el);
  el.querySelectorAll('[data-g]').forEach(b => b.onclick = () => { goalWahl = String(goalWahl) === b.dataset.g ? null : b.dataset.g; LS.set('goalWahl', goalWahl); heuteKarteZeichnen(); });
  el.querySelectorAll('#goalfilter [data-f]').forEach(b => b.onclick = () => { goalFilter = b.dataset.f; LS.set('goalFilter', goalFilter); heuteKarteZeichnen(); });
  const f = $('#gneu');
  if (f && g) f.onsubmit = e => {
    e.preventDefault(); const titel = f.titel.value.trim(), d = f.d.value; if (!titel) return;
    const key = 'neu:' + Date.now(), dn = DIENST_B.includes(g.bereich);
    D.tasks.items.push({ key, titel, d, gruppe: 'woche', ok: false, ziel: g.id, goal: g.titel, bereich: g.bereich, dienst: dn, haken: true, spaet: false });
    goalVon(g.id)?.kinder.push({ key, titel, ok: false, d });
    senden('/task', { titel, ziel: +g.id, d }); tasksZeichnen(); zieleZeichnen(); heuteKarteZeichnen();
    setTimeout(() => $('#gneu input[name=titel]')?.focus(), 30);
  };
}

// ---------- Dein Tag: 0 bis 24 Uhr wie in Saggis Time, Kategorien klickbar, jede Zeile direkt änderbar ----------
// Mit PC (Helfer) live aus Saggis Time und sofort gespeichert; unterwegs aus den Daten (heute, gestern), Änderungen werden gemerkt.
let tagD = null, tagZ = [], tagFilter = null, tagLive = false;
const dz = m => `${Math.floor(m / 60)}:${zz(Math.round(m) % 60)}`;
const uhrM = m => `${zz(Math.floor(m / 60))}:${zz(m % 60)}`;
const endeM = b => b >= 1440 ? '23:59' : uhrM(b), bis24 = b => b === '23:59' ? '24:00' : b, minV = s => s === '23:59' ? 1440 : minVon(s);
const TQ = { pc: 'am PC', untis: 'aus Untis', eigen: 'deine Angabe', geschaetzt: 'geschätzt', google: 'vom Handy', garmin: 'von Garmin', maps: 'aus deiner Standortaufzeichnung', kalender: 'aus dem Kalender', abwesend: 'nicht am PC, ohne Angabe' };
function dauerLesen(s) {
  s = String(s).trim().toLowerCase(); const h = /(h|std\.?|stunden?)$/.test(s); s = s.replace(/\s*(h|std\.?|stunden?|min\.?|minuten|m)$/, '');
  let m = s.match(/^(\d{1,2}):(\d{1,2})$/); if (m) return +m[1] * 60 + +m[2];
  m = s.match(/^(\d+)[.,](\d+)$/); if (m) return Math.round(parseFloat(m[1] + '.' + m[2]) * 60);
  return /^\d+$/.test(s) ? (h ? +s * 60 : +s) : NaN;
}
function goalOptionen(z, n) {
  const gs = (D.tasks && D.tasks.goals) || [], bs = D.bereiche || [];
  const fremd = z && !gs.some(g => g.id === z) ? `<option value="${z}" selected>${esc(n)}</option>` : '';
  return `<option value="">Goal: von selbst</option><option value="0"${z === 0 ? ' selected' : ''}>kein Goal</option>${fremd}${bs.filter(b => gs.some(g => g.bereich === b.b)).map(b => `<optgroup label="${esc(b.name)}">${gs.filter(g => g.bereich === b.b).map(g => `<option value="${g.id}"${g.id === z ? ' selected' : ''}>${esc(g.titel)}</option>`).join('')}</optgroup>`).join('')}`;
}
async function tagLaden(d) {
  if (!d && document.querySelector('#tagtabelle form.geaendert')) return;      // nie mitten in einer Eingabe neu zeichnen
  tagD = d || tagD || iso(new Date()); tagLive = false;
  if (helferAn) { try { tagZ = (await api('/ablauf?d=' + tagD, null, 8000)).zeilen; tagLive = true; } catch { } }
  if (!tagLive) tagZ = (D.tag && D.tag[tagD]) || [];
  tagZeichnen();
}
function tagZeichnen() {
  if (!tagD) tagD = iso(new Date());
  const heute = iso(new Date()), j = new Date(), jm = j.getHours() * 60 + j.getMinutes();
  $('#tagname').textContent = tagD === heute ? 'Heute' : alsDatum(tagD).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' });
  $('#tagstatus').textContent = tagLive ? 'live aus Saggis Time · Änderungen gehen sofort hin' : D.tag && D.tag[tagD] ? `Stand ${new Date(D.stand).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} · Änderungen werden gemerkt und übertragen, sobald der PC an ist` : 'Andere Tage gehen, wenn der PC an ist.';
  // Kategorien mit Zeit: Klick hebt die Zeilen hervor
  const sum = {}; tagZ.filter(x => !x.plan).forEach(x => sum[x.kat] = (sum[x.kat] || 0) + x.bis - x.von);
  const gs = {}; Object.entries(sum).forEach(([k, v]) => { const g = gruppeVon(k); gs[g] = (gs[g] || 0) + v; });
  if (!('sozial' in sum)) sum.sozial = 0;      // Social steht immer da
  const offen = tagZ.filter(x => x.offen), vor = offen.filter(x => x.auto && x.auto.ziel);
  $('#tagstatus').innerHTML = esc($('#tagstatus').textContent) + (offen.length ? ` · <b>${offen.length} ohne Goal</b>${vor.length ? ` <button class="klein" id="tagalle">Alle ${vor.length} Vorschläge übernehmen</button>` : ''}` : ' · <b class="ok">✓ Alles zugeordnet</b>');
  const ab = $('#tagalle'); if (ab) ab.onclick = async () => { if (!helferAn) return melden('Das geht, wenn der PC an ist.', true); try { const r = await api('/auto_alle', { d: tagD }, 20000); melden(`${r.n} Zeilen zugeordnet`); tagLaden(); liveHeute(); } catch (e) { melden(e.message, true); } };
  $('#tagchips').innerHTML = Object.entries(gs).map(([g, v]) => `<span class="taggruppe" style="--f:${FARBE[g]}"><b>${GNAME[g]}</b> ${dz(v)}</span>`).join('') +
    Object.entries(sum).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<button class="tagchip${tagFilter === k ? ' an' : ''}" style="--f:${katFarbe(k)}" data-k="${k}"><i></i>${esc(D.kat[k] || k)} <b>${dz(v)}</b></button>`).join('');
  $$('#tagchips [data-k]').forEach(b => b.onclick = () => { tagFilter = tagFilter === b.dataset.k ? null : b.dataset.k; tagZeichnen(); });
  // Leiste 0–24 Uhr, Klick springt zur Zeile
  $('#tagleiste').innerHTML = tagZ.map((x, i) => `<button class="${x.plan ? 'plan' : ''}${tagFilter && tagFilter !== x.kat ? ' blass' : ''}" style="left:${x.von / 14.4}%;width:${(x.bis - x.von) / 14.4}%;background:${katFarbe(x.kat)}" data-i="${i}" title="${uhrM(x.von)}–${endeM(x.bis)} · ${esc(D.kat[x.kat] || x.kat)}\n${esc(x.text)}"></button>`).join('') + (tagD === heute ? `<div class="tagjetzt" style="left:${jm / 14.4}%"></div>` : '');
  $$('#tagleiste [data-i]').forEach(b => b.onclick = () => { const f = $(`#tagtabelle [data-i="${b.dataset.i}"]`); if (!f) return; f.scrollIntoView({ behavior: 'smooth', block: 'center' }); f.classList.remove('blitz'); void f.offsetWidth; f.classList.add('blitz'); f.querySelector('input')?.focus({ preventScroll: true }); });
  // Tabelle: Was · Kategorie · Dauer · Von–Bis
  const tl = [...new Set([...tagZ.map(x => x.text).filter(t => t !== 'Nicht am PC'), ...((D.tasks && D.tasks.items) || []).map(x => x.titel), ...((D.tasks && D.tasks.goals) || []).map(g => g.titel)])];
  let jetzt = tagD !== heute;
  const z = tagZ.map((x, i) => { let s = ''; if (!jetzt && (x.plan || x.von >= jm)) { jetzt = true; s = `<div class="tzjetzt"><span>jetzt ${hhmm(j)}</span></div>`; } return s + tagZeile(x, i); }).join('');
  $('#tagtabelle').innerHTML = tagZ.length ? `<div class="tz-kopf"><span>Was</span><span>Kategorie</span><span>Dauer</span><span>Von – Bis</span><span></span></div>${z}<datalist id="tagtitel">${tl.map(t => `<option value="${esc(t)}">`).join('')}</datalist><p class="klein leise">Titel tippen, Kategorie wählen, Dauer oder Uhrzeit ändern – gespeichert wird beim Verlassen der Zeile oder mit Enter. Mit Goal wird daraus eine erledigte Task. ✂ teilt eine Zeile, ↺ nimmt deine Angabe zurück.</p>` : '<div class="leer">Für diesen Tag sind keine Daten da.</div>';
  $$('#tagtabelle form').forEach(tagBinden);
}
function tagZeile(x, i) {
  const blass = tagFilter && tagFilter !== x.kat ? ' blass' : '';
  if (x.plan) return `<div class="tz plan${blass}" style="--f:${katFarbe(x.kat)}" data-i="${i}"><span><b>${esc(x.text)}</b><span class="klein leise">${esc(TQ[x.quelle] || '')}, geplant</span></span><span>${esc(D.kat[x.kat] || x.kat)}</span><span class="zahl">${dz(x.bis - x.von)}</span><span class="zahl">${uhrM(x.von)} – ${endeM(x.bis)}</span><span></span></div>`;
  const leer = x.text === 'Nicht am PC', eigen = x.quelle === 'eigen', a = x.auto, az = a && a.ziel, ak = a && a.kat && a.kat !== x.kat ? a.kat : null;
  return `<form class="tz${eigen ? ' eigen' : ''}${a ? ' vorschlag' : ''}${blass}${x.wartet ? ' wartet' : ''}" style="--f:${katFarbe(x.kat)}" data-i="${i}">
    <div class="tz-was"><input name="titel" list="tagtitel" autocomplete="off" maxlength="200" value="${esc(leer ? '' : x.text)}" placeholder="${leer ? 'Nicht am PC – was hast du gemacht?' : esc(D.kat[x.kat] || '')}">
      <div class="tz-unter"><select name="ziel" class="tz-goal${x.ziel || az ? '' : ' leer'}"${az ? ' data-vor="1"' : ''}>${goalOptionen(x.ziel || az || null, x.goal || (a && a.goal))}</select><span class="klein leise">${esc(TQ[x.quelle] || '')}</span>${x.task ? '<span class="klein ok">✓ Task erledigt</span>' : ''}${x.wartet ? '<span class="klein">⏳ wartet auf den PC</span>' : ''}<span class="klein tz-vor">${a ? `${a.sicher ? 'Wie beim letzten Mal' : 'Vorschlag'}: ${[ak && D.kat[ak], az && 'Goal „' + esc(a.goal) + '“'].filter(Boolean).join(', ')}` : ''}</span></div>
      ${x.teile && x.teile.length ? `<div class="tz-teile klein leise">${x.teile.slice(0, 4).map(([a, m]) => `<span>${esc(a)} <b>${dz(m)}</b></span>`).join('')}</div>` : ''}</div>
    <select name="kat">${katAuswahl(ak || x.kat)}</select>
    <input name="dauer" class="zahl" value="${dz(x.bis - x.von)}" autocomplete="off" title="z. B. 45, 1:30 oder 1,5 h">
    <span class="tz-zeit"><input type="time" name="von" value="${uhrM(x.von)}"><span>–</span><input type="time" name="bis" value="${endeM(x.bis)}"></span>
    <span class="tz-knoepfe">${a ? '<button type="button" class="still klein ok" data-a="ok" title="Vorschlag übernehmen">✓</button>' : ''}<button type="button" class="still klein" data-a="teilen" title="Zeile teilen">✂</button>${eigen ? '<button type="button" class="still klein" data-a="zurueck" title="Deine Angabe zurücknehmen">↺</button>' : ''}</span></form>`;
}
function tagBinden(f) {
  const x = () => tagZ[+f.dataset.i], geaendert = () => f.classList.add('geaendert');
  f.onsubmit = e => { e.preventDefault(); tagSpeichern(f); };
  f.addEventListener('keydown', e => { if (e.target.tagName !== 'INPUT') return; if (e.key === 'Enter') { e.preventDefault(); e.target.dispatchEvent(new Event('change', { bubbles: true })); tagSpeichern(f); } else if (e.key === 'Escape') { f.classList.remove('geaendert'); tagZeichnen(); } });
  f.addEventListener('focusout', e => { if (e.relatedTarget && f.contains(e.relatedTarget)) return; setTimeout(() => { if (!f.contains(document.activeElement) && f.classList.contains('geaendert') && !$('#dlg')?.open) tagSpeichern(f); }, 120); });
  f.titel.oninput = () => { geaendert(); clearTimeout(f._v); f._v = setTimeout(() => tagVorschlag(f), 280); };
  f.kat.onchange = () => { geaendert(); f.dataset.kt = 1; f.style.setProperty('--f', katFarbe(f.kat.value)); };
  f.ziel.onchange = () => { geaendert(); f.dataset.gt = 1; f.ziel.classList.toggle('leer', !+f.ziel.value); f.querySelector('.tz-vor').textContent = ''; };
  f.dauer.oninput = geaendert;
  f.dauer.onchange = () => { const m = dauerLesen(f.dauer.value), v = minV(f.von.value); if (m > 0) { const b = Math.min(1440, v + m); f.bis.value = endeM(b); f.dauer.value = dz(b - v); } else melden('Dauer bitte so angeben: 45, 1:30 oder 1,5 h', true); };
  f.von.onchange = f.bis.onchange = () => { geaendert(); const v = minV(f.von.value), b = minV(f.bis.value); if (f.von.value && f.bis.value && b > v) f.dauer.value = dz(b - v); };
  f.querySelector('[data-a=teilen]').onclick = () => {
    const i = +f.dataset.i, v = minV(f.von.value), e = minV(f.bis.value); if (e - v < 10) return melden('Diese Zeile ist zu kurz zum Teilen.', true);
    const m = Math.round((v + e) / 2 / 5) * 5; f.bis.value = endeM(m); f.dauer.value = dz(m - v); tagZ[i] = { ...x(), von: v, bis: m };
    const n = tagZ.push({ ...x(), von: m, bis: e, task: '', teile: [] }) - 1; f.insertAdjacentHTML('afterend', tagZeile(tagZ[n], n));
    const g = f.nextElementSibling; tagBinden(g); g.classList.add('geaendert'); g.titel.focus(); g.titel.select();
  };
  const ob = f.querySelector('[data-a=ok]'); if (ob) ob.onclick = () => tagSpeichern(f);
  const zb = f.querySelector('[data-a=zurueck]'); if (zb) zb.onclick = async () => {
    const d = { d: tagD, von: uhrM(x().von), bis: bis24(endeM(x().bis)) };
    if (!helferAn) return senden('/zeile_weg', d);
    try { await api('/zeile_weg', d); melden('Zurückgenommen'); tagLaden(); liveHeute(); } catch (e) { melden(e.message, true); }
  };
}
async function tagVorschlag(f) {
  const t = f.titel.value.trim(); if (t.length < 2 || !helferAn) return;
  let v; try { v = await api('/vorschlag?t=' + encodeURIComponent(t) + '&d=' + tagD, null, 4000); } catch { return; }
  if (f.titel.value.trim() !== t || !v.kat) return; const h = [];
  if (!f.dataset.kt && f.kat.value !== v.kat) { f.kat.value = v.kat; f.style.setProperty('--f', katFarbe(v.kat)); h.push(D.kat[v.kat]); }
  if (!f.dataset.gt && v.ziel) { const s = f.ziel; if (![...s.options].some(o => +o.value === v.ziel)) s.insertAdjacentHTML('beforeend', `<option value="${v.ziel}">${esc(v.goal)}</option>`); if (+s.value !== v.ziel) { s.value = v.ziel; s.dataset.vor = 1; s.classList.remove('leer'); h.push('Goal „' + v.goal + '“'); } }
  f.querySelector('.tz-vor').textContent = h.length ? 'Vorschlag: ' + h.join(', ') : '';
}
async function tagSpeichern(f) {
  if (f._s || !f.isConnected) return; const x = tagZ[+f.dataset.i], v = f.von.value, b = f.bis.value;
  if (!v || !b) return melden('Bitte Von und Bis angeben.', true);
  if (minV(b) <= minV(v)) return melden('Das Ende muss nach dem Anfang liegen.', true);
  const d = { d: tagD, von: v, bis: bis24(b), kat: f.kat.value, titel: f.titel.value.trim(), ziel: f.dataset.gt || x.ziel || f.ziel.dataset.vor ? (f.ziel.value === '' ? '' : +f.ziel.value) : '', alt_von: uhrM(x.von), alt_bis: bis24(endeM(x.bis)) };
  if (!helferAn) {       // unterwegs: merken und so anzeigen, als wäre es gespeichert
    senden('/zeile', d); f.classList.remove('geaendert');
    tagZ[+f.dataset.i] = { ...x, von: minV(v), bis: minV(b), kat: d.kat, text: d.titel || D.kat[d.kat], quelle: 'eigen', wartet: true };
    if (D.tag && D.tag[tagD]) D.tag[tagD] = tagZ; return tagZeichnen();
  }
  f._s = 1;
  try { const r = await api('/zeile', d); f.classList.remove('geaendert'); melden(r.task ? `Gespeichert, Task erledigt${r.goal ? ': ' + r.goal : ''}` : 'Gespeichert'); await tagLaden(); liveHeute(); }
  catch (e) { melden(e.message, true); }
  f._s = 0;
}
$$('#tagwahl [data-t]').forEach(b => b.onclick = () => {
  const t = +b.dataset.t, d = t === 0 ? new Date() : alsDatum(tagD || iso(new Date())); if (t) d.setDate(d.getDate() + t);
  if (iso(d) > iso(new Date())) return; tagFilter = null; tagLaden(iso(d));
});

// ---------- alles zeichnen ----------
function alles() {
  const st = new Date(D.stand);
  $('#stand').textContent = `Daten von ${st.toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`;
  tagLaden(); termineZeichnen(); jetztZeichnen(); kuchen(); tasksZeichnen(); zieleZeichnen(); heuteKarteZeichnen(); schlafZeichnen(); appsZeichnen(); countdowns();
  if (seite === 2) grafikZeichnen();
}
