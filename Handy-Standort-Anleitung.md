# Wege automatisch vom Handy: OwnTracks einrichten (einmalig, ca. 5 Minuten)

GPSLogger gibt es nicht mehr im Play Store. Stattdessen schickt **OwnTracks** jeden Standort direkt an deinen Raspberry Pi
(über Tailscale, also auch unterwegs). Saggis Time liest die Wege alle 10 Minuten, das Dashboard zeigt sie spätestens 15 Minuten später.

1. **Play Store › „OwnTracks“** installieren (kostenlos, Open Source).
2. **Rechte:** Standort **„Immer zulassen“** und **„Genauer Standort“**, Benachrichtigungen erlauben.
3. **Akku:** Android-Einstellungen › Apps › OwnTracks › Akku › **„Nicht eingeschränkt“**.
4. OwnTracks › ☰ › **Einstellungen › Verbindung**:
   - **Modus:** HTTP
   - **Host / URL:** `http://100.115.148.57:8086/pub`
   - **Identifikation:** Benutzername `saggi`, Passwort (steht in `pi\.zugang-passwort` im Dashboard-Ordner bzw. im Chat), Geräte-ID `s25`, Tracker-ID `sg`
5. ☰ › Einstellungen › **Erweitert**: „Ortungsintervall“ (Move-Modus) **60 Sekunden**.
6. Oben in der App auf das Modus-Symbol tippen › **„Bewegen“ (Move)** wählen.
7. **Tailscale** am Handy muss an sein (in der Tailscale-App „Immer aktiv“ einschalten), sonst erreicht OwnTracks den Pi unterwegs nicht.
8. Test: ☰ › „Status“ zeigt „Verbunden“ bzw. keine wartenden Nachrichten. Im Dashboard **🚗 Bewegung holen** drücken.

Ist der Pi kurz nicht erreichbar, sammelt OwnTracks die Standorte und schickt sie später nach.
Orte benennst du einmal in Saggis Time unter „Orte und Fahrten“.
