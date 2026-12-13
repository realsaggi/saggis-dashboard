#!/usr/bin/env python3
"""Saggis Standort-Empfang auf dem Raspberry Pi.
Nimmt Standorte der Android-App OwnTracks (HTTP-Modus) an und hängt sie je Tag an /home/pi/Standort/JJJJ-MM-TT.jsonl.
Saggis Time liest diese Dateien über das Laufwerk I: (saggis_gps.py).
Zugang: Benutzer und Passwort aus /home/pi/Standort/.zugang (eine Zeile „benutzer:passwort“), Port 8086."""
import base64, hmac, json, os, threading, time
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ORDNER = '/home/pi/Standort'
PORT = 8086
sperre = threading.Lock()


def zugang():
    with open(os.path.join(ORDNER, '.zugang'), encoding='utf-8') as f: return f.read().strip()


class Empfang(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'      # Verbindung offen halten; OwnTracks (OkHttp) nutzt sie erneut, sonst „unexpected end of stream“
    timeout = 120
    def log_message(self, f, *a): print(self.client_address[0], f % a, flush=True)   # landet im Journal: journalctl -u saggis-standort

    def antwort(self, code, text='[]'):
        b = text.encode(); self.send_response(code); self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)

    def do_GET(self): self.antwort(200, '{"ok": true}' if self.path == '/ping' else '[]')

    def do_POST(self):
        k = self.headers.get('Authorization', '')
        soll = 'Basic ' + base64.b64encode(zugang().encode()).decode()
        if not hmac.compare_digest(k, soll): return self.antwort(401, '{"fehler": "Zugang"}')
        try:
            d = json.loads(self.rfile.read(min(int(self.headers.get('Content-Length', 0)), 200000)) or b'{}')
        except ValueError: return self.antwort(400, '{"fehler": "JSON"}')
        for x in d if isinstance(d, list) else [d]:
            if not isinstance(x, dict) or x.get('_type') != 'location' or 'lat' not in x or 'tst' not in x: continue
            z = {k: x.get(k) for k in ('tst', 'lat', 'lon', 'acc', 'vel', 'alt', 'batt', 'conn', 'm', 't') if k in x}
            tag = datetime.fromtimestamp(int(x['tst'])).strftime('%Y-%m-%d')
            with sperre, open(os.path.join(ORDNER, tag + '.jsonl'), 'a', encoding='utf-8') as f: f.write(json.dumps(z) + '\n')
        self.antwort(200)


if __name__ == '__main__':
    os.makedirs(ORDNER, exist_ok=True)
    ThreadingHTTPServer(('0.0.0.0', PORT), Empfang).serve_forever()
