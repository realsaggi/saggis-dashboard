// Saggis Untis -> Google Kalender
// Gehört in das Google-Projekt „Saggis App Sync“ (script.google.com) als zusätzliche Datei „Untis.gs“.
// Einmal die Funktion untisEinrichten auswählen und ▶ Ausführen drücken (Zugriff auf Kalender und Drive erlauben).
// Danach schaut das Skript alle 15 Minuten nach der Datei „Saggis Untis.json“ in „Meine Ablage“
// (legt der Knopf „Untis → Kalender“ im Saggis Dashboard dort ab) und gleicht den Kalender ab:
//  - fehlende Stunden werden angelegt („Klasse · Fach“, Raum als Ort),
//  - verschobene Stunden bekommen die neue Zeit,
//  - ausfallende Stunden bekommen „Entfällt: “ vor den Titel,
//  - Stunden, die das Skript selbst angelegt hat und die Untis nicht mehr kennt, werden gelöscht.
// Eigene Termine ohne Klassennamen fasst es nie an.
const UNTIS_MARKE = '[Saggis Untis]';

function untisEinrichten() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'untisInKalender').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('untisInKalender').timeBased().everyMinutes(15).create();
  PropertiesService.getScriptProperties().deleteProperty('untisStand');
  untisInKalender();
}

function untisInKalender() {
  const it = DriveApp.getRootFolder().getFilesByName('Saggis Untis.json');
  if (!it.hasNext()) return;
  const datei = it.next(), props = PropertiesService.getScriptProperties();
  const stand = String(datei.getLastUpdated().getTime());
  if (props.getProperty('untisStand') === stand) return;
  const j = JSON.parse(datei.getBlob().getDataAsString());
  const kal = CalendarApp.getDefaultCalendar();
  const heute = new Date(); heute.setHours(0, 0, 0, 0);
  const von = new Date(Math.max(new Date(j.von + 'T00:00:00'), heute)), bis = new Date(j.bis + 'T23:59:59');
  const alle = kal.getEvents(von, bis), benutzt = new Set();
  const schluessel = e => e.getId() + '|' + e.getStartTime().getTime();
  const tag = d => Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const gross = s => String(s || '').toUpperCase();
  const zaehler = { neu: 0, zeit: 0, ausfall: 0, weg: 0 };

  j.stunden.forEach(s => {
    const st = new Date(s.start), en = new Date(s.ende);
    if (en < von) return;
    const kl = gross(s.klasse.split('/')[0]);
    const passt = e => !benutzt.has(schluessel(e)) && gross(e.getTitle()).replace(/^ENTFÄLLT:\s*/, '').startsWith(kl);
    let e = alle.find(e => passt(e) && e.getStartTime().getTime() === st.getTime())
      || alle.find(e => passt(e) && tag(e.getStartTime()) === s.d && Math.abs(e.getStartTime() - st) < 3 * 3600e3);
    if (s.ausfall) {
      if (e) { benutzt.add(schluessel(e)); if (!/^Entfällt:/i.test(e.getTitle())) { e.setTitle('Entfällt: ' + e.getTitle()); zaehler.ausfall++; } }
      return;
    }
    if (!e) {
      kal.createEvent(s.klasse + ' · ' + s.fach, st, en, { location: s.raum || '', description: UNTIS_MARKE });
      zaehler.neu++; return;
    }
    benutzt.add(schluessel(e));
    if (/^Entfällt:/i.test(e.getTitle())) e.setTitle(e.getTitle().replace(/^Entfällt:\s*/i, ''));
    if (e.getStartTime().getTime() !== st.getTime() || e.getEndTime().getTime() !== en.getTime()) { e.setTime(st, en); zaehler.zeit++; }
    if (s.raum && !e.getLocation()) e.setLocation(s.raum);
  });

  alle.filter(e => !benutzt.has(schluessel(e)) && (e.getDescription() || '').indexOf(UNTIS_MARKE) >= 0)
    .forEach(e => { e.deleteEvent(); zaehler.weg++; });
  props.setProperty('untisStand', stand);
  console.log('Untis abgeglichen: ' + JSON.stringify(zaehler));
}
