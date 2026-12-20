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


DIENST = {'dienst', 'noten', 'projekte', 'technik'}       # wie im alten Goals-Widget: alles andere = Privat
BERUF_KAT = set(GRUPPEN['beruflich']) | {'unterricht', 'korrektur', 'planung', 'entwicklung', 'noten'}


def ist_dienst(bereich, kat=''):
    """Beruflich, wenn das Goal einen dienstlichen Bereich hat; Tasks ohne Goal nach ihrer Kategorie."""
    return bereich in DIENST if bereich else (kat or '') in BERUF_KAT


def goal_listen(p, items, jetzt=None):
    """Goals eines Zeitraums wie im alten Goals-Widget: (beruflich, privat), je Goal Prozent, Info, Tasks, eigener Haken."""
    jetzt = jetzt or datetime.now(); e = K.ebene_von(p)
    alle = [z for z in K.ziele_von(p, jetzt) if not z['vorschlag']]
    ds, pr = [], []
    for z in alle:
        if z['unter'] or z['status'] == 'entfällt' or z['prozentlos']: continue
        kinder = [{'key': x['key'], 'titel': x['titel'], 'ok': bool(x['ok']), 'd': x.get('d') or ''}
                  for x in items if x['ziel'] == z['id'] and not x['key'].startswith(('z:', 'g:'))]
        if z['soll_min'] and not z['schritte']:
            info = f"{z['zeit'] // 60}:{z['zeit'] % 60:02d} von {z['soll_min'] // 60}:{z['soll_min'] % 60:02d} h"; eigen = None
        else:
            ok = sum(k['ok'] for k in kinder); soll = z['mindest'] or len(kinder)
            info = (f"{ok} von {soll} {'Task' if soll == 1 else 'Tasks'}" if ok <= soll else f"{ok} Tasks erledigt, Ziel {soll}") if kinder else ''
            eigen = None if kinder else f"z:{z['id']}"
        g = {'id': z['id'], 'titel': z['titel'], 'bereich': z['bereich'], 'bname': K.B_NAMEN.get(z['bereich'], z['bereich']),
             'p': min(100, z['prozent_ist'] or 0), 'info': info, 'soll': z['mindest'] or len(kinder), 'kinder': kinder, 'eigen': eigen,
             'ok': z['status'] == 'erledigt', 'status': z['status'], 'faellig': z['faellig'] or '', 'fest': z['quelle'].startswith(('note:', 'notenfrist:'))}
        (ds if z['bereich'] in DIENST else pr).append(g)
    if e == 'woche':
        try:
            tage = [t for t in K.unterricht(p, jetzt)['tage'] if not t['frei']]
            if tage:
                n = sum(bool(t['vorbereitet']) for t in tage)
                ds.insert(0, {'id': 'vorb', 'titel': 'Unterricht vorbereiten', 'bereich': 'dienst', 'bname': K.B_NAMEN.get('dienst', 'dienst'),
                              'p': round(100 * n / len(tage)), 'info': f'{n} von {len(tage)} Tagen', 'soll': len(tage), 'kinder': [], 'eigen': None,
                              'ok': n == len(tage), 'status': '', 'faellig': '', 'fest': True,
                              'tage': [{'d': t['d'], 'name': t['name'], 'ok': bool(t['vorbereitet'])} for t in tage]})
        except Exception as x: log(f'unterricht: {x}')
    for l in (ds, pr): l.sort(key=lambda g: (g['ok'], g['p'] >= 100))
    return ds, pr


def schnitt(l): return round(sum(g['p'] for g in l) / len(l)) if l else 0


def ziele(items=None):
    heute = date.today(); aus = {}
    items = [x for x in (items or []) if x.get('ziel')]
    for e in ('woche', 'monat', 'jahr'):
        p = K.periode(e, heute)
        try: ds, pr = goal_listen(p, items)
        except Exception as x: log(f'ziele {e}: {x}'); continue
        aus[e] = {'periode': p, 'name': K.pname(p), 'dienst': ds, 'privat': pr,
                  'prozent': {'dienst': schnitt(ds), 'privat': schnitt(pr), 'gesamt': schnitt(ds + pr)},
                  'liste': [{'id': g['id'], 'titel': g['titel'], 'bereich': g['bereich'], 'prozent': g['p'], 'faellig': g['faellig']} for g in ds + pr]}
    return aus


def verlauf():
    """Goal-Prozent je Kategorie: die letzten 8 Wochen und die Monate dieses Jahres (für die Grafik-Seite)."""
    heute = date.today(); aus = {'wochen': [], 'monate': []}
    for i in range(7, -1, -1):
        p = K.periode('woche', heute - timedelta(weeks=i))
        try: ds, pr = goal_listen(p, [])
        except Exception as x: log(f'verlauf {p}: {x}'); continue
        aus['wochen'].append({'p': p, 'name': 'KW ' + p[-2:].lstrip('0'), 'dienst': schnitt(ds), 'privat': schnitt(pr), 'n': len(ds) + len(pr)})
    for m in range(1, heute.month + 1):
        p = f'{heute.year}-{m:02d}'
        try: ds, pr = goal_listen(p, [])
        except Exception as x: log(f'verlauf {p}: {x}'); continue
        aus['monate'].append({'p': p, 'name': K.MON[m - 1][:3], 'dienst': schnitt(ds), 'privat': schnitt(pr), 'n': len(ds) + len(pr)})
    return aus


def tasks():
    try:
        T.frisch(); l = T.liste()
    except Exception as e: log(f'tasks: {e}'); return {'items': [], 'goals': []}, []
    kat = {f"t:{r['id']}": r['kat'] or '' for r in K.db().execute('SELECT id, kat FROM task')}
    keep = ('key', 'titel', 'd', 'gruppe', 'ok', 'am', 'von', 'bis', 'goal', 'ziel', 'bereich', 'quelle', 'heute', 'spaet', 'haken', 'bis_d')
    items = []
    for x in l['items']:
        y = {k: x.get(k) for k in keep}; y['dienst'] = ist_dienst(x.get('bereich') or '', kat.get(x['key'], ''))
        items.append(y)
    return ({'items': items, 'heute': l['heute'], 'woche': l['name'],
             'goals': [{'id': g.get('id'), 'titel': g.get('n'), 'bereich': g.get('b')} for g in l.get('goals', []) if isinstance(g, dict)]},
            l['items'])


def zeilen(d):
    """„Dein Tag“: der Tag von 0 bis 24 Uhr wie in Saggis Time (gleiche Funktion)."""
    try: return [{**x, 'teile': x['teile'][:6]} for x in T.tageszeilen(d)]
    except Exception as e: log(f'zeilen {d}: {e}'); return []


def schlaf():
    return [dict(r) for r in K.db().execute('SELECT d, von, bis, min FROM schlaf ORDER BY d DESC LIMIT 21')]


def sammeln():
    heute = date.today(); ta, roh = tasks()
    return {
        'stand': datetime.now().isoformat(timespec='seconds'),
        'heute': heute.isoformat(),
        'termine': termine(heute - timedelta(days=1), heute + timedelta(days=45)),
        'untis': untis(heute, heute + timedelta(days=45)),
        'tage': tage(31),
        'tag': {x.isoformat(): zeilen(x) for x in (heute, heute - timedelta(days=1))},
        'ziele': ziele(roh),
        'verlauf': verlauf(),
        'bereiche': [{'b': b, 'name': n, 'dienst': b in DIENST} for b, n in K.BEREICHE],
        'tasks': ta,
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
    git('add', 'daten.enc.js')      # nur die Daten – Programmänderungen werden von Hand committet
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
