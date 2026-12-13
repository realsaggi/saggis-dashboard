"""Saggis Dashboard: sammelt die Daten aus Saggis Time und Goals, verschlüsselt sie und lädt sie zu GitHub hoch.
Aufruf: python dashboard_daten.py            bauen, verschlüsseln, hochladen
        python dashboard_daten.py --lokal    nur bauen und verschlüsseln (ohne GitHub)
Das Passwort steht nur in der Datei .passwort in diesem Ordner (nicht im Netz, nicht in Git)."""
import json, os, re, secrets, subprocess, sys
from datetime import date, datetime, timedelta

HIER = os.path.dirname(os.path.abspath(__file__))
TIME = r'C:\Users\sagor\Saggis Time und Goals'
sys.path.insert(0, TIME)
import saggis_kern as K      # noqa: E402
import saggis_tasks as T     # noqa: E402

PORT_HELFER = 8791
LOG = os.path.join(HIER, 'dashboard.log')

# Gruppen für das Kuchendiagramm: Unterricht, Beruflich, Privat (Schlaf getrennt)
GRUPPEN = {
    'unterricht': ['unterricht'],
    'beruflich': ['planung', 'entwicklung', 'korrektur', 'projekt', 'fortbildung', 'technik', 'dienst', 'fahrt', 'pause'],
    'schlaf': ['schlaf'],
}
APPS = [
    {'name': 'Saggis Time', 'url': 'http://127.0.0.1:8781/time', 'icon': '⏱'},
    {'name': 'Tasks and Goals', 'url': 'http://127.0.0.1:8781/goals', 'icon': '🎯'},
    {'name': 'Saggis Health', 'url': 'http://127.0.0.1:8783', 'icon': '❤'},
    {'name': 'Saggis Plan', 'url': 'http://127.0.0.1:8787', 'icon': '🧭'},
    {'name': 'Task Maker', 'url': 'http://127.0.0.1:8784', 'icon': '🎙'},
    {'name': 'Saggis Teachings', 'url': 'http://localhost:8766', 'icon': '🏫'},
    {'name': 'Saggis Coding', 'url': 'http://127.0.0.1:8782', 'icon': '💻'},
    {'name': 'Saggis Sales', 'url': 'http://127.0.0.1:8786', 'icon': '🏷'},
    {'name': 'Saggis Parenting', 'url': 'http://127.0.0.1:8790', 'icon': '🧸'},
    {'name': 'Google Kalender', 'url': 'https://calendar.google.com/calendar/u/0/r/day', 'icon': '📅'},
    {'name': 'WebUntis', 'url': 'https://webuntis.com/', 'icon': '🗓'},
    {'name': 'Gmail', 'url': 'https://mail.google.com/', 'icon': '✉'},
]
UNTERRICHT = re.compile(r'^(AVOT|BFH|BSE|BSH|BSI|B2|BS|AVT)\w*', re.I)


def log(t):
    with open(LOG, 'a', encoding='utf-8') as f: f.write(f'{datetime.now():%d.%m. %H:%M:%S} {t}\n')


def passwort():
    p = os.path.join(HIER, '.passwort')
    with open(p, encoding='utf-8') as f: return f.read().strip()


def token():
    """Schlüssel für den Helfer am PC. Steht nur verschlüsselt im Netz."""
    p = os.path.join(HIER, '.helfer-token')
    if not os.path.isfile(p):
        with open(p, 'w', encoding='utf-8') as f: f.write(secrets.token_urlsafe(24))
    with open(p, encoding='utf-8') as f: return f.read().strip()


def hm(m): return f'{int(m) // 60:02d}:{int(m) % 60:02d}'


def termine(von, bis):
    """Kalendertermine (Google) plus Unterricht aus Untis, der im Kalender fehlt."""
    c = K.db(); aus = []
    for r in c.execute('SELECT * FROM termin WHERE substr(start,1,10) BETWEEN ? AND ? ORDER BY start', (von.isoformat(), bis.isoformat())):
        s, e = r['start'], r['ende'] or r['start']
        ganz = len(s) == 10
        if ganz and e > s and len(e) == 10:  # ganztägig: Ende ist exklusiv
            e = (date.fromisoformat(e) - timedelta(days=1)).isoformat()
        art = 'ganztag' if ganz else ('unterricht' if UNTERRICHT.match(r['titel'] or '') else 'termin')
        if (r['titel'] or '').lower().startswith('task:'): art = 'task'
        aus.append({'start': s, 'ende': e, 'titel': r['titel'] or '', 'ort': r['ort'] or '', 'art': art})
    da = {(t['start'][:16]) for t in aus if t['art'] == 'unterricht'}
    u = K.untis(); tag = von
    while tag <= bis:
        for s in u.get(tag.isoformat(), []):
            st = f'{tag.isoformat()}T{hm(s["von"])}'
            if s['ausfall']:
                for t in aus:  # Ausfall im Kalender kennzeichnen
                    if t['start'][:16] == st and t['art'] == 'unterricht': t['ausfall'] = True
                continue
            if st not in da:
                aus.append({'start': st + ':00', 'ende': f'{tag.isoformat()}T{hm(s["bis"])}:00', 'titel': f'{s["klasse"]} · {s["fach"]}', 'ort': s['raum'], 'art': 'unterricht', 'quelle': 'untis'})
        tag += timedelta(days=1)
    aus.sort(key=lambda t: t['start'])
    return aus


def untis(von, bis):
    u = K.untis(); aus = []; tag = von
    while tag <= bis:
        for s in u.get(tag.isoformat(), []):
            aus.append({'d': tag.isoformat(), 'von': s['von'], 'bis': s['bis'], 'klasse': s['klasse'], 'fach': s['fach'], 'raum': s['raum'], 'ausfall': s['ausfall']})
        tag += timedelta(days=1)
    return aus


def tage(n):
    heute = date.today(); aus = []
    for i in range(n - 1, -1, -1):
        d = heute - timedelta(days=i)
        try: r = K.tag(d)
        except Exception as e: log(f'tag {d}: {e}'); continue
        aus.append({'d': d.isoformat(), 'summe': r['summe'], 'bloecke': r['bloecke'] if i < 2 else []})
    return aus


def ziele():
    heute = date.today(); aus = {}
    for e in ('woche', 'monat', 'jahr'):
        p = K.periode(e, heute)
        try: l = [z for z in K.ziele_von(p) if not z['vorschlag']]
        except Exception as x: log(f'ziele {e}: {x}'); continue
        bereiche = {}
        for z in l:
            b = z['bereich'] or 'privat'
            bereiche.setdefault(b, []).append(z['prozent_ist'] or 0)
        aus[e] = {'periode': p, 'name': K.pname(p), 'gesamt': K.gesamt(l),
                  'bereiche': [{'b': b, 'name': K.B_NAMEN.get(b, b), 'prozent': round(sum(v) / len(v)), 'anzahl': len(v)} for b, v in bereiche.items()],
                  'liste': [{'id': z['id'], 'titel': z['titel'], 'bereich': z['bereich'], 'prozent': z['prozent_ist'] or 0, 'status': z['status'], 'faellig': z['faellig'] or ''} for z in l]}
    return aus


def tasks():
    try:
        T.frisch(); l = T.liste()
    except Exception as e: log(f'tasks: {e}'); return {'items': [], 'goals': []}
    keep = ('key', 'titel', 'd', 'gruppe', 'ok', 'von', 'bis', 'goal', 'bereich', 'quelle', 'heute', 'spaet')
    return {'items': [{k: x.get(k) for k in keep} for x in l['items']],
            'goals': [{'id': g.get('id'), 'titel': g.get('titel'), 'bereich': g.get('bereich')} for g in l.get('goals', []) if isinstance(g, dict)]}


def schlaf():
    return [dict(r) for r in K.db().execute('SELECT d, von, bis, min FROM schlaf ORDER BY d DESC LIMIT 21')]


def sammeln():
    heute = date.today()
    return {
        'stand': datetime.now().isoformat(timespec='seconds'),
        'heute': heute.isoformat(),
        'termine': termine(heute - timedelta(days=1), heute + timedelta(days=45)),
        'untis': untis(heute, heute + timedelta(days=45)),
        'tage': tage(31),
        'ziele': ziele(),
        'tasks': tasks(),
        'schlaf': schlaf(),
        'kat': K.KAT_NAMEN,
        'gruppen': GRUPPEN,
        'apps': APPS,
        'helfer': {'url': f'http://127.0.0.1:{PORT_HELFER}', 'token': token()},
        'einst': {'schlafen': K.einst('wach_bis') or '23:00', 'aufstehen': K.einst('wach_von') or '06:30'},
    }


def verschluesseln(d):
    with open(os.path.join(HIER, 'daten.json'), 'w', encoding='utf-8') as f: json.dump(d, f, ensure_ascii=False)
    r = subprocess.run(['node', os.path.join(HIER, 'verschluesseln.mjs'), passwort()], capture_output=True, text=True, cwd=HIER,
                       creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    os.remove(os.path.join(HIER, 'daten.json'))
    if r.returncode: raise RuntimeError('Verschlüsseln: ' + r.stderr)


def git(*a):
    return subprocess.run(['git', *a], capture_output=True, text=True, cwd=HIER, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))


def hochladen():
    git('add', '-A')
    if not git('diff', '--cached', '--quiet').returncode: return 'Keine Änderung'
    git('commit', '-m', f'Daten {datetime.now():%d.%m.%Y %H:%M}')
    r = git('push', '-q', 'origin', 'main')
    if r.returncode: raise RuntimeError('Hochladen: ' + r.stderr.strip())
    return 'Hochgeladen'


def bauen(push=True):
    verschluesseln(sammeln())
    t = hochladen() if push else 'Lokal gebaut'
    log(t); return t


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    print(bauen('--lokal' not in sys.argv))
