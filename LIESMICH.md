# Saggis Dashboard

Online: https://realsaggi.github.io/saggis-dashboard/ (Passwort steht nur in `.passwort`, nie in Git).

## So funktioniert es
- **Seite** (`index.html`, `app.js`, `style.css`) liegt öffentlich auf GitHub Pages. Alle persönlichen Daten stehen nur verschlüsselt in `daten.enc.js` (AES-256-GCM, Schlüssel aus dem Passwort per PBKDF2, 250 000 Runden). Ohne Passwort sieht man nur den Sperrbildschirm.
- **Helfer** (`helfer.py`, Windows-Aufgabe „Saggis Dashboard“, startet bei der Anmeldung) läuft am Desktop-PC auf 127.0.0.1:8791:
  - baut alle 15 Minuten die Daten aus Saggis Time und Goals neu (`dashboard_daten.py`), verschlüsselt sie und lädt sie hoch (Git, Konto realsaggi),
  - nimmt die Knöpfe des Dashboards an (nur von realsaggi.github.io und nur mit Schlüssel aus den verschlüsselten Daten):
    Alles aktualisieren · Untis → Kalender · Kalender holen · Schlaf & Uhr · Bewegung holen (Google-Zeitachse),
  - bucht „Jetzt mache ich“-Einträge und neue Tasks direkt in Saggis Time.
- Ist der PC aus, merkt sich das Dashboard Einträge, Haken und Tasks im Browser (⏳) und überträgt sie, sobald der Helfer wieder erreichbar ist.

## Untis → Google Kalender
Der Knopf holt Untis und legt `Saggis Untis.json` in Google Drive „Meine Ablage“. Das Google-Skript `google/Untis.gs` trägt das alle 15 Minuten in den Kalender ein. Einmalig: Datei im Projekt „Saggis App Sync“ auf script.google.com anlegen, `untisEinrichten` ausführen.

## Bewegung (OwnTracks automatisch, Google-Zeitachse von Hand)
Automatisch: OwnTracks am Handy schickt an den Pi (`pi/standort_empfang.py`, Dienst saggis-standort, Port 8086, Dateien I:\Standort), siehe `Handy-Standort-Anleitung.md`. Saggis Time liest alle 10 Minuten (`saggis_gps.py`). GPSLogger-Dateien in Drive gehen weiterhin.

Google speichert die Zeitachse nur auf dem Handy. Am Handy: Google Maps › Profil › Zeitachse einschalten. Export: Einstellungen › Standort › Standortdienste › Zeitachse › Zeitachse exportieren → Google Drive „Meine Ablage“. Der Knopf „Bewegung holen“ liest ihn ein; Saggis Time macht daraus Fahrten (Auto = Fahrzeit) und Orte.

## Befehle
- `python dashboard_daten.py` bauen + hochladen, `--lokal` nur bauen
- Passwort ändern: `.passwort` und `.salz` ersetzen bzw. löschen, dann bauen; alle Geräte müssen neu entsperren.
- Einrichten/neu starten: `einrichten.ps1`
