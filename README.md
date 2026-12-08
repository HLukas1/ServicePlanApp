<p align="center">
  <img src="docs/logo.png" alt="ServicePlan Logo" width="160">
</p>

<h1 align="center">ServicePlan</h1>

<p align="center">
  <b>Fahrzeuge, Wartungen und Termine im Blick – selbst gehostet, auf allen Geräten.</b>
</p>

---

**ServicePlan** ist eine selbst gehostete Web-App zur Verwaltung deiner Fahrzeuge und ihrer Wartungen.
Du installierst sie einmal auf einem eigenen Server und nutzt sie danach im Browser von Smartphone, Tablet und PC.
Alle Geräte greifen auf denselben Datenbestand zu.

Deine Daten bleiben bei dir: Es gibt keine Cloud, kein Konto bei einem Anbieter und kein Abo.

---

## Inhalt

1. [Funktionen](#funktionen)
2. [Warum ein Server?](#warum-ein-server)
3. [Voraussetzungen](#voraussetzungen)
4. [Installation Schritt für Schritt](#installation-schritt-für-schritt)
5. [Erste Schritte in der App](#erste-schritte-in-der-app)
6. [Updates](#updates)
7. [Datensicherung und Wiederherstellung](#datensicherung-und-wiederherstellung)
8. [Service verwalten und Fehlersuche](#service-verwalten-und-fehlersuche)
9. [Zugriff von unterwegs und Sicherheit](#zugriff-von-unterwegs-und-sicherheit)
10. [Technischer Aufbau](#technischer-aufbau)
11. [Lizenz](#lizenz)

---

## Funktionen

### Fahrzeuge
- Beliebig viele Fahrzeuge verwalten: Marke, Modell, Motor, Baujahr, Farbe, Kennzeichen, FIN und Kilometerstand.
- Ein Titelbild pro Fahrzeug, direkt mit der Handykamera aufgenommen oder aus der Galerie gewählt.
- Der Kilometerstand wird automatisch hochgesetzt, wenn du eine Wartung mit höherem Kilometerstand einträgst.

### Wartungen
- Wartungshistorie mit Datum, Kilometerstand, Wartungsart (Inspektion, Ölwechsel, Reparatur, Bremsen, Zahnriemen, TÜV, Sonstiges), Werkstatt, Kosten und Notizen.
- Durchgeführte Arbeiten zum Abhaken: Motoröl, Ölfilter, Zündkerzen, Luftfilter, Pollenfilter, Zahnriemen, Bremsflüssigkeit, Kühlmittel, Getriebeöl.
- Pro Wartung lässt sich die **nächste Wartung** festlegen, nach Kilometerstand, nach Datum oder nach beidem.

### „Was ist fällig?“ – Übersicht auf der Startseite
- Die Startseite zeigt alle Termine, die **überfällig** (rot) oder **bald fällig** (gelb) sind, über alle Fahrzeuge hinweg. Die dringendsten stehen oben.
- Jede Fahrzeugkarte zeigt ihren Status: *Alles OK*, *bald fällig* oder *überfällig*.
- In der Fahrzeugansicht listet die Karte **Termine** alle anstehenden Termine dieses Fahrzeugs.
- Pro Wartungsart zählt nur die jüngste Wartung. Ältere Vorgaben gelten damit als erledigt.

### HU / TÜV
- Die nächste Hauptuntersuchung trägst du wie auf der Plakette ein: **nur Monat und Jahr**.
- Die HU gilt bis zum Monatsende. Bei „11/2026“ ist sie ab dem 01.12.2026 überfällig.
- Speicherst du eine Wartung der Art „TÜV“ mit einem Datum für die nächste Wartung, wird dieser Termin automatisch als nächste HU übernommen.

### Einstellbare Vorwarnzeiten
Unter **Einstellungen → Fälligkeiten** legst du fest, ab wann ein Termin als „bald fällig“ gilt:

| Termin | Standardwert |
|---|---|
| Wartung nach Datum | 30 Tage vorher |
| Wartung nach Kilometerstand | 1.000 km vorher |
| HU / TÜV | 60 Tage vorher |

Die Werte werden auf dem Server gespeichert und gelten auf allen Geräten. Mit **„Standardwerte“** setzt du sie zurück.

### Kosten
- Pro Fahrzeug erfasst du Kaufpreis, Kaufdatum, Versicherung (jährlich oder monatlich, mit Fälligkeitsmonat) und Kfz-Steuer (mit Fälligkeitsmonat).
- Die Kostenübersicht zeigt jährliche Kosten und Gesamtkosten aus Wartungen, Versicherung, Steuer und Kaufpreis.

### Notizen, Bilder und Dokumente
- Freie Notizen pro Fahrzeug.
- Bilder und Dokumente (PDF, Word, Excel, Text) lassen sich hochladen und einem **Fahrzeug**, einer **Wartung** oder einer **Notiz** zuordnen, zum Beispiel Rechnungen oder Prüfberichte.
- Bilder und Dokumente öffnest du direkt in der App.

### PDF-Fahrzeugbericht
- Erstellt einen Wartungsbericht als PDF mit Fahrzeugdaten (ohne Kosten) und chronologischer Wartungshistorie. Ideal für den Verkauf eines Fahrzeugs.
- Zugeordnete Dokumente werden am Ende angehängt.

### Benutzer und Anmeldung
- Jede Person meldet sich mit **eigenem Benutzernamen und Passwort** an. Alle Benutzer sehen **dieselben Fahrzeuge**.
- Pro Gerät ist die Anmeldung nur **einmal** nötig. Danach arbeitet die App auch offline weiter.
- Bei einer frischen Installation führt eine **Ersteinrichtung** durch das Anlegen des ersten Administrators.
- Unter **Einstellungen → Angemeldete Geräte** siehst du alle Geräte und kannst jedes einzeln **abmelden**, z. B. wenn ein Handy verloren geht.
- Geräte, die **180 Tage** nicht benutzt wurden, werden automatisch abgemeldet (einstellbar, siehe [Weitere Einstellungen](#weitere-einstellungen)).
- **Administratoren** legen Benutzer an, setzen Passwörter zurück, vergeben Admin-Rechte und deaktivieren oder löschen Benutzer.
- Passwörter werden nur als sicherer Hash (scrypt) gespeichert. Nach einer Passwortänderung werden alle anderen Geräte des Benutzers abgemeldet.
- Das **Geräte-Token** aus `/etc/serviceplan.env` bleibt als **Notfallzugang** mit Administratorrechten erhalten und lässt sich bei Bedarf abschalten.

### Modernes Design
- Dunkles Design mit Farbverläufen und flüssigen Animationen, optimiert für Handy und Desktop.
- Startseite mit Kennzahlen auf einen Blick, Wartungshistorie als Zeitleiste.
- Unter ⚙️ **Einstellungen → Darstellung** wählbar: **Dunkel** (Standard), **Hell** oder **System**.

### Mehrere Geräte und Offline-Nutzung
- Änderungen werden automatisch mit dem Server abgeglichen und erscheinen auf allen Geräten.
- Ohne Verbindung (z. B. in der Werkstatt-Tiefgarage) speichert die App Änderungen auf dem Gerät und überträgt sie, sobald wieder Verbindung besteht.
- Die App lässt sich auf dem Handy wie eine normale App zum Startbildschirm hinzufügen (PWA).

### Sicherung
- ZIP-Backup mit allen Fahrzeugen, Wartungen, Notizen, Einstellungen sowie allen Bildern und Dokumenten.
- Wiederherstellung über die Import-Funktion, auf demselben oder einem neuen Server.

---

## Warum ein Server?

ServicePlan ist dafür gebaut, **dauerhaft auf einem Server** zu laufen, also auf einem Gerät, das rund um die Uhr eingeschaltet ist:

- **Ein Datenbestand für alle Geräte.** Handy, Tablet und PC zeigen immer denselben Stand, weil die Daten zentral auf dem Server liegen.
- **Immer erreichbar.** Läuft die App auf einem normalen PC, sind deine Daten nicht verfügbar, wenn er aus ist, und Geräte können nicht synchronisieren.
- **Sichere Datenhaltung.** Datenbank und Anhänge liegen an einem festen Ort und lassen sich zuverlässig sichern.
- **Automatischer Start.** Nach einem Stromausfall oder Neustart startet ServicePlan von selbst wieder.

**Gut geeignet sind zum Beispiel:**

| Gerät | Hinweis |
|---|---|
| Raspberry Pi (ab Modell 3, besser 4/5) | Sparsam, leise, ideal für zu Hause |
| Container oder VM auf Proxmox (LXC) | Wenn bereits ein Heimserver vorhanden ist |
| Mini-PC / NAS mit Debian- oder Ubuntu-VM | Viel Reserve für weitere Dienste |
| Gemieteter Linux-Server (VPS) | Wenn die App auch von unterwegs erreichbar sein soll (siehe [Sicherheit](#zugriff-von-unterwegs-und-sicherheit)) |

Der Ressourcenbedarf ist gering: Schon 512 MB RAM und wenige hundert MB Speicher reichen. Mehr Speicher brauchst du nur für viele Fotos und Dokumente.

---

## Voraussetzungen

- Ein Server mit **Debian** (empfohlen: Debian 12) oder **Ubuntu**
- Zugriff als `root` oder ein Benutzer mit `sudo`
- Internetverbindung während der Installation
- Der Server und deine Geräte sind im selben Netzwerk, oder du hast einen Zugang von außen eingerichtet (siehe unten)

Python, Virtualenv, `rsync` und alle Python-Pakete installiert das Installationsskript automatisch.

> **Hinweis:** Bist du als `root` angemeldet (z. B. in einem Proxmox-Container), kannst du in allen Befehlen das `sudo` weglassen.

---

## Installation Schritt für Schritt

### Schritt 1 – Am Server anmelden

Melde dich per SSH am Server an (oder öffne direkt die Konsole):

```bash
ssh benutzer@SERVER-IP
```

### Schritt 2 – System aktualisieren

```bash
sudo apt update && sudo apt upgrade -y
```

### Schritt 3 – Git installieren

```bash
sudo apt install -y git
```

### Schritt 4 – ServicePlan herunterladen

```bash
cd ~
git clone https://github.com/HLukas1/ServicePlanApp.git
cd ServicePlanApp
```

Damit liegt der Programmcode in `~/ServicePlanApp`. **Diesen Ordner nicht löschen.** Aus ihm werden später auch die Updates eingespielt.

### Schritt 5 – Installation starten

```bash
sudo ./setup.sh
```

Das Skript erledigt die komplette Einrichtung:

1. installiert Python, Virtualenv und `rsync`
2. legt den Systembenutzer `serviceplan` an
3. kopiert das Programm nach `/opt/serviceplan`
4. richtet die Python-Umgebung ein und installiert die Pakete aus `requirements.txt`
5. erzeugt ein zufälliges **Geräte-Token** und speichert es in `/etc/serviceplan.env`
6. richtet den Systemdienst `serviceplan` ein, der bei jedem Systemstart automatisch startet
7. startet ServicePlan

Am Ende erscheint:

```text
==========================================
ServicePlan wurde erfolgreich installiert.
==========================================
App:     http://<SERVER-IP>:5000
Service: systemctl status serviceplan
Logs:    journalctl -u serviceplan -f
Token:   /etc/serviceplan.env
```

### Schritt 6 – IP-Adresse und Einrichtungs-Code anzeigen

IP-Adresse des Servers:

```bash
hostname -I
```

Einrichtungs-Code (das ist das **Geräte-Token**, die lange Zeichenfolge **nach** `SERVICEPLAN_API_TOKEN=`):

```bash
sudo grep SERVICEPLAN_API_TOKEN /etc/serviceplan.env
```

### Schritt 7 – App öffnen und ersten Administrator anlegen

Im Browser des Handys oder PCs aufrufen, zum Beispiel:

```text
http://192.168.1.100:5000
```

Bei einer frischen Installation erscheint automatisch die **Ersteinrichtung**:

1. **Einrichtungs-Code** aus Schritt 6 eingeben
2. **Benutzername** und **Passwort** (mindestens 10 Zeichen) wählen
3. **Administrator anlegen** antippen, fertig. Das Gerät ist sofort angemeldet.

Die Ersteinrichtung erscheint nur, solange es noch **keinen** Benutzer gibt. Danach zeigt die App die normale Anmeldung. Der Einrichtungs-Code verhindert, dass jemand Fremdes einer frisch installierten, aus dem Internet erreichbaren App zuvorkommt.

> Alternativ auf dem Server: `sudo /opt/serviceplan/scripts/benutzer.sh anlegen DEINNAME --admin`

### Schritt 8 – Weitere Geräte und Benutzer

- **Weitere Geräte:** App öffnen und mit Benutzername und Passwort anmelden.
- **Weitere Personen:** ⚙️ Einstellungen → Benutzer → neuen Benutzer anlegen.

---

## Erste Schritte in der App

1. **Zum Startbildschirm hinzufügen** (optional)
   - *Android / Chrome:* Menü ⋮ → „Zum Startbildschirm hinzufügen“ bzw. „App installieren“
   - *iPhone / Safari:* Teilen-Symbol → „Zum Home-Bildschirm“
2. **Fahrzeug anlegen:** „Fahrzeug hinzufügen“ antippen, Daten und optional Titelbild sowie nächste HU (Monat/Jahr) eintragen.
3. **Wartung eintragen:** Fahrzeug öffnen → „Wartung hinzufügen“. Unter **„Nächste Wartung“** km und/oder Datum eintragen, damit die Startseite rechtzeitig erinnert.
4. **Weitere Personen hinzufügen:** ⚙️ Einstellungen → Benutzer → „Benutzer hinzufügen“ (nur Administratoren).
5. **Weitere Geräte verbinden:** Auf jedem Gerät die Adresse öffnen und mit Benutzername und Passwort anmelden.
6. **Vorwarnzeiten anpassen** (optional): ⚙️ Einstellungen → Fälligkeiten.

> **Bitte keine Browserdaten löschen.** Dabei gehen das gespeicherte Geräte-Token und noch nicht übertragene Offline-Änderungen verloren. Updates kommen auch ohne Löschen an (siehe unten).

---

## Updates

Neue Versionen werden über dieses GitHub-Repository bereitgestellt. Ein Update besteht aus zwei Schritten:
1. Mit `git pull` holst du den neuen Programmcode in den Ordner `~/ServicePlanApp`.
2. `update.sh` kopiert ihn nach `/opt/serviceplan` und startet den Dienst neu.

### Update einspielen

**1. (Empfohlen) Vorher die Daten sichern:**

```bash
sudo cp -a /opt/serviceplan/instance ~/serviceplan-backup-$(date +%F)
```

**2. Neue Version herunterladen und installieren:**

```bash
cd ~/ServicePlanApp
git pull
sudo ./update.sh
```

**3. Prüfen, ob alles läuft:** Am Ende zeigt das Skript den Status des Dienstes. Dort sollte `Active: active (running)` stehen.

### Was beim Update passiert

| Wird aktualisiert | Bleibt unverändert |
|---|---|
| Programmdateien (`app.py`, `static/`, `templates/`, …) | Datenbank `/opt/serviceplan/instance/serviceplan.db` |
| Python-Pakete aus `requirements.txt` | Bilder und Dokumente in `/opt/serviceplan/instance/uploads/` |
| | Geräte-Token in `/etc/serviceplan.env` |
| | Python-Umgebung `/opt/serviceplan/venv/` |

Bringt eine neue Version zusätzliche Datenbankfelder mit, werden sie beim Start **automatisch ergänzt**. Bestehende Daten bleiben erhalten.

### Update auf Handy und PC

Auf den Geräten musst du nichts tun. Die App erkennt neue Versionen beim nächsten Öffnen und lädt sie automatisch. Browserdaten zu löschen ist **nicht** nötig.

### Bestehende Installation ohne Git

Wurde ServicePlan ursprünglich ohne `git clone` installiert, z. B. durch Kopieren der Dateien, kannst du jederzeit auf Updates per Git umsteigen:

```bash
sudo apt install -y git rsync
cd ~
git clone https://github.com/HLukas1/ServicePlanApp.git
cd ServicePlanApp
sudo ./update.sh
```

`update.sh` erwartet, dass `/opt/serviceplan` mit der Python-Umgebung `venv/` und der Dienst `serviceplan` bereits existieren. Fehlt eines davon, führe stattdessen einmalig `sudo ./setup.sh` aus. Vorhandene Daten und ein vorhandenes Token bleiben dabei erhalten.

---

## Datensicherung und Wiederherstellung

### Backup in der App (empfohlen)

⚙️ **Einstellungen → Backup herunterladen** erzeugt eine ZIP-Datei mit allen Fahrzeugen, Wartungen, Notizen, Einstellungen, Bildern und Dokumenten.

Speichere das Backup regelmäßig **auf einem anderen Gerät**, z. B. auf dem PC oder einem USB-Stick, und **niemals** im GitHub-Repository.

### Backup auf dem Server

Alle Daten liegen im Ordner `/opt/serviceplan/instance/`. So sicherst du ihn als Archiv:

```bash
sudo tar czf ~/serviceplan-backup-$(date +%F).tar.gz -C /opt/serviceplan instance
```

### Wiederherstellung auf einem neuen Server

1. ServicePlan wie oben beschrieben installieren (Schritte 1–8).
2. Die App öffnen und in der Ersteinrichtung den ersten Administrator anlegen (Schritt 7).
3. ⚙️ **Einstellungen → Backup importieren**, ZIP-Datei auswählen und **Import starten**. Der Import ist nur für **Administratoren** sichtbar, weil er alle Daten überschreiben kann.

---

## Service verwalten und Fehlersuche

| Aktion | Befehl |
|---|---|
| Status anzeigen | `sudo systemctl status serviceplan` |
| Neu starten | `sudo systemctl restart serviceplan` |
| Stoppen | `sudo systemctl stop serviceplan` |
| Starten | `sudo systemctl start serviceplan` |
| Live-Logs | `sudo journalctl -u serviceplan -f` |
| Letzte 100 Log-Zeilen | `sudo journalctl -u serviceplan -n 100 --no-pager` |

**Häufige Probleme**

- **Die App ist im Browser nicht erreichbar:** Läuft der Dienst (`systemctl status serviceplan`)? Stimmt die IP-Adresse? Blockiert eine Firewall Port `5000`?
- **Passwort vergessen:** Ein Administrator setzt es in der App zurück (⚙️ Einstellungen → Benutzer → „Passwort“) oder auf dem Server mit `sudo /opt/serviceplan/scripts/benutzer.sh passwort NAME`.
- **„Ungültiges oder fehlendes Token“** beim Notfallzugang: Das Token erneut mit `sudo cat /etc/serviceplan.env` anzeigen und nur den Teil nach dem `=` eingeben.
- **Fehlermeldung beim Synchronisieren:** ⚙️ Einstellungen → „Jetzt synchronisieren“. Bleibt der Fehler, die Logs prüfen.
- **`rsync: command not found` beim Update:** `sudo apt install -y rsync` ausführen und das Update wiederholen.

### Verzeichnisse auf dem Server

```text
~/ServicePlanApp/            Programmcode aus GitHub (Quelle für Updates)
/opt/serviceplan/            installiertes Programm
├── instance/                ⚠️ deine Daten – bei Updates unangetastet
│   ├── serviceplan.db       Datenbank
│   └── uploads/             Bilder und Dokumente
└── venv/                    Python-Umgebung
/etc/serviceplan.env         Geräte-Token (geheim halten!)
```

### Benutzer auf dem Server verwalten

```bash
sudo /opt/serviceplan/scripts/benutzer.sh anlegen NAME [--admin]   # Benutzer anlegen
sudo /opt/serviceplan/scripts/benutzer.sh passwort NAME            # Passwort neu setzen, meldet alle Geräte ab
sudo /opt/serviceplan/scripts/benutzer.sh liste                    # Benutzer anzeigen
```

### Notfall-Token abschalten

Sind alle Geräte mit Benutzer und Passwort angemeldet, kannst du den Notfallzugang sperren. Trage dazu in `/etc/serviceplan.env` ein:

```bash
SERVICEPLAN_ALLOW_MASTER_TOKEN=0
```

Danach `sudo systemctl restart serviceplan`. Das Token muss trotzdem in der Datei bleiben. Zum Wiedereinschalten die Zeile entfernen.

### Geräte-Token ändern

Trage in `/etc/serviceplan.env` einen neuen Wert ein, zum Beispiel einen erzeugt mit:

```bash
python3 -c "import secrets; print(secrets.token_hex(32))"
```

Danach den Dienst neu starten (`sudo systemctl restart serviceplan`) und auf allen Geräten das neue Token eingeben.

---

## Zugriff von unterwegs und Sicherheit

ServicePlan ist zunächst für das **Heimnetz** eingerichtet und läuft dort unverschlüsselt über `http://…:5000`.

> ⚠️ **Port 5000 niemals direkt ins Internet freigeben** (keine Portweiterleitung am Router). Das Geräte-Token würde sonst unverschlüsselt übertragen, und jeder im selben WLAN könnte es mitlesen.

Für den Zugriff von unterwegs gibt es zwei sichere Wege:

- **VPN** ins Heimnetz, z. B. WireGuard (in vielen Routern wie der FRITZ!Box eingebaut) oder Tailscale. Die App bleibt dann für Fremde unsichtbar.
- **nginx mit HTTPS**, idealerweise mit **Authelia** als zusätzlichem Login davor. Diesen Weg beschreibt der folgende Abschnitt.

### Eingebaute Schutzmaßnahmen

| Schutz | Wirkung |
|---|---|
| Anmeldung für alle Daten | Ohne Anmeldung (Benutzer + Passwort oder Notfall-Token) gibt es keinen Zugriff auf Fahrzeuge, Wartungen, Anhänge oder Backups |
| Sichere Passwörter | Gespeichert nur als scrypt-Hash, mindestens 10 Zeichen; Geräte-Schlüssel nur als SHA-256-Hash |
| Geräte einzeln abmelden | Ein verlorenes Handy wird mit einem Klick gesperrt, alle anderen Geräte bleiben angemeldet |
| Automatisches Abmelden | Geräte, die 180 Tage nicht benutzt wurden, verlieren ihre Anmeldung |
| Rechte | Benutzerverwaltung und Backup-Import nur für Administratoren |
| Protokoll | Fehlgeschlagene Anmeldungen werden mit IP-Adresse im Log vermerkt (`journalctl -u serviceplan`), z. B. für fail2ban |
| Zeitkonstanter Token-Vergleich | Die Antwortzeit verrät nichts über das Token |
| Sperre bei Fehlversuchen | Nach 10 ungültigen Anmelde- oder Token-Versuchen in 10 Minuten wird die IP-Adresse für 15 Minuten gesperrt (je Gunicorn-Prozess) |
| Sicherheits-Header | Content-Security-Policy, `nosniff`, Schutz vor Einbetten in fremde Seiten (Clickjacking), `no-referrer`, HSTS bei HTTPS |
| Sichere Anhänge | HTML, SVG, Skripte usw. werden nur als Download ausgeliefert und nie in der App ausgeführt; Dateinamen auf dem Server sind zufällig |
| Schutz beim Backup-Import | ZIP-Dateien, die entpackt über 2 GB groß wären („ZIP-Bomben“), werden abgelehnt |
| Kein Caching persönlicher Daten | API-Antworten werden mit `Cache-Control: no-store` ausgeliefert |
| Eigener Systembenutzer | Die App läuft als Benutzer `serviceplan`, nie als `root`, und ohne zusätzliche Rechte (`NoNewPrivileges`) |

### Betrieb hinter nginx und Authelia

**1. ServicePlan konfigurieren:** In `/etc/serviceplan.env` zusätzlich eintragen:

```bash
# ServicePlan läuft hinter einem Reverse-Proxy (echte Client-IP und HTTPS erkennen)
SERVICEPLAN_TRUST_PROXY=1
# Nur noch lokal erreichbar – wenn nginx auf DEMSELBEN Server läuft
SERVICEPLAN_BIND=127.0.0.1:5000
```

Läuft nginx auf einem **anderen** Server oder Container, lässt du `SERVICEPLAN_BIND` weg (Standard `0.0.0.0:5000`). Begrenze Port 5000 dann per Firewall auf die IP-Adresse des nginx-Servers.

> `SERVICEPLAN_TRUST_PROXY=1` nur setzen, wenn ServicePlan wirklich hinter einem Proxy läuft. Sonst könnten Clients ihre IP-Adresse fälschen und die Sperre bei Fehlversuchen umgehen.

Danach den Dienst neu starten:

```bash
sudo systemctl restart serviceplan
```

**2. nginx einrichten:** Eine vollständige Beispielkonfiguration mit HTTPS-Weiterleitung, Authelia-Prüfung und den nötigen Proxy-Headern liegt unter [`docs/nginx-authelia-beispiel.conf`](docs/nginx-authelia-beispiel.conf). Wichtig dabei:

- `client_max_body_size 50m;`, sonst scheitern größere Uploads und Backup-Importe
- `X-Forwarded-For` auf `$remote_addr` setzen und `X-Forwarded-Proto` mitsenden
- `/static/manifest.json` und `/static/icons/` ohne Authelia freigeben. Sie enthalten keine Daten, werden aber für „Zum Startbildschirm hinzufügen“ gebraucht.

**3. Authelia:** Für die Domain von ServicePlan eine Regel mit `two_factor` (empfohlen) oder `one_factor` anlegen.

**Zusammenspiel mit der App:** Läuft die Authelia-Anmeldung ab, zeigt die App beim Synchronisieren „Anmeldung abgelaufen“. Das Geräte-Token bleibt erhalten. Nach dem Neuladen der Seite meldest du dich bei Authelia an, und es geht weiter.

### Weitere Empfehlungen

- **Automatische Sicherheitsupdates** für das System: `sudo apt install -y unattended-upgrades`
- **Regelmäßige Backups** über ⚙️ Einstellungen → „Backup herunterladen“, gespeichert auf einem anderen Gerät
- **Gerät verloren?** Unter ⚙️ Einstellungen → Angemeldete Geräte das Gerät abmelden und zur Sicherheit das Passwort ändern
- **Notfall-Token abschalten**, sobald alle Geräte per Benutzer angemeldet sind (siehe [Notfall-Token abschalten](#notfall-token-abschalten))
- **Langes Token verwenden:** Das von `setup.sh` erzeugte Token (64 Zeichen) ist ideal. Bei kürzeren Token warnt die App im Log.

### Weitere Einstellungen

Diese Werte kommen bei Bedarf in `/etc/serviceplan.env`. Danach `sudo systemctl restart serviceplan`.

| Variable | Standard | Bedeutung |
|---|---|---|
| `SERVICEPLAN_API_TOKEN` | von `setup.sh` erzeugt | Notfall-Token (Administrator) |
| `SERVICEPLAN_ALLOW_MASTER_TOKEN` | `1` | `0` schaltet das Notfall-Token ab |
| `SERVICEPLAN_SESSION_IDLE_DAYS` | `180` | Nach so vielen Tagen ohne Nutzung wird ein Gerät abgemeldet (`0` = nie) |
| `SERVICEPLAN_TRUST_PROXY` | `0` | `1` hinter nginx / Reverse-Proxy |
| `SERVICEPLAN_BIND` | `0.0.0.0:5000` | Adresse und Port, z. B. `127.0.0.1:5000` |
| `SERVICEPLAN_WORKERS` | `2` | Anzahl Gunicorn-Prozesse |

Nicht in das GitHub-Repository gehören:

```text
/etc/serviceplan.env, .env, SERVICEPLAN_API_TOKEN
*.db, *.sqlite, instance/, uploads/
Backups
```

Die `.gitignore` des Projekts schließt diese Dateien bereits aus.

---

## Technischer Aufbau

| Bereich | Technik |
|---|---|
| Backend | Python, Flask, Flask-SQLAlchemy |
| Datenbank | SQLite (`instance/serviceplan.db`) |
| PDF-Bericht | ReportLab, pypdf |
| Webserver | Gunicorn als systemd-Dienst (`gunicorn.conf.py`), Port 5000 |
| Frontend | JavaScript, Single-Page-App, PWA mit Service Worker |
| Offline-Speicher | IndexedDB mit Warteschlange für Änderungen |
| Authentifizierung | Benutzer + Passwort (scrypt) → Geräte-Schlüssel als Bearer-Token; Notfall-Token `SERVICEPLAN_API_TOKEN` |

### Entwicklung

```bash
git clone https://github.com/HLukas1/ServicePlanApp.git
cd ServicePlanApp
./scripts/check.sh
```

Lokal starten (nur für Tests):

```bash
python3 -m venv venv
./venv/bin/pip install -r requirements.txt
SERVICEPLAN_API_TOKEN=test ./venv/bin/python app.py
```

Danach ist die App unter `http://127.0.0.1:5000` erreichbar (Token: `test`).

Änderungen werden in [`CHANGELOG.md`](CHANGELOG.md) dokumentiert.

---

## Lizenz

ServicePlan steht unter der [MIT-Lizenz](LICENSE).
