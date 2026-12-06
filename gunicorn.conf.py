# Gunicorn-Konfiguration für ServicePlan.
#
# Werte lassen sich in /etc/serviceplan.env überschreiben, z.B.:
#   SERVICEPLAN_BIND=127.0.0.1:5000   # nur lokal erreichbar (nginx auf demselben Server)
#   SERVICEPLAN_WORKERS=2

import os

# Adresse und Port. Standard: im ganzen Netz erreichbar (wie bisher).
# Läuft nginx auf DEMSELBEN Server/Container, unbedingt 127.0.0.1:5000 setzen,
# damit die App nur noch über nginx (HTTPS, Authelia) erreichbar ist.
bind = os.environ.get("SERVICEPLAN_BIND", "0.0.0.0:5000")

workers = int(os.environ.get("SERVICEPLAN_WORKERS", "2"))

# PDF-Export und Backup-Import können etwas dauern.
timeout = 120
graceful_timeout = 30
keepalive = 5

# Grenzen für Anfragen (Schutz vor übergroßen Headern).
limit_request_line = 8190
limit_request_fields = 100
limit_request_field_size = 8190

# Prozessname in ps/top.
proc_name = "serviceplan"
