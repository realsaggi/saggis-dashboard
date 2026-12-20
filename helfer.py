"""Saggis Dashboard – Helfer am Desktop-PC (127.0.0.1:8791).
Nimmt die Knöpfe des Online-Dashboards entgegen (nur mit Schlüssel und nur von realsaggi.github.io),
baut alle 15 Minuten die verschlüsselten Daten neu und lädt sie hoch."""
import json, os, sys, threading, time, traceback
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import dashboard_daten as DD
K, T = DD.K, DD.T
import saggis_dienst as D     # noqa: E402  (Knöpfe von Saggis Time: Kalender, Gmail, Untis, Handy)
import saggis_orte as O       # noqa: E402  (Google-Zeitachse: Orte und Fahrten)
import saggis_termine as TE   # noqa: E402

PORT = DD.PORT_HELFER
HERKUNFT = ('https://realsaggi.github.io', 'http://127.0.0.1:8792', 'http://localhost:8792')
TAKT = 15 * 60
sperre = threading.Lock()


def untis_fuer_kalender():
    """Legt den Untis-Plan der nächsten 8 Wochen nach Google Drive. Das Google-Skript (google/Untis.gs) trägt ihn in den Kalender ein."""
    ablage = TE.ablagen()
    if not ablage: raise K.Fehler('Google Drive ist auf diesem PC gerade nicht verbunden.')
    h = date.today(); l = DD.untis(h, h + timedelta(days=56))
    with open(os.path.join(ablage[0], 'Saggis Untis.json'), 'w', encoding='utf-8') as f:
        json.dump({'stand': datetime.now().isoformat(timespec='seconds'), 'von': h.isoformat(), 'bis': (h + timedelta(days=56)).isoformat(),
                   'stunden': [dict(s, start=f"{s['d']}T{DD.hm(s['von'])}:00", ende=f"{s['d']}T{DD.hm(s['bis'])}:00") for s in l]}, f, ensure_ascii=False)
    return f'{len(l)} Stunden an Google übergeben, der Kalender folgt in spätestens 15 Minuten.'


def knopf(was):
    with sperre:
        if was == 'alles':
            r = [f"{x['was']}: {'ok' if x['ok'] else x['text']}" for x in D.holen('alles')]
            try: r.append(untis_fuer_kalender())
            except K.Fehler as e: r.append(str(e))
            r.append(DD.bauen()); return ' · '.join(r)
        if was == 'untis':
            t = D.holen('untis')[0]; return (t['text'] if not t['ok'] else 'Untis geholt. ') + untis_fuer_kalender()
        if was == 'kalender': t = D.holen('kalender')[0]; return t['text']
        if was == 'health': t = D.holen('handy')[0]; return t['text']
        if was == 'bewegung': return O.abruf(True)
        if was == 'bauen': return DD.bauen()
        raise K.Fehler('Unbekannter Knopf.')


def post(p, d):
    if p == '/knopf': return {'text': knopf(d['was'])}
    if p == '/eintrag':
        i = K.eintrag(d['d'], d['von'], d['bis'], d['kat'], d.get('notiz', ''))
        if d.get('alt'): K.db().execute('DELETE FROM eintrag WHERE id=?', (int(d['alt']),)); K.geaendert()
        return {'id': i}
    if p == '/zeile':          # „Dein Tag“: Zeile ändern, mit Goal wird daraus eine erledigte Task
        r = T.zeile(d.get('d'), d.get('von'), d.get('bis'), d.get('kat'), d.get('titel'), d.get('ziel'), d.get('alt_von'), d.get('alt_bis')); nachbauen(); return r
    if p == '/auto_alle': r = {'n': T.auto_buchen(K.datum(d.get('d')), True)}; nachbauen(); return r
    if p == '/zeile_weg': T.zeile_weg(d.get('d'), d.get('von'), d.get('bis')); nachbauen(); return {}
    if p == '/eintrag_weg': K.db().execute('DELETE FROM eintrag WHERE id=?', (int(d['id']),)); K.geaendert(); return {}
    if p == '/task': r = T.neu(d.get('titel'), d.get('ziel'), d.get('d'), d.get('von'), d.get('bis'), False, False); nachbauen(); return r
    if p == '/haken': nachbauen(60); return {'text': T.haken(d['key'], bool(d.get('ok')))}
    if p in AENDERN: r = AENDERN[p](d); nachbauen(); return r or {}
    raise K.Fehler('Unbekannt')


# ---------- Goals und Tasks vom Dashboard aus ändern ----------
def ziel_id(d):
    i = d.get('id')
    if not str(i).isdigit(): raise K.Fehler('Dieses Goal lässt sich hier nicht ändern.')
    return int(i)


def ziel(d):
    """Goal ändern (Titel, Bereich = Kategorie, Status, Frist) oder neu anlegen (mit ebene woche/monat/jahr)."""
    f = {k: d[k] for k in ('titel', 'bereich', 'status', 'faellig') if k in d}
    if 'bereich' in f and f['bereich'] not in K.B_NAMEN: raise K.Fehler('Unbekannter Bereich.')
    if d.get('id') in (None, ''):
        if d.get('ebene') not in ('woche', 'monat', 'jahr'): raise K.Fehler('Bitte Woche, Monat oder Jahr wählen.')
        return {'id': K.ziel_neu(K.periode(d['ebene'], date.today()), f.pop('titel', ''), **f)}
    K.ziel_aendern(ziel_id(d), **f); K.geaendert()


def task_aendern(d):
    if 'titel' in d or 'd' in d: T.aendern(d['key'], d.get('titel'), d.get('d'))
    if 'ziel' in d: T.zuordnen(d['key'], d['ziel'] or None)
    K.geaendert()


AENDERN = {
    '/ziel': ziel,
    '/ziel_weg': lambda d: (K.ziel_weg(ziel_id(d)), K.geaendert()) and None,
    '/task_aendern': task_aendern,
    '/task_weg': lambda d: (T.weg(d['key']), K.geaendert()) and None,
}
_nachbau = None


def nachbauen(sek=20):
    """Nach Änderungen die Online-Daten bald neu bauen (mehrere Änderungen hintereinander ergeben nur einen Upload)."""
    global _nachbau
    if _nachbau: _nachbau.cancel()

    def los():
        try:
            with sperre: DD.bauen()
        except Exception: DD.log('Nachbauen: ' + traceback.format_exc())
    _nachbau = threading.Timer(sek, los); _nachbau.daemon = True; _nachbau.start()


def get(p, q):
    if p == '/ping': return {'ok': True, 'zeit': datetime.now().isoformat(timespec='seconds')}
    if p == '/tag':
        r = K.tag(K.datum(q.get('d') or date.today().isoformat()))
        return {'summe': r['summe'], 'bloecke': r['bloecke']}
    if p == '/ablauf': d = K.datum(q.get('d') or date.today().isoformat()); return {'d': d.isoformat(), 'zeilen': DD.zeilen(d)}
    if p == '/vorschlag': return T.vorschlag(q.get('t'), q.get('d') or '')
    raise K.Fehler('Unbekannt')


class Web(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def kopf(self):
        o = self.headers.get('Origin', '')
        if o in HERKUNFT: self.send_header('Access-Control-Allow-Origin', o); self.send_header('Vary', 'Origin')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-Token')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Private-Network', 'true')

    def senden(self, code, inhalt):
        b = json.dumps(inhalt, ensure_ascii=False).encode()
        self.send_response(code); self.kopf(); self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(b))); self.send_header('Cache-Control', 'no-store'); self.end_headers(); self.wfile.write(b)

    def do_OPTIONS(self):
        self.send_response(204); self.kopf(); self.send_header('Content-Length', '0'); self.end_headers()

    def lauf(self, ist_post):
        try:
            if self.headers.get('Host') not in (f'127.0.0.1:{PORT}', f'localhost:{PORT}'): return self.senden(403, {'fehler': 'Nicht erlaubt'})
            if self.headers.get('Origin') not in HERKUNFT or self.headers.get('X-Token') != DD.token(): return self.senden(403, {'fehler': 'Nicht erlaubt'})
            u = urlparse(self.path)
            if ist_post:
                d = json.loads(self.rfile.read(min(int(self.headers.get('Content-Length', 0)), 100000)) or b'{}')
                return self.senden(200, post(u.path, d))
            return self.senden(200, get(u.path, {k: v[0] for k, v in parse_qs(u.query).items()}))
        except K.Fehler as e: self.senden(400, {'fehler': str(e)})
        except (KeyError, TypeError, ValueError): self.senden(400, {'fehler': 'Eingabe unvollständig.'})
        except Exception as e: DD.log(traceback.format_exc()); self.senden(500, {'fehler': f'Fehler: {e}'})

    def do_GET(self): self.lauf(False)
    def do_POST(self): self.lauf(True)


def takt():
    while True:
        try:
            with sperre: DD.bauen()
        except Exception: DD.log('Takt: ' + traceback.format_exc())
        time.sleep(TAKT)


def main():
    K.einrichten()
    try: s = ThreadingHTTPServer(('127.0.0.1', PORT), Web)
    except OSError: sys.exit('Der Helfer läuft schon.')
    s.daemon_threads = True
    threading.Thread(target=takt, daemon=True).start()
    DD.log('Helfer gestartet'); s.serve_forever()


if __name__ == '__main__':
    main()
