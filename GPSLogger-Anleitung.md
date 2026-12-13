# GPSLogger am Handy einrichten (einmalig, ca. 5 Minuten)

Damit landen deine Wege automatisch mehrmals am Tag in Saggis Time und im Dashboard, ohne Export per Hand.

1. **App installieren:** Play Store › „GPSLogger“ von **mendhak** (kostenlos, Open Source, ohne Werbung).
2. **Rechte:** beim ersten Start Standort **„Immer zulassen“** und **„Genauer Standort“**, Benachrichtigungen erlauben.
3. **Akku:** Android-Einstellungen › Apps › GPSLogger › Akku › **„Nicht eingeschränkt“**. Sonst stoppt Samsung die Aufzeichnung.
4. In GPSLogger oben links **☰ › Logging details**:
   - **Log to CSV** an (GPX darf zusätzlich an sein)
   - **New file creation:** „Once a day“
5. **☰ › Performance:**
   - **Logging interval:** 30 Sekunden
   - **Accuracy filter:** 50 Meter
   - „Keep GPS on between fixes“ aus (spart Akku)
6. **☰ › General Options:** **Start on bootup** an, **Start logging on app launch** an.
7. **☰ › Auto send, email and upload:**
   - **Allow auto sending** an, **How often:** 180 Minuten, **Send when I stop logging** an
   - **Google Drive** › mit sagorski@gmail.com anmelden, Ordner **„GPSLogger for Android“** lassen › „Upload a test file“ drücken
8. Auf der Startseite **Start** drücken. Fertig.

Danach liest Saggis Time die Dateien alle 10 Minuten aus Google Drive, das Dashboard zeigt sie spätestens 15 Minuten später.
Sofort geht es mit dem Knopf **🚗 Bewegung holen**. Orte benennst du einmal in Saggis Time unter „Orte und Fahrten“.
Die Google-Zeitachse darf zusätzlich an bleiben; für dieselbe Zeit gilt GPSLogger.
