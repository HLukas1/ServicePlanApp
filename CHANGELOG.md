# Changelog

## 7.6.0 – Nächste Wartung als Abstand

- Die nächste Wartung wird als Abstand eingegeben: „in X km“ und/oder „in X Jahren“ (auch 1,5). Kilometerstand und Datum rechnet die App aus und zeigt sie sofort an.
- Bei einer neuen Wartung wird der Abstand der letzten Wartung derselben Art vorgeschlagen.
- Gespeichert wird wie bisher Ziel-Kilometerstand und Zieldatum; bestehende Einträge, Fälligkeiten, HU-Übernahme und PDF-Bericht bleiben unverändert.
- Hinweise erscheinen auf Formularseiten über der Speichern-Leiste.

## 7.5.2 – Nichts geht mehr verloren

- Nachfrage beim Verlassen eines Formulars mit ungesicherten Änderungen: „Sichern“, „Verwerfen“ oder „Weiter bearbeiten“. Gilt für Zurück, Abbrechen, Links und die Zurück-Taste des Handys; beim Neuladen der Seite warnt der Browser.
- „Sichern“ zusätzlich oben rechts in der Kopfzeile, immer erreichbar.
- Die Speichern-Leiste unten bleibt über der Bildschirmtastatur (iPhone und Android).
- Fehler behoben: Ein Abgleich im Hintergrund (z.B. wenn das Handy wieder Netz hat) hat ein geöffnetes Formular neu aufgebaut und getippte Eingaben gelöscht.
- Fehler behoben: Ein neues Fahrzeugfoto beim Bearbeiten hat andere, noch nicht gesicherte Eingaben verworfen.
- Doppeltes Tippen auf „Sichern“ legt Einträge nicht mehr doppelt an.

## 7.5.1 – Neues App-Icon

- Neues Icon: Ring der HU-Plakette mit Schraubenschlüssel, in den Farben der App.
- Randlos gezeichnet, dadurch keine dunklen Ecken mehr auf dem iPhone-Homescreen; eigenes Apple-Touch-Icon (180 px).
- Vorlage als Vektorgrafik unter `static/icons/icon.svg`.
- Hinweis: Auf dem iPhone erscheint das neue Icon erst, wenn die App einmal vom Homescreen entfernt und neu hinzugefügt wird.

## 7.5.0 – Neues Design

- Komplett überarbeitete Oberfläche: ruhige neutrale Flächen, gruppierte Listen wie in nativen Apps, eine Akzentfarbe, automatischer Dunkelmodus.
- Einheitliche Strich-Icons statt Emojis.
- Startseite: „Anstehend“ mit Restlaufzeit auf einen Blick, Fahrzeuge als kompakte Liste mit Status.
- Fahrzeugseite: Kennzeichen als Schild, Kilometerstand und nächste HU oben, Wartungen mit Kosten, Fahrzeugdaten als Liste, Löschen ganz unten.
- Formulare: feste Speichern-Leiste unten, Arbeiten als Auswahl-Chips, passende Tastaturen (Zahlen, Großbuchstaben), 16-px-Eingabefelder gegen das Hineinzoomen auf dem iPhone. Neue Wartungen starten mit dem heutigen Datum.
- Kosten: Diagramm passt auf jeden Bildschirm (vorher abgeschnitten), Aufteilung nach Wartung, Versicherung, Steuer und Kaufpreis, Monatsliste je Jahr.
- Zahlen im deutschen Format (381.200 km, 489,50 €).
- Kurze Bestätigungen statt Pop-up-Fenstern; Dateien bekommen beim Hochladen automatisch den Dateinamen als Titel (keine Abfrage mehr).
- Einstellungen neu gegliedert: Synchronisierung, Konto, Geräte, Benutzer, Vorwarnung, PDF-Bericht, Datensicherung, Abmelden.

## 7.4.0 – Ersteinrichtung

- Neue Ersteinrichtung: Bei einer frischen Installation ohne Benutzer zeigt die App automatisch eine Seite zum Anlegen des ersten Administrators.
- Geschützt durch den Einrichtungs-Code (`SERVICEPLAN_API_TOKEN` aus `/etc/serviceplan.env`); falsche Codes zählen zur Sperre bei Fehlversuchen und werden protokolliert.
- Nur möglich, solange noch kein Benutzer existiert.
- README und `setup.sh` beschreiben den neuen Ablauf.

## 7.3.1 – Sicherheitsprüfung

- Backup-Import nur noch für Administratoren (Karte für andere Benutzer ausgeblendet).
- Geräte-Anmeldungen laufen nach 180 Tagen ohne Nutzung ab (`SERVICEPLAN_SESSION_IDLE_DAYS`, `0` = nie).
- Fehlgeschlagene Anmeldungen werden mit IP-Adresse protokolliert (geeignet für fail2ban).
- Überlange Passwörter bei der Anmeldung werden nicht mehr gehasht (Schutz vor Rechenlast).
- Dateiendungen von Uploads werden auf Buchstaben und Ziffern beschränkt.
- Mindestversion pypdf 6.0 (bekannte Lücken in älteren Versionen).
- README: Tabelle mit allen Einstellungen in `/etc/serviceplan.env`.

## 7.3.0 – Benutzer und Anmeldung

- Anmeldung mit Benutzername und Passwort; jedes Gerät erhält einen eigenen Geräte-Schlüssel (auf dem Server nur als SHA-256-Hash gespeichert).
- Alle Benutzer sehen dieselben Fahrzeuge.
- Einstellungen: Konto (Passwort ändern), Angemeldete Geräte (einzeln abmelden), Benutzerverwaltung für Administratoren (anlegen, Passwort zurücksetzen, Admin-Rechte, deaktivieren, löschen).
- Passwörter als scrypt-Hash, mindestens 10 Zeichen; Sperre bei Fehlversuchen gilt auch für Anmeldungen.
- Das bisherige Geräte-Token bleibt als Notfallzugang (Administrator) erhalten und lässt sich mit `SERVICEPLAN_ALLOW_MASTER_TOKEN=0` abschalten.
- Neues Skript `scripts/benutzer.sh` (anlegen, passwort, liste).
- „Gerät trennen“ heißt jetzt „Abmelden“, meldet das Gerät auch auf dem Server ab und warnt vor nicht übertragenen Änderungen.
- Fehler aus 7.2.0 behoben: Löschen (leere Antworten) wurde fälschlich als abgelaufene Proxy-Anmeldung gewertet und blockierte den Sync.

## 7.2.0 – Sicherheit

- Zeitkonstanter Token-Vergleich und Sperre nach 10 Fehlversuchen in 10 Minuten (15 Minuten je IP).
- Sicherheits-Header: Content-Security-Policy, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Cross-Origin-Policies, Permissions-Policy, HSTS bei HTTPS; API-Antworten mit `Cache-Control: no-store`.
- Anhänge: Nur sichere Dateitypen (Bilder, PDF, Text) werden angezeigt, alle anderen (z.B. HTML, SVG) nur heruntergeladen.
- Backup-Import lehnt ZIP-Bomben ab (entpackt max. 2 GB).
- Betrieb hinter Reverse-Proxy: `SERVICEPLAN_TRUST_PROXY=1` wertet `X-Forwarded-*` aus.
- Neue `gunicorn.conf.py`; Adresse über `SERVICEPLAN_BIND` einstellbar (z.B. `127.0.0.1:5000` hinter nginx).
- systemd-Dienst mit `NoNewPrivileges` und `UMask=0027`; `update.sh` aktualisiert den Dienst automatisch (alte Datei wird gesichert).
- Authelia-tauglich: Eine abgelaufene Proxy-Anmeldung löscht nicht mehr das Geräte-Token; Login-Seiten landen nicht im Offline-Cache.
- Beispielkonfiguration für nginx + Authelia unter `docs/nginx-authelia-beispiel.conf`.
- Warnung im Log bei zu kurzem Token.

## 7.1.0

- Neue Übersicht „Was ist fällig?“ auf der Startseite: überfällige und bald fällige Termine aller Fahrzeuge, farbig markiert.
- Fahrzeugkarten zeigen einen Status (Alles OK / bald fällig / überfällig).
- Neue Karte „Termine“ in der Fahrzeugansicht.
- Neues Feld „Nächste HU“ am Fahrzeug – nur Monat und Jahr wie auf der Plakette, gültig bis Monatsende (inkl. Backup, Import und PDF-Export).
- Wird eine Wartung vom Typ „TÜV“ mit Datum für die nächste Wartung gespeichert, wird der HU-Termin am Fahrzeug automatisch übernommen.
- Bestehende Datenbanken erhalten die neue Spalte beim Start automatisch.
- Schwellen für „bald fällig“ (Tage für Wartungen, km für Wartungen, Tage für HU/TÜV) sind in den Einstellungen anpassbar, werden auf dem Server gespeichert und gelten für alle Geräte. Standard: 30 Tage, 1.000 km, 60 Tage.
- Fehler behoben: Gelöschte Fahrzeuge, Wartungen und Notizen verschwinden sofort (auch offline). Veraltete Einträge in der Sync-Warteschlange (z.B. doppeltes Löschen) blockieren den Sync nicht mehr mit „Nicht gefunden“ und werden automatisch verworfen.
- Updates kommen auf Handy und Browser automatisch an, ohne Browserdaten zu löschen: Startseite wird immer zuerst vom Server geladen, `app.js`/`style.css` tragen eine Versionskennung.

## 7.0.0

- Fahrzeug-Titelbilder werden beim ZIP-Import über `photoAttachmentId` exakt wiederhergestellt.
- Bilder und Dokumente können Fahrzeugen, Wartungen und Notizen zugeordnet werden.
- ZIP-Backup enthält Daten und Anhänge.
- PWA mit Offline-Shell und Synchronisation.
- GitHub-/Deployment-Struktur ergänzt.
- Setup- und Update-Skripte ergänzt.
