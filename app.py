import os
from datetime import date, datetime, time as dtime, timezone
from functools import wraps
from zoneinfo import ZoneInfo
import json
import io
import zipfile
import re
import hashlib
import calendar
import hmac
import threading
import time
import secrets

from flask import (
    Flask,
    request,
    jsonify,
    render_template,
    abort,
    Response,
    send_file,
    g
)
from flask import send_from_directory
from werkzeug.exceptions import HTTPException
from flask_sqlalchemy import SQLAlchemy
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import generate_password_hash, check_password_hash


app = Flask(__name__)


# Versionskennung für app.js/style.css. Ändert sich der Inhalt (z.B. nach
# einem Update), ändert sich die URL – Handy und Browser laden dann
# automatisch die neue Datei statt einer alten Kopie aus dem Cache.
def _compute_asset_version():
    digest = hashlib.sha256()
    for name in ("static/app.js", "static/style.css", "service-worker.js"):
        try:
            with open(os.path.join(app.root_path, name), "rb") as fh:
                digest.update(fh.read())
        except OSError:
            pass
    return digest.hexdigest()[:12]


ASSET_VERSION = _compute_asset_version()

# ============================================================
# Sicherheits-Konfiguration
# ============================================================
#
# Diese App hat KEINE Web-Oberfläche mehr, nur noch eine JSON-API
# unter /api/... . Die einzige "Anwendung" ist die installierte
# PWA auf deinem Handy. Zugriff auf die API ist nur mit einem
# gültigen Geräte-Token möglich (Authorization: Bearer <token>).
#
# Token erzeugen:
#   python3 -c "import secrets; print(secrets.token_hex(32))"
#
# und als Umgebungsvariable SERVICEPLAN_API_TOKEN setzen,
# z.B. in /etc/serviceplan.env

API_TOKEN = os.environ.get("SERVICEPLAN_API_TOKEN")

if not API_TOKEN:
    raise RuntimeError(
        "SERVICEPLAN_API_TOKEN ist nicht gesetzt. "
        "Erzeuge einen zufälligen Wert mit:\n"
        "  python3 -c \"import secrets; print(secrets.token_hex(32))\"\n"
        "und setze ihn als SERVICEPLAN_API_TOKEN=... "
        "(z.B. in /etc/serviceplan.env)."
    )

# Das Geräte-Token aus /etc/serviceplan.env ist der Notfall-/Admin-Zugang.
# Sobald alle Geräte per Benutzer + Passwort angemeldet sind, kann es mit
# SERVICEPLAN_ALLOW_MASTER_TOKEN=0 für die App gesperrt werden.
def _int_env(name, default):
    try:
        return int(os.environ.get(name, default))
    except (TypeError, ValueError):
        return default


# Nach so vielen Tagen ohne Nutzung muss sich ein Gerät neu anmelden (0 = nie).
SESSION_IDLE_DAYS = max(0, _int_env("SERVICEPLAN_SESSION_IDLE_DAYS", 180))

ALLOW_MASTER_TOKEN = os.environ.get("SERVICEPLAN_ALLOW_MASTER_TOKEN", "1").strip().lower() not in ("0", "false", "no", "off")

if len(API_TOKEN) < 32:
    app.logger.warning(
        "SERVICEPLAN_API_TOKEN ist sehr kurz (%s Zeichen). Für den Zugriff aus dem "
        "Internet bitte ein langes Zufalls-Token verwenden (siehe README).", len(API_TOKEN)
    )

app.config["SQLALCHEMY_DATABASE_URI"] = "sqlite:///serviceplan.db"
app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
app.config["MAX_CONTENT_LENGTH"] = 50 * 1024 * 1024


def _env_flag(name):
    return os.environ.get(name, "").strip().lower() in ("1", "true", "yes", "on")


# Läuft ServicePlan hinter einem Reverse-Proxy (nginx, ggf. mit Authelia),
# muss SERVICEPLAN_TRUST_PROXY=1 gesetzt werden. Dann werden die vom Proxy
# gesetzten Header X-Forwarded-For/-Proto/-Host ausgewertet, damit die echte
# Client-IP (für die Sperre bei Fehlversuchen) und HTTPS erkannt werden.
# Ohne Proxy NICHT setzen, sonst könnten Clients ihre IP fälschen.
TRUST_PROXY = _env_flag("SERVICEPLAN_TRUST_PROXY")
if TRUST_PROXY:
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)

db = SQLAlchemy(app)
UPLOAD_DIR = os.path.join(app.instance_path, "uploads")
os.makedirs(UPLOAD_DIR, exist_ok=True)


# ============================================================
# Zeitzone (für den Import alter ServicePlan-Backups)
# ============================================================

GERMAN_TZ = ZoneInfo("Europe/Berlin")


def timestamp_to_date(timestamp):

    if not timestamp:
        return None

    return datetime.fromtimestamp(
        timestamp / 1000,
        tz=timezone.utc
    ).astimezone(
        GERMAN_TZ
    ).date()


def date_to_timestamp(value):

    if not value:
        return None

    dt = datetime.combine(
        value,
        dtime.min,
        tzinfo=GERMAN_TZ
    )

    return int(dt.timestamp() * 1000)


# ============================================================
# Datenbankmodelle
# ============================================================

class Vehicle(db.Model):

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(100), nullable=False)
    brand = db.Column(db.String(100))
    model = db.Column(db.String(100))
    engine = db.Column(db.String(100))
    year = db.Column(db.Integer)
    color = db.Column(db.String(50))
    license_plate = db.Column(db.String(20))
    mileage = db.Column(db.Integer)
    fin = db.Column(db.String(50))
    photo_attachment_id = db.Column(db.Integer, nullable=True)
    purchase_price = db.Column(db.Numeric(10, 2))
    purchase_date = db.Column(db.Date)
    insurance_amount = db.Column(db.Numeric(10, 2))
    insurance_frequency = db.Column(db.String(10), nullable=False, default="yearly")
    insurance_due_month = db.Column(db.Integer)
    tax_amount = db.Column(db.Numeric(10, 2))
    tax_due_month = db.Column(db.Integer)
    hu_due_date = db.Column(db.Date)

    services = db.relationship(
        "Service",
        backref="vehicle",
        cascade="all, delete-orphan",
        order_by="Service.date.desc()"
    )

    notes = db.relationship(
        "Note",
        backref="vehicle",
        cascade="all, delete-orphan"
    )

    def to_dict(self, full=False):

        data = {
            "id": self.id,
            "name": self.name,
            "brand": self.brand,
            "model": self.model,
            "engine": self.engine,
            "year": self.year,
            "color": self.color,
            "license_plate": self.license_plate,
            "mileage": self.mileage,
            "fin": self.fin,
            "photo_attachment_id": self.photo_attachment_id,
            "purchase_price": float(self.purchase_price) if self.purchase_price is not None else None,
            "purchase_date": self.purchase_date.isoformat() if self.purchase_date else None,
            "insurance_amount": float(self.insurance_amount) if self.insurance_amount is not None else None,
            "insurance_frequency": self.insurance_frequency or "yearly",
            "insurance_due_month": self.insurance_due_month,
            "tax_amount": float(self.tax_amount) if self.tax_amount is not None else None,
            "tax_due_month": self.tax_due_month,
            "hu_due_date": self.hu_due_date.isoformat() if self.hu_due_date else None
        }

        if full:
            data["services"] = [s.to_dict() for s in self.services]
            data["notes"] = [n.to_dict() for n in self.notes]
            data["attachments"] = [a.to_dict() for a in Attachment.query.filter_by(vehicle_id=self.id).order_by(Attachment.created_at.desc()).all()]

        return data


class Service(db.Model):

    id = db.Column(db.Integer, primary_key=True)
    vehicle_id = db.Column(
        db.Integer, db.ForeignKey("vehicle.id"), nullable=False
    )
    date = db.Column(db.Date, nullable=False)
    mileage = db.Column(db.Integer)
    service_type = db.Column(db.String(100))

    engine_oil = db.Column(db.Boolean, default=False)
    oil_filter = db.Column(db.Boolean, default=False)
    spark_plugs = db.Column(db.Boolean, default=False)
    air_filter = db.Column(db.Boolean, default=False)
    cabin_filter = db.Column(db.Boolean, default=False)
    timing_belt = db.Column(db.Boolean, default=False)
    brake_fluid = db.Column(db.Boolean, default=False)
    coolant = db.Column(db.Boolean, default=False)
    transmission_oil = db.Column(db.Boolean, default=False)

    workshop = db.Column(db.String(200))
    cost = db.Column(db.Numeric(10, 2))
    notes = db.Column(db.Text)

    next_service_mileage = db.Column(db.Integer)
    next_service_date = db.Column(db.Date)

    def to_dict(self):

        return {
            "id": self.id,
            "vehicle_id": self.vehicle_id,
            "date": self.date.isoformat() if self.date else None,
            "mileage": self.mileage,
            "service_type": self.service_type,
            "engine_oil": bool(self.engine_oil),
            "oil_filter": bool(self.oil_filter),
            "spark_plugs": bool(self.spark_plugs),
            "air_filter": bool(self.air_filter),
            "cabin_filter": bool(self.cabin_filter),
            "timing_belt": bool(self.timing_belt),
            "brake_fluid": bool(self.brake_fluid),
            "coolant": bool(self.coolant),
            "transmission_oil": bool(self.transmission_oil),
            "workshop": self.workshop,
            "cost": float(self.cost) if self.cost is not None else None,
            "notes": self.notes,
            "next_service_mileage": self.next_service_mileage,
            "next_service_date": (
                self.next_service_date.isoformat()
                if self.next_service_date else None
            )
        }


class Note(db.Model):

    id = db.Column(db.Integer, primary_key=True)
    vehicle_id = db.Column(
        db.Integer, db.ForeignKey("vehicle.id"), nullable=False
    )
    title = db.Column(db.String(200))
    content = db.Column(db.Text)

    def to_dict(self):

        return {
            "id": self.id,
            "vehicle_id": self.vehicle_id,
            "title": self.title,
            "content": self.content
        }


class Setting(db.Model):

    key = db.Column(db.String(100), primary_key=True)
    value = db.Column(db.Text)


# Einstellbare Schwellen für „bald fällig“ (Standardwert, Minimum, Maximum).
DUE_SETTING_LIMITS = {
    "due_soon_days": (30, 0, 365),
    "due_soon_days_hu": (60, 0, 365),
    "due_soon_km": (1000, 0, 100000),
}


def get_app_settings():
    stored = {s.key: s.value for s in Setting.query.all()}
    result = {}
    for key, (default, minimum, maximum) in DUE_SETTING_LIMITS.items():
        try:
            value = int(stored.get(key, default))
        except (TypeError, ValueError):
            value = default
        result[key] = min(max(value, minimum), maximum)
    return result


def apply_app_settings(data):
    """Übernimmt gültige Werte aus data. Gibt eine Fehlermeldung oder None zurück."""
    if not isinstance(data, dict):
        return "Ungültige Einstellungen."
    values = {}
    for key, (_default, minimum, maximum) in DUE_SETTING_LIMITS.items():
        if key not in data:
            continue
        try:
            value = int(data[key])
        except (TypeError, ValueError):
            return f"{key} muss eine ganze Zahl sein."
        if not minimum <= value <= maximum:
            return f"{key} muss zwischen {minimum} und {maximum} liegen."
        values[key] = value
    for key, value in values.items():
        setting = db.session.get(Setting, key) or Setting(key=key)
        setting.value = str(value)
        db.session.add(setting)
    return None


class User(db.Model):

    id = db.Column(db.Integer, primary_key=True)
    username = db.Column(db.String(50), nullable=False, unique=True, index=True)
    password_hash = db.Column(db.String(255), nullable=False)
    is_admin = db.Column(db.Boolean, nullable=False, default=False)
    active = db.Column(db.Boolean, nullable=False, default=True)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))

    sessions = db.relationship("DeviceSession", backref="user", cascade="all, delete-orphan")

    def to_dict(self):
        return {
            "id": self.id,
            "username": self.username,
            "is_admin": bool(self.is_admin),
            "active": bool(self.active),
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class DeviceSession(db.Model):
    """Ein angemeldetes Gerät. Gespeichert wird nur der SHA-256-Hash des
    Geräte-Schlüssels, nie der Schlüssel selbst."""

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("user.id"), nullable=False, index=True)
    token_hash = db.Column(db.String(64), nullable=False, unique=True, index=True)
    name = db.Column(db.String(100))
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))
    last_used_at = db.Column(db.DateTime(timezone=True))

    def to_dict(self, current_id=None):
        return {
            "id": self.id,
            "user_id": self.user_id,
            "username": self.user.username if self.user else None,
            "name": self.name or "Unbekanntes Gerät",
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "last_used_at": self.last_used_at.isoformat() if self.last_used_at else None,
            "current": self.id == current_id,
        }


USERNAME_RE = re.compile(r"^[a-z0-9._-]{3,50}$")
MIN_PASSWORD_LENGTH = 10


def _hash_device_token(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _normalize_username(value):
    return (value or "").strip().lower()


def _validate_username(username):
    if not USERNAME_RE.match(username):
        return "Benutzername: 3–50 Zeichen, nur Kleinbuchstaben, Ziffern, Punkt, Binde- und Unterstrich."
    return None


def _validate_password(password):
    if not isinstance(password, str) or len(password) < MIN_PASSWORD_LENGTH:
        return f"Das Passwort muss mindestens {MIN_PASSWORD_LENGTH} Zeichen lang sein."
    if len(password) > 200:
        return "Das Passwort ist zu lang (maximal 200 Zeichen)."
    return None


def _active_admin_count(exclude_id=None):
    query = User.query.filter_by(is_admin=True, active=True)
    if exclude_id is not None:
        query = query.filter(User.id != exclude_id)
    return query.count()


class Attachment(db.Model):

    id = db.Column(db.Integer, primary_key=True)
    vehicle_id = db.Column(db.Integer, db.ForeignKey("vehicle.id"), nullable=False, index=True)
    service_id = db.Column(db.Integer, db.ForeignKey("service.id"), nullable=True, index=True)
    note_id = db.Column(db.Integer, db.ForeignKey("note.id"), nullable=True, index=True)
    filename = db.Column(db.String(255), nullable=False)
    title = db.Column(db.String(255))
    stored_filename = db.Column(db.String(255), nullable=False, unique=True)
    mime_type = db.Column(db.String(120), nullable=False)
    file_size = db.Column(db.Integer, nullable=False, default=0)
    is_vehicle_image = db.Column(db.Boolean, nullable=False, default=False)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))

    def to_dict(self):
        return {
            "id": self.id,
            "vehicle_id": self.vehicle_id,
            "service_id": self.service_id,
            "note_id": self.note_id,
            "filename": self.filename,
            "title": self.title or self.filename,
            "mime_type": self.mime_type,
            "file_size": self.file_size,
            "is_vehicle_image": bool(self.is_vehicle_image),
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "content_url": f"/api/attachments/{self.id}/content"
        }


# ============================================================
# Auth-Decorator für die API
# ============================================================

# Sperre nach zu vielen Fehlversuchen (pro Client-IP, pro Gunicorn-Worker).
AUTH_MAX_FAILURES = 10            # Fehlversuche ...
AUTH_FAILURE_WINDOW = 10 * 60     # ... innerhalb von 10 Minuten
AUTH_LOCKOUT_SECONDS = 15 * 60    # führen zu 15 Minuten Sperre

_auth_failures = {}
_auth_lock = threading.Lock()


def _auth_lockout_remaining(client):
    with _auth_lock:
        entry = _auth_failures.get(client)
        if not entry:
            return 0
        remaining = entry.get("locked_until", 0) - time.monotonic()
        return max(0, int(remaining))


def _register_auth_failure(client):
    now = time.monotonic()
    with _auth_lock:
        # Alte Einträge aufräumen, damit der Speicher nicht wächst.
        if len(_auth_failures) > 10000:
            for key in [k for k, v in _auth_failures.items()
                        if v.get("locked_until", 0) < now and now - v["first"] > AUTH_FAILURE_WINDOW]:
                del _auth_failures[key]
        entry = _auth_failures.get(client)
        if not entry or now - entry["first"] > AUTH_FAILURE_WINDOW:
            entry = {"first": now, "count": 0}
            _auth_failures[client] = entry
        entry["count"] += 1
        if entry["count"] >= AUTH_MAX_FAILURES:
            entry["locked_until"] = now + AUTH_LOCKOUT_SECONDS
            entry["first"] = now
            entry["count"] = 0
            app.logger.warning("Zu viele ungültige Token-Versuche von %s – gesperrt für %s s", client, AUTH_LOCKOUT_SECONDS)


def require_token(view):

    @wraps(view)
    def wrapped(*args, **kwargs):

        client = request.remote_addr or "unbekannt"

        if _auth_lockout_remaining(client) > 0:
            abort(429)

        auth_header = request.headers.get("Authorization", "")

        token = (
            auth_header[7:]
            if auth_header.startswith("Bearer ")
            else ""
        )

        g.user = None
        g.device_session = None
        g.is_admin = False
        g.master_token = False

        # 1) Notfall-/Admin-Zugang: Token aus /etc/serviceplan.env.
        #    Zeitkonstanter Vergleich, damit die Antwortzeit nichts verrät.
        if token and ALLOW_MASTER_TOKEN and hmac.compare_digest(token.encode("utf-8"), API_TOKEN.encode("utf-8")):
            g.is_admin = True
            g.master_token = True
            return view(*args, **kwargs)

        # 2) Geräte-Schlüssel aus einer Anmeldung mit Benutzer + Passwort.
        device = None
        if token and len(token) <= 200:
            device = DeviceSession.query.filter_by(token_hash=_hash_device_token(token)).first()
        if not device or not device.user or not device.user.active:
            _register_auth_failure(client)
            abort(401)

        now = datetime.now(timezone.utc)
        last = device.last_used_at or device.created_at
        if last is not None and last.tzinfo is None:
            last = last.replace(tzinfo=timezone.utc)

        # Geräte, die sehr lange nicht benutzt wurden, verlieren ihre Anmeldung.
        if SESSION_IDLE_DAYS > 0 and last is not None and (now - last).days >= SESSION_IDLE_DAYS:
            app.logger.info("Geräte-Anmeldung %s von %s abgelaufen", device.id, device.user.username)
            db.session.delete(device)
            db.session.commit()
            abort(401)

        g.user = device.user
        g.device_session = device
        g.is_admin = bool(device.user.is_admin)

        # „Zuletzt verwendet“ nur alle paar Minuten schreiben.
        last = device.last_used_at
        if last is not None and last.tzinfo is None:
            last = last.replace(tzinfo=timezone.utc)
        if last is None or (now - last).total_seconds() > 300:
            device.last_used_at = now
            db.session.commit()

        return view(*args, **kwargs)

    return wrapped


def require_admin(view):

    @wraps(view)
    def wrapped(*args, **kwargs):
        if not g.get("is_admin"):
            abort(403)
        return view(*args, **kwargs)

    return require_token(wrapped)


@app.errorhandler(401)
def handle_unauthorized(error):
    response = jsonify({"error": "Ungültiges oder fehlendes Token."})
    # Kennzeichnet, dass ServicePlan selbst das Token abgelehnt hat – im
    # Unterschied zu einem 401 eines vorgeschalteten Proxys (z.B. Authelia).
    response.headers["X-ServicePlan-Auth"] = "invalid-token"
    return response, 401


@app.errorhandler(403)
def handle_forbidden(error):
    return jsonify({"error": "Dafür fehlen die Berechtigungen (nur Administratoren)."}), 403


@app.errorhandler(429)
def handle_too_many_requests(error):
    response = jsonify({"error": "Zu viele ungültige Anmeldeversuche. Bitte später erneut versuchen."})
    response.headers["Retry-After"] = str(AUTH_LOCKOUT_SECONDS)
    return response, 429


@app.errorhandler(413)
def handle_too_large(error):
    return jsonify({"error": "Datei ist zu groß (maximal 50 MB)."}), 413


@app.errorhandler(404)
def handle_not_found(error):
    return jsonify({"error": "Nicht gefunden."}), 404


@app.errorhandler(400)
def handle_bad_request(error):
    return jsonify({"error": "Ungültige Anfrage."}), 400


@app.errorhandler(Exception)
def handle_unexpected_error(error):

    # Reguläre HTTP-Fehler (404, 401, ...) unverändert weiterreichen,
    # nur echte, unerwartete Fehler abfangen und als JSON 500 melden.
    if isinstance(error, HTTPException):
        return error

    db.session.rollback()

    app.logger.exception("Unerwarteter Fehler")

    return jsonify({"error": "Interner Serverfehler."}), 500


CONTENT_SECURITY_POLICY = "; ".join([
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-src 'none'",
    # PDFs werden als blob:-Dokument im neuen Tab angezeigt; der PDF-Viewer
    # des Browsers zählt als Plugin und braucht daher object-src blob:.
    "object-src 'self' blob:",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
])


@app.after_request
def add_security_headers(response):
    headers = response.headers
    if response.status_code == 204:
        # Leere Antworten ohne (irreführenden) Content-Type text/html ausliefern.
        headers.pop("Content-Type", None)
    headers.setdefault("Content-Security-Policy", CONTENT_SECURITY_POLICY)
    headers.setdefault("X-Content-Type-Options", "nosniff")
    headers.setdefault("X-Frame-Options", "DENY")
    headers.setdefault("Referrer-Policy", "no-referrer")
    headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
    headers.setdefault("Cross-Origin-Resource-Policy", "same-origin")
    headers.setdefault("Permissions-Policy", "geolocation=(), microphone=(), camera=(self), payment=(), usb=()")
    if request.is_secure:
        headers.setdefault("Strict-Transport-Security", "max-age=31536000")
    if request.path.startswith("/api/"):
        # API-Antworten enthalten persönliche Daten: nie in fremden Caches ablegen.
        headers.setdefault("Cache-Control", "no-store")
    return response


@app.route("/service-worker.js")
def service_worker():
    response = send_from_directory(app.root_path, "service-worker.js", mimetype="application/javascript")
    response.headers["Cache-Control"] = "no-cache"
    return response

# ============================================================
# PWA-Shell (statische Seite, keine Nutzdaten enthalten)
# ============================================================

@app.route("/")
def index():
    response = app.make_response(render_template("index.html", asset_version=ASSET_VERSION))
    # Die Startseite immer beim Server nachfragen, damit neue Versionen
    # sofort ankommen. Offline liefert der Service Worker die gespeicherte Kopie.
    response.headers["Cache-Control"] = "no-cache"
    return response


# ============================================================
# API: Anmeldung, Geräte und Benutzer
# ============================================================

# Platzhalter-Hash, damit eine Anmeldung mit unbekanntem Benutzernamen gleich
# lange dauert wie eine mit falschem Passwort.
_DUMMY_PASSWORD_HASH = generate_password_hash(secrets.token_hex(16))


def _create_device_session(user, device_name):
    token = secrets.token_urlsafe(32)
    device = DeviceSession(
        user_id=user.id,
        token_hash=_hash_device_token(token),
        name=(device_name or "").strip()[:100] or "Unbekanntes Gerät",
        last_used_at=datetime.now(timezone.utc),
    )
    db.session.add(device)
    db.session.commit()
    return token, device


def _current_account():
    if g.get("master_token"):
        return {"type": "master", "username": None, "is_admin": True, "device_id": None}
    return {
        "type": "user",
        "username": g.user.username,
        "user_id": g.user.id,
        "is_admin": bool(g.user.is_admin),
        "device_id": g.device_session.id if g.device_session else None,
    }


@app.route("/api/auth/login", methods=["POST"])
def api_login():
    client = request.remote_addr or "unbekannt"
    if _auth_lockout_remaining(client) > 0:
        abort(429)

    data = request.get_json(force=True, silent=True) or {}
    username = _normalize_username(data.get("username"))
    password = data.get("password") if isinstance(data.get("password"), str) else ""
    if len(password) > 200:
        password = ""  # überlange Eingaben nicht hashen (Rechenzeit-Schutz)

    user = User.query.filter_by(username=username).first() if username else None
    password_ok = check_password_hash(user.password_hash if user else _DUMMY_PASSWORD_HASH, password)

    if not user or not password_ok or not user.active:
        _register_auth_failure(client)
        app.logger.warning("Fehlgeschlagene Anmeldung für %r von %s", username[:50], client)
        # Bewusst 400 statt 401: Ein fehlgeschlagener Login soll nicht wie ein
        # abgelaufenes Geräte-Token behandelt werden.
        return jsonify({"error": "Benutzername oder Passwort ist falsch."}), 400

    token, device = _create_device_session(user, data.get("device_name"))
    app.logger.info("Anmeldung: %s auf „%s“", user.username, device.name)
    return jsonify({
        "token": token,
        "account": {"type": "user", "username": user.username, "user_id": user.id,
                    "is_admin": bool(user.is_admin), "device_id": device.id},
    })


_setup_lock = threading.Lock()


@app.route("/api/auth/setup", methods=["GET"])
def api_setup_status():
    """Zeigt der App, ob noch kein Benutzer existiert (Ersteinrichtung)."""
    return jsonify({"needs_setup": User.query.count() == 0})


@app.route("/api/auth/setup", methods=["POST"])
def api_setup():
    """Legt bei einer frischen Installation den ersten Administrator an.

    Nur möglich, solange es noch keinen Benutzer gibt, und nur mit dem
    Einrichtungs-Code (SERVICEPLAN_API_TOKEN aus /etc/serviceplan.env). So kann
    niemand aus dem Internet einer frisch installierten App zuvorkommen.
    """
    client = request.remote_addr or "unbekannt"
    if _auth_lockout_remaining(client) > 0:
        abort(429)

    data = request.get_json(force=True, silent=True) or {}
    setup_code = data.get("setup_code") if isinstance(data.get("setup_code"), str) else ""
    username = _normalize_username(data.get("username"))
    password = data.get("password")

    with _setup_lock:
        if User.query.count() > 0:
            return jsonify({"error": "Die Einrichtung ist bereits abgeschlossen. Bitte normal anmelden."}), 409

        if not setup_code or len(setup_code) > 500 or not hmac.compare_digest(
            setup_code.strip().encode("utf-8"), API_TOKEN.encode("utf-8")
        ):
            _register_auth_failure(client)
            app.logger.warning("Ersteinrichtung mit falschem Einrichtungs-Code von %s", client)
            return jsonify({"error": "Der Einrichtungs-Code ist falsch."}), 400

        error = _validate_username(username) or _validate_password(password)
        if error:
            return jsonify({"error": error}), 400

        user = User(username=username, password_hash=generate_password_hash(password), is_admin=True, active=True)
        db.session.add(user)
        db.session.commit()

    token, device = _create_device_session(user, data.get("device_name"))
    app.logger.info("Ersteinrichtung: Administrator %s angelegt", user.username)
    return jsonify({
        "token": token,
        "account": {"type": "user", "username": user.username, "user_id": user.id,
                    "is_admin": True, "device_id": device.id},
    })


@app.route("/api/auth/me")
@require_token
def api_me():
    return jsonify(_current_account())


@app.route("/api/auth/logout", methods=["POST"])
@require_token
def api_logout():
    if g.device_session is not None:
        db.session.delete(g.device_session)
        db.session.commit()
    return "", 204


@app.route("/api/auth/password", methods=["PUT"])
@require_token
def api_change_password():
    if g.user is None:
        return jsonify({"error": "Mit dem Notfall-Token gibt es kein eigenes Passwort."}), 400
    data = request.get_json(force=True, silent=True) or {}
    if not check_password_hash(g.user.password_hash, data.get("current_password") or ""):
        _register_auth_failure(request.remote_addr or "unbekannt")
        return jsonify({"error": "Das aktuelle Passwort ist falsch."}), 400
    error = _validate_password(data.get("new_password"))
    if error:
        return jsonify({"error": error}), 400
    g.user.password_hash = generate_password_hash(data["new_password"])
    # Aus Sicherheitsgründen alle ANDEREN Geräte dieses Benutzers abmelden.
    removed = 0
    for device in list(g.user.sessions):
        if g.device_session is None or device.id != g.device_session.id:
            db.session.delete(device)
            removed += 1
    db.session.commit()
    return jsonify({"ok": True, "signed_out_devices": removed})


@app.route("/api/auth/devices")
@require_token
def api_list_devices():
    query = DeviceSession.query
    if not g.is_admin:
        query = query.filter_by(user_id=g.user.id)
    devices = query.order_by(DeviceSession.last_used_at.desc()).all()
    current_id = g.device_session.id if g.device_session else None
    return jsonify([d.to_dict(current_id) for d in devices])


@app.route("/api/auth/devices/<int:device_id>", methods=["DELETE"])
@require_token
def api_delete_device(device_id):
    device = db.get_or_404(DeviceSession, device_id)
    if not g.is_admin and device.user_id != g.user.id:
        abort(404)
    db.session.delete(device)
    db.session.commit()
    return "", 204


@app.route("/api/users")
@require_admin
def api_list_users():
    return jsonify([u.to_dict() for u in User.query.order_by(User.username).all()])


@app.route("/api/users", methods=["POST"])
@require_admin
def api_create_user():
    data = request.get_json(force=True, silent=True) or {}
    username = _normalize_username(data.get("username"))
    error = _validate_username(username) or _validate_password(data.get("password"))
    if error:
        return jsonify({"error": error}), 400
    if User.query.filter_by(username=username).first():
        return jsonify({"error": "Diesen Benutzernamen gibt es bereits."}), 400
    user = User(username=username, password_hash=generate_password_hash(data["password"]),
                is_admin=bool(data.get("is_admin")), active=True)
    db.session.add(user)
    db.session.commit()
    return jsonify(user.to_dict()), 201


@app.route("/api/users/<int:user_id>", methods=["PUT"])
@require_admin
def api_update_user(user_id):
    user = db.get_or_404(User, user_id)
    data = request.get_json(force=True, silent=True) or {}

    removing_admin = ("is_admin" in data and not data["is_admin"] and user.is_admin) or \
                     ("active" in data and not data["active"] and user.is_admin and user.active)
    if removing_admin and _active_admin_count(exclude_id=user.id) == 0:
        return jsonify({"error": "Es muss mindestens ein aktiver Administrator bleiben."}), 400

    if "password" in data:
        error = _validate_password(data.get("password"))
        if error:
            return jsonify({"error": error}), 400
        user.password_hash = generate_password_hash(data["password"])
        # Nach dem Zurücksetzen alle Geräte des Benutzers abmelden.
        for device in list(user.sessions):
            db.session.delete(device)
    if "is_admin" in data:
        user.is_admin = bool(data["is_admin"])
    if "active" in data:
        user.active = bool(data["active"])
        if not user.active:
            for device in list(user.sessions):
                db.session.delete(device)
    db.session.commit()
    return jsonify(user.to_dict())


@app.route("/api/users/<int:user_id>", methods=["DELETE"])
@require_admin
def api_delete_user(user_id):
    user = db.get_or_404(User, user_id)
    if user.is_admin and user.active and _active_admin_count(exclude_id=user.id) == 0:
        return jsonify({"error": "Der letzte aktive Administrator kann nicht gelöscht werden."}), 400
    db.session.delete(user)
    db.session.commit()
    return "", 204


# ============================================================
# API: Voller Datenabgleich
# ============================================================

@app.route("/api/sync")
@require_token
def api_sync():

    vehicles = Vehicle.query.order_by(Vehicle.name).all()

    return jsonify({
        "server_time": datetime.now(timezone.utc).isoformat(),
        "vehicles": [v.to_dict(full=True) for v in vehicles],
        "settings": get_app_settings()
    })


# ============================================================
# API: Einstellungen
# ============================================================

@app.route("/api/settings", methods=["GET"])
@require_token
def api_get_settings():
    return jsonify(get_app_settings())


@app.route("/api/settings", methods=["PUT"])
@require_token
def api_update_settings():
    data = request.get_json(force=True, silent=True)
    error = apply_app_settings(data)
    if error:
        return jsonify({"error": error}), 400
    db.session.commit()
    return jsonify(get_app_settings())


# ============================================================
# API: Fahrzeuge
# ============================================================

VEHICLE_FIELDS = [
    "name", "brand", "model", "engine", "year",
    "color", "license_plate", "mileage", "fin", "photo_attachment_id",
    "purchase_price", "purchase_date", "insurance_amount", "insurance_frequency",
    "insurance_due_month", "tax_amount", "tax_due_month", "hu_due_date"
]

VEHICLE_DATE_FIELDS = {"purchase_date", "hu_due_date"}


def end_of_month(value):
    return value.replace(day=calendar.monthrange(value.year, value.month)[1])


def parse_vehicle_date(field, value):
    """Wandelt einen Datumswert um. Die HU wird nur mit Monat/Jahr geführt
    und immer als letzter Tag des Monats gespeichert (gültig bis Monatsende).
    Akzeptiert für die HU auch „YYYY-MM“."""
    if not value:
        return None
    if field == "hu_due_date":
        if len(value) == 7:
            value = value + "-01"
        return end_of_month(date.fromisoformat(value))
    return date.fromisoformat(value)


@app.route("/api/vehicles", methods=["POST"])
@require_token
def api_create_vehicle():

    data = request.get_json(force=True, silent=True) or {}

    if not data.get("name"):
        return jsonify({"error": "Name ist erforderlich."}), 400

    values = {field: data.get(field) for field in VEHICLE_FIELDS}
    for field in VEHICLE_DATE_FIELDS:
        values[field] = parse_vehicle_date(field, values.get(field))
    vehicle = Vehicle(**values)

    db.session.add(vehicle)
    db.session.commit()

    return jsonify(vehicle.to_dict()), 201


@app.route("/api/vehicles/<int:vehicle_id>", methods=["PUT"])
@require_token
def api_update_vehicle(vehicle_id):

    vehicle = db.get_or_404(Vehicle, vehicle_id)
    data = request.get_json(force=True, silent=True) or {}

    for field in VEHICLE_FIELDS:
        if field in data:
            value = data[field]
            if field in VEHICLE_DATE_FIELDS:
                value = parse_vehicle_date(field, value)
            setattr(vehicle, field, value)

    db.session.commit()

    return jsonify(vehicle.to_dict())


@app.route("/api/vehicles/<int:vehicle_id>", methods=["DELETE"])
@require_token
def api_delete_vehicle(vehicle_id):

    vehicle = db.get_or_404(Vehicle, vehicle_id)

    for attachment in Attachment.query.filter_by(vehicle_id=vehicle.id).all():
        path = _attachment_path(attachment)
        db.session.delete(attachment)
        try:
            if os.path.isfile(path):
                os.remove(path)
        except OSError:
            pass

    db.session.delete(vehicle)
    db.session.commit()

    return "", 204


# ============================================================
# API: Wartungen
# ============================================================

SERVICE_BOOL_FIELDS = [
    "engine_oil", "oil_filter", "spark_plugs", "air_filter",
    "cabin_filter", "timing_belt", "brake_fluid", "coolant",
    "transmission_oil"
]


def apply_service_fields(service, data):

    if "date" in data and data["date"]:
        service.date = date.fromisoformat(data["date"])

    if "mileage" in data:
        service.mileage = data["mileage"]

    if "service_type" in data:
        service.service_type = data["service_type"]

    for field in SERVICE_BOOL_FIELDS:
        if field in data:
            setattr(service, field, bool(data[field]))

    if "workshop" in data:
        service.workshop = data["workshop"]

    if "cost" in data:
        service.cost = data["cost"]

    if "notes" in data:
        service.notes = data["notes"]

    if "next_service_mileage" in data:
        service.next_service_mileage = data["next_service_mileage"]

    if "next_service_date" in data:
        service.next_service_date = (
            date.fromisoformat(data["next_service_date"])
            if data["next_service_date"] else None
        )


def bump_vehicle_mileage(vehicle, mileage):

    if mileage is None:
        return

    if vehicle.mileage is None or mileage > vehicle.mileage:
        vehicle.mileage = mileage


@app.route("/api/services", methods=["POST"])
@require_token
def api_create_service():

    data = request.get_json(force=True, silent=True) or {}

    vehicle = db.get_or_404(Vehicle, data.get("vehicle_id"))

    if not data.get("date"):
        return jsonify({"error": "Datum ist erforderlich."}), 400

    service = Service(
        vehicle_id=vehicle.id,
        date=date.fromisoformat(data["date"])
    )
    apply_service_fields(service, data)

    db.session.add(service)

    bump_vehicle_mileage(vehicle, service.mileage)

    db.session.commit()

    return jsonify(service.to_dict()), 201


@app.route("/api/services/<int:service_id>", methods=["PUT"])
@require_token
def api_update_service(service_id):

    service = db.get_or_404(Service, service_id)
    data = request.get_json(force=True, silent=True) or {}

    apply_service_fields(service, data)

    bump_vehicle_mileage(service.vehicle, service.mileage)

    db.session.commit()

    return jsonify(service.to_dict())


@app.route("/api/services/<int:service_id>", methods=["DELETE"])
@require_token
def api_delete_service(service_id):

    service = db.get_or_404(Service, service_id)

    Attachment.query.filter_by(service_id=service.id).update({"service_id": None}, synchronize_session=False)
    db.session.delete(service)
    db.session.commit()

    return "", 204


# ============================================================
# API: Notizen
# ============================================================

@app.route("/api/notes", methods=["POST"])
@require_token
def api_create_note():

    data = request.get_json(force=True, silent=True) or {}

    vehicle = db.get_or_404(Vehicle, data.get("vehicle_id"))

    note = Note(
        vehicle_id=vehicle.id,
        title=data.get("title"),
        content=data.get("content")
    )

    db.session.add(note)
    db.session.commit()

    return jsonify(note.to_dict()), 201


@app.route("/api/notes/<int:note_id>", methods=["PUT"])
@require_token
def api_update_note(note_id):

    note = db.get_or_404(Note, note_id)
    data = request.get_json(force=True, silent=True) or {}

    if "title" in data:
        note.title = data["title"]

    if "content" in data:
        note.content = data["content"]

    db.session.commit()

    return jsonify(note.to_dict())


@app.route("/api/notes/<int:note_id>", methods=["DELETE"])
@require_token
def api_delete_note(note_id):

    note = db.get_or_404(Note, note_id)

    Attachment.query.filter_by(note_id=note.id).update({"note_id": None}, synchronize_session=False)
    db.session.delete(note)
    db.session.commit()

    return "", 204


# ============================================================
# API: Bilder & Dokumente
# ============================================================

def _attachment_path(attachment):
    return os.path.join(UPLOAD_DIR, attachment.stored_filename)


# Dateitypen, die die App direkt anzeigen darf. Alles andere (z.B. HTML, SVG,
# JavaScript) wird als neutraler Download gespeichert und ausgeliefert, damit
# eine hochgeladene Datei keinen Code im Kontext der App ausführen kann.
SAFE_INLINE_MIME_TYPES = {
    "image/jpeg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif", "image/bmp", "image/avif",
    "application/pdf", "text/plain",
}
DOWNLOAD_MIME_TYPES = {
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/zip", "application/octet-stream",
}


def _sanitize_mime_type(mime_type):
    mime_type = (mime_type or "").split(";")[0].strip().lower()
    if mime_type in SAFE_INLINE_MIME_TYPES or mime_type in DOWNLOAD_MIME_TYPES:
        return mime_type
    return "application/octet-stream"


def _safe_filename(filename):
    filename = os.path.basename(filename or "datei")
    return filename[:255] or "datei"


@app.route("/api/attachments", methods=["POST"])
@require_token
def api_create_attachment():
    file = request.files.get("file")
    if not file or not file.filename:
        return jsonify({"error": "Keine Datei übermittelt."}), 400

    vehicle_id = request.form.get("vehicle_id", type=int)
    service_id = request.form.get("service_id", type=int)
    note_id = request.form.get("note_id", type=int)
    is_vehicle_image = request.form.get("is_vehicle_image", "0").lower() in ("1", "true", "yes", "on")

    if not vehicle_id:
        return jsonify({"error": "vehicle_id ist erforderlich."}), 400
    vehicle = db.get_or_404(Vehicle, vehicle_id)

    if service_id:
        service = db.get_or_404(Service, service_id)
        if service.vehicle_id != vehicle.id:
            return jsonify({"error": "Wartung gehört nicht zu diesem Fahrzeug."}), 400
    if note_id:
        note = db.get_or_404(Note, note_id)
        if note.vehicle_id != vehicle.id:
            return jsonify({"error": "Notiz gehört nicht zu diesem Fahrzeug."}), 400

    import uuid
    extension = os.path.splitext(file.filename or "")[1].lower()
    if not re.fullmatch(r"\.[a-z0-9]{1,10}", extension):
        extension = ""
    stored_filename = f"{uuid.uuid4().hex}{extension}"
    path = os.path.join(UPLOAD_DIR, stored_filename)
    file.save(path)
    size = os.path.getsize(path)

    attachment = Attachment(
        vehicle_id=vehicle.id,
        service_id=service_id,
        note_id=note_id,
        filename=_safe_filename(file.filename),
        title=_safe_filename(request.form.get("title") or file.filename),
        stored_filename=stored_filename,
        mime_type=_sanitize_mime_type(file.mimetype),
        file_size=size,
        is_vehicle_image=is_vehicle_image
    )
    db.session.add(attachment)
    db.session.flush()

    if is_vehicle_image:
        if vehicle.photo_attachment_id and vehicle.photo_attachment_id != attachment.id:
            old = db.session.get(Attachment, vehicle.photo_attachment_id)
            if old:
                old.is_vehicle_image = False
        vehicle.photo_attachment_id = attachment.id

    db.session.commit()
    return jsonify(attachment.to_dict()), 201


@app.route("/api/attachments/<int:attachment_id>/content")
@require_token
def api_attachment_content(attachment_id):
    attachment = db.get_or_404(Attachment, attachment_id)
    path = _attachment_path(attachment)
    if not os.path.isfile(path):
        abort(404)
    mime_type = _sanitize_mime_type(attachment.mime_type)
    inline = mime_type in SAFE_INLINE_MIME_TYPES
    response = send_file(
        path,
        mimetype=mime_type,
        download_name=attachment.filename,
        as_attachment=not inline,
        conditional=True
    )
    # Auch angezeigte Dateien dürfen keine Skripte ausführen.
    response.headers["Content-Security-Policy"] = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox"
    return response


@app.route("/api/vehicles/<int:vehicle_id>/export.pdf")
@require_token
def api_export_vehicle_pdf(vehicle_id):
    vehicle = db.get_or_404(Vehicle, vehicle_id)
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, Flowable
    from xml.sax.saxutils import escape

    services = Service.query.filter_by(vehicle_id=vehicle.id).order_by(Service.date.desc(), Service.id.desc()).all()
    attachments = Attachment.query.filter_by(vehicle_id=vehicle.id).filter(Attachment.service_id.isnot(None)).all()
    service_by_id = {service.id: service for service in services}
    attachments_by_service = {}
    for attachment in attachments:
        if attachment.service_id in service_by_id:
            attachments_by_service.setdefault(attachment.service_id, []).append(attachment)
    for values in attachments_by_service.values():
        values.sort(key=lambda item: (str(item.created_at or ""), item.id), reverse=True)

    class AttachmentIcon(Flowable):
        def __init__(self):
            super().__init__()
            self.width, self.height = 13, 15

        def draw(self):
            self.canv.saveState()
            self.canv.setStrokeColor(colors.HexColor("#2563eb"))
            self.canv.setLineWidth(1.5)
            path = self.canv.beginPath()
            path.moveTo(3, 4)
            path.curveTo(1, 6, 1, 8, 3, 10)
            path.lineTo(8, 14)
            path.curveTo(11, 16, 14, 13, 11, 10)
            path.lineTo(6, 5)
            path.curveTo(5, 4, 3, 6, 4, 7)
            path.lineTo(9, 12)
            self.canv.drawPath(path, stroke=1, fill=0)
            self.canv.restoreState()

    output = io.BytesIO()
    pdf = SimpleDocTemplate(output, pagesize=A4, rightMargin=17*mm, leftMargin=17*mm, topMargin=16*mm, bottomMargin=16*mm, title=f"Fahrzeugbericht - {vehicle.name}")
    styles = getSampleStyleSheet()
    styles.add(ParagraphStyle(name="VehicleTitle", parent=styles["Title"], textColor=colors.HexColor("#1d4ed8"), spaceAfter=12))
    styles.add(ParagraphStyle(name="SmallNote", parent=styles["BodyText"], fontSize=8.5, leading=11))
    story = [Paragraph("Fahrzeugbericht", styles["VehicleTitle"]), Paragraph(escape(vehicle.name or "Fahrzeug"), styles["Heading1"]), Spacer(1, 4*mm)]

    vehicle_info = [
        ("Marke", vehicle.brand), ("Modell", vehicle.model), ("Motor", vehicle.engine), ("Baujahr", vehicle.year),
        ("Farbe", vehicle.color), ("Kennzeichen", vehicle.license_plate), ("FIN / VIN", vehicle.fin),
        ("Kilometerstand", f"{vehicle.mileage} km" if vehicle.mileage is not None else None),
        ("HU / TÜV fällig", vehicle.hu_due_date.strftime("%m/%Y") if vehicle.hu_due_date else None), ("", "")
    ]
    vehicle_rows = []
    for idx in range(0, len(vehicle_info), 2):
        left, right = vehicle_info[idx], vehicle_info[idx + 1]
        vehicle_rows.append([
            Paragraph(f"<b>{escape(left[0])}</b><br/>{escape(str(left[1] or '–'))}", styles["BodyText"]),
            Paragraph(f"<b>{escape(right[0])}</b><br/>{escape(str(right[1] or '–'))}" if right[0] else "", styles["BodyText"])
        ])
    vehicle_table = Table(vehicle_rows, colWidths=[87*mm, 87*mm], hAlign="LEFT")
    vehicle_table.setStyle(TableStyle([("BACKGROUND", (0,0), (-1,-1), colors.HexColor("#f3f4f6")), ("BOX", (0,0), (-1,-1), .4, colors.HexColor("#d1d5db")), ("INNERGRID", (0,0), (-1,-1), .3, colors.HexColor("#d1d5db")), ("VALIGN", (0,0), (-1,-1), "TOP"), ("LEFTPADDING", (0,0), (-1,-1), 8), ("RIGHTPADDING", (0,0), (-1,-1), 8), ("TOPPADDING", (0,0), (-1,-1), 7), ("BOTTOMPADDING", (0,0), (-1,-1), 7)]))
    story.extend([Paragraph("Fahrzeugdaten", styles["Heading2"]), vehicle_table, Spacer(1, 7*mm), Paragraph("Wartungshistorie", styles["Heading2"])])

    work_labels = {
        "engine_oil": "Motoröl", "oil_filter": "Ölfilter", "spark_plugs": "Zündkerzen",
        "air_filter": "Luftfilter", "cabin_filter": "Innenraumfilter", "timing_belt": "Zahnriemen",
        "brake_fluid": "Bremsflüssigkeit", "coolant": "Kühlmittel", "transmission_oil": "Getriebeöl"
    }
    if not services:
        story.append(Paragraph("Keine Wartungen erfasst.", styles["BodyText"]))
    for service in services:
        heading = f"{service.date.strftime('%d.%m.%Y') if service.date else 'Ohne Datum'} – {escape(service.service_type or 'Wartung')}"
        details = []
        if service.mileage is not None: details.append(f"Kilometerstand: {service.mileage} km")
        if service.workshop: details.append(f"Werkstatt: {escape(service.workshop)}")
        work_done = [label for field, label in work_labels.items() if getattr(service, field, False)]
        if work_done: details.append("Arbeiten: " + ", ".join(work_done))
        if service.notes: details.append("Notiz: " + escape(service.notes).replace("\n", "<br/>"))
        if service.next_service_date: details.append(f"Nächste Wartung: {service.next_service_date.strftime('%d.%m.%Y')}")
        if service.next_service_mileage is not None: details.append(f"Nächste Wartung bei: {service.next_service_mileage} km")
        icon_cell = AttachmentIcon() if attachments_by_service.get(service.id) else ""
        service_box = Table([[icon_cell, Paragraph(f"<b>{heading}</b>", styles["BodyText"])], ["", Paragraph("<br/>".join(details) if details else "Keine weiteren Angaben.", styles["SmallNote"])]], colWidths=[9*mm, 165*mm], hAlign="LEFT")
        service_box.setStyle(TableStyle([("BOX", (0,0), (-1,-1), .6, colors.HexColor("#94a3b8")), ("BACKGROUND", (0,0), (-1,0), colors.HexColor("#eff6ff")), ("VALIGN", (0,0), (-1,-1), "MIDDLE"), ("SPAN", (0,0), (0,1)), ("LEFTPADDING", (0,0), (-1,-1), 7), ("RIGHTPADDING", (0,0), (-1,-1), 7), ("TOPPADDING", (0,0), (-1,-1), 6), ("BOTTOMPADDING", (0,0), (-1,-1), 6)]))
        story.extend([service_box, Spacer(1, 3*mm)])

    ordered_attachments = sorted(attachments, key=lambda item: (service_by_id[item.service_id].date or date.min, str(item.created_at or ""), item.id), reverse=True)
    story.extend([PageBreak(), Paragraph("Wartungsdokumente", styles["Heading1"])])
    if not ordered_attachments:
        story.append(Paragraph("Zu den Wartungen sind keine Dokumente angehängt.", styles["BodyText"]))
    else:
        story.append(Paragraph("Die Büroklammer markiert Wartungen mit Anlagen. Nach dieser Übersicht folgen die Originalseiten oder die eingebetteten Originaldateien.", styles["BodyText"]))
        story.append(Spacer(1, 4*mm))
        for attachment in ordered_attachments:
            service = service_by_id[attachment.service_id]
            service_date = service.date.strftime('%d.%m.%Y') if service.date else "Ohne Datum"
            service_label = service.service_type or "Wartung"
            rows = [[Paragraph(f"<b>{escape(attachment.title or attachment.filename)}</b><br/>Zugeordnet zu: {escape(service_date)} – {escape(service_label)}<br/>Datei: {escape(attachment.filename)}", styles["BodyText"])]]
            item_table = Table(rows, colWidths=[174*mm], hAlign="LEFT")
            item_table.setStyle(TableStyle([("BACKGROUND", (0,0), (-1,-1), colors.HexColor("#f8fafc")), ("BOX", (0,0), (-1,-1), .4, colors.HexColor("#cbd5e1")), ("LEFTPADDING", (0,0), (-1,-1), 8), ("RIGHTPADDING", (0,0), (-1,-1), 8), ("TOPPADDING", (0,0), (-1,-1), 7), ("BOTTOMPADDING", (0,0), (-1,-1), 7)]))
            story.extend([item_table, Spacer(1, 3*mm)])

    pdf.build(story)

    # PDF- und Bilddateien werden sichtbar in den Bericht übernommen.
    # Andere Originalformate werden als PDF-Dateianlage eingebettet.
    from pypdf import PdfReader, PdfWriter
    from reportlab.pdfgen import canvas
    from reportlab.lib.utils import ImageReader

    writer = PdfWriter()
    report_reader = PdfReader(io.BytesIO(output.getvalue()))
    for page in report_reader.pages:
        writer.add_page(page)

    def append_generated_pdf(pdf_bytes):
        reader = PdfReader(io.BytesIO(pdf_bytes))
        for page in reader.pages:
            writer.add_page(page)

    for index, attachment in enumerate(ordered_attachments, start=1):
        attachment_path = _attachment_path(attachment)
        if not os.path.isfile(attachment_path):
            continue
        with open(attachment_path, "rb") as file_handle:
            original_bytes = file_handle.read()

        safe_attachment_name = re.sub(r"[^A-Za-z0-9._-]+", "_", attachment.filename or f"Anlage_{index}")
        try:
            writer.add_attachment(f"{index:02d}_{safe_attachment_name}", original_bytes)
        except Exception:
            app.logger.exception("PDF-Anlage konnte nicht eingebettet werden: %s", attachment.id)

        file_type = (attachment.mime_type or "").lower()
        extension = os.path.splitext(attachment.filename or "")[1].lower()
        if file_type == "application/pdf" or extension == ".pdf":
            try:
                attached_reader = PdfReader(io.BytesIO(original_bytes))
                if attached_reader.is_encrypted and not attached_reader.decrypt(""):
                    raise ValueError("Das PDF ist verschlüsselt.")
                for page in attached_reader.pages:
                    writer.add_page(page)
            except Exception:
                app.logger.exception("PDF-Inhalt konnte nicht angefügt werden: %s", attachment.id)
        elif file_type.startswith("image/") or extension in {".png", ".jpg", ".jpeg", ".gif", ".bmp"}:
            try:
                image = ImageReader(io.BytesIO(original_bytes))
                image_width, image_height = image.getSize()
                page_width, page_height = A4
                max_width, max_height = page_width - 40*mm, page_height - 55*mm
                scale = min(max_width / image_width, max_height / image_height)
                draw_width, draw_height = image_width * scale, image_height * scale
                image_buffer = io.BytesIO()
                image_canvas = canvas.Canvas(image_buffer, pagesize=A4)
                image_canvas.drawImage(image, (page_width-draw_width)/2, (page_height-draw_height)/2, width=draw_width, height=draw_height, preserveAspectRatio=True, mask="auto")
                image_canvas.save()
                append_generated_pdf(image_buffer.getvalue())
            except Exception:
                app.logger.exception("Bild konnte nicht als PDF-Seite eingebettet werden: %s", attachment.id)

    merged_output = io.BytesIO()
    writer.write(merged_output)
    merged_output.seek(0)
    safe_name = re.sub(r"[^A-Za-z0-9_-]+", "_", vehicle.name or "Fahrzeug").strip("_") or "Fahrzeug"
    return send_file(merged_output, mimetype="application/pdf", as_attachment=True, download_name=f"{safe_name}_Wartungsbericht.pdf")


@app.route("/api/attachments/<int:attachment_id>", methods=["DELETE"])
@require_token
def api_delete_attachment(attachment_id):
    attachment = db.get_or_404(Attachment, attachment_id)
    vehicle = db.session.get(Vehicle, attachment.vehicle_id)
    if vehicle and vehicle.photo_attachment_id == attachment.id:
        vehicle.photo_attachment_id = None
    path = _attachment_path(attachment)
    db.session.delete(attachment)
    db.session.commit()
    try:
        if os.path.isfile(path):
            os.remove(path)
    except OSError:
        app.logger.warning("Datei konnte nicht gelöscht werden: %s", path)
    return "", 204


# ============================================================
# API: Backup Export / Import
# (gleiches JSON-Format wie im alten ServicePlan)
# ============================================================

@app.route("/api/backup/export")
@require_token
def api_export():
    """Exportiert alle ServicePlan-Daten inklusive aller Anhänge als ZIP."""
    vehicles_data = []
    for vehicle in Vehicle.query.order_by(Vehicle.id).all():
        vehicles_data.append({
            "id": str(vehicle.id),
            "name": vehicle.name,
            "marke": vehicle.brand,
            "modell": vehicle.model,
            "kmStand": vehicle.mileage,
            "baujahr": vehicle.year,
            "farbe": vehicle.color,
            "motor": vehicle.engine,
            "kennzeichen": vehicle.license_plate,
            "fin": vehicle.fin,
            "photoAttachmentId": str(vehicle.photo_attachment_id) if vehicle.photo_attachment_id is not None else None,
            "purchasePrice": float(vehicle.purchase_price) if vehicle.purchase_price is not None else None,
            "purchaseDate": vehicle.purchase_date.isoformat() if vehicle.purchase_date else None,
            "insuranceAmount": float(vehicle.insurance_amount) if vehicle.insurance_amount is not None else None,
            "insuranceFrequency": vehicle.insurance_frequency,
            "insuranceDueMonth": vehicle.insurance_due_month,
            "taxAmount": float(vehicle.tax_amount) if vehicle.tax_amount is not None else None,
            "taxDueMonth": vehicle.tax_due_month,
            "huDueDate": vehicle.hu_due_date.isoformat() if vehicle.hu_due_date else None,
        })

    maintenances_data = []
    for service in Service.query.order_by(Service.id).all():
        maintenances_data.append({
            "id": str(service.id),
            "vehicleId": str(service.vehicle_id),
            "datum": date_to_timestamp(service.date),
            "kmStand": service.mileage,
            "serviceType": service.service_type,
            "workshop": service.workshop,
            "cost": float(service.cost) if service.cost is not None else None,
            "notes": service.notes,
            "nextServiceMileage": service.next_service_mileage,
            "nextServiceDate": service.next_service_date.isoformat() if service.next_service_date else None,
            "arbeiten": {
                "inspektion12Monate": service.service_type == "Inspektion",
                "inspektionMitZusatz": False,
                "oelwechsel": bool(service.engine_oil),
                "oelfilter": bool(service.oil_filter),
                "zuendkerzen": bool(service.spark_plugs),
                "luftfiltereinsatz": bool(service.air_filter),
                "innenraumfilter": bool(service.cabin_filter),
                "zahnriemenWechsel": bool(service.timing_belt),
                "bremsfluessigkeitWechsel": bool(service.brake_fluid),
                "kuehlmittel": bool(service.coolant),
                "getriebeoel": bool(service.transmission_oil)
            }
        })

    notes_data = []
    for note in Note.query.order_by(Note.id).all():
        notes_data.append({
            "id": str(note.id),
            "vehicleId": str(note.vehicle_id),
            "titel": note.title,
            "inhalt": note.content
        })

    attachments_data = []
    attachment_files = []
    for attachment in Attachment.query.order_by(Attachment.id).all():
        relative_path = f"attachments/{attachment.id}_{_safe_backup_filename(attachment.filename)}"
        attachments_data.append({
            "id": str(attachment.id),
            "vehicleId": str(attachment.vehicle_id),
            "serviceId": str(attachment.service_id) if attachment.service_id is not None else None,
            "noteId": str(attachment.note_id) if attachment.note_id is not None else None,
            "filename": attachment.filename,
            "title": attachment.title or attachment.filename,
            "mimeType": attachment.mime_type,
            "fileSize": attachment.file_size,
            "isVehicleImage": bool(attachment.is_vehicle_image),
            "createdAt": attachment.created_at.isoformat() if attachment.created_at else None,
            "path": relative_path,
        })
        path = _attachment_path(attachment)
        if os.path.isfile(path):
            attachment_files.append((relative_path, path))

    export_data = {
        "format": "serviceplan-backup",
        "version": "5.0",
        "exportedAt": datetime.now(timezone.utc).isoformat(),
        "vehicles": vehicles_data,
        "maintenances": maintenances_data,
        "notes": notes_data,
        "attachments": attachments_data,
        "settings": get_app_settings(),
    }

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("backup.json", json.dumps(export_data, ensure_ascii=False, indent=2).encode("utf-8"))
        for relative_path, source_path in attachment_files:
            zf.write(source_path, relative_path)

    buffer.seek(0)
    filename = f"ServicePlan_Backup_{date.today().isoformat()}.zip"
    return Response(
        buffer.getvalue(),
        mimetype="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'}
    )


def _safe_backup_filename(filename):
    """Erzeugt einen sicheren Dateinamen für das ZIP-Innere."""
    name = os.path.basename(filename or "Datei")
    name = re.sub(r"[^A-Za-z0-9._ -]", "_", name).strip(" .")
    return name or "Datei"


MAX_IMPORT_UNPACKED_BYTES = 2 * 1024 * 1024 * 1024   # 2 GB
MAX_IMPORT_JSON_BYTES = 100 * 1024 * 1024             # 100 MB


@app.route("/api/backup/import", methods=["POST"])
@require_token
@require_admin
def api_import():
    """Importiert das von /api/backup/export erzeugte ZIP.

    JSON-Backups aus älteren Versionen werden weiterhin akzeptiert.
    """
    clear_existing_raw = request.form.get("clear_existing", "false").lower()
    clear_existing = clear_existing_raw in ("1", "true", "yes", "on")

    uploaded = request.files.get("file")
    data = None
    zip_file = None

    if uploaded:
        if not uploaded.filename.lower().endswith(".zip"):
            return jsonify({"error": "Bitte eine ServicePlan-ZIP-Datei auswählen."}), 400
        try:
            zip_file = zipfile.ZipFile(uploaded.stream)
            if "backup.json" not in zip_file.namelist():
                return jsonify({"error": "Ungültiges ServicePlan-ZIP: backup.json fehlt."}), 400
            # Schutz vor „ZIP-Bomben“: entpackte Größe begrenzen.
            total_size = sum(info.file_size for info in zip_file.infolist())
            if total_size > MAX_IMPORT_UNPACKED_BYTES or zip_file.getinfo("backup.json").file_size > MAX_IMPORT_JSON_BYTES:
                return jsonify({"error": "Das Backup ist entpackt zu groß."}), 400
            data = json.loads(zip_file.read("backup.json").decode("utf-8"))
        except (zipfile.BadZipFile, json.JSONDecodeError, UnicodeDecodeError) as exc:
            return jsonify({"error": f"Ungültiges ServicePlan-ZIP: {exc}"}), 400
    else:
        data = request.get_json(force=True, silent=True)
        clear_existing = bool(data.get("clear_existing")) if isinstance(data, dict) else clear_existing

    if not isinstance(data, dict) or "vehicles" not in data:
        return jsonify({"error": "Ungültiges Backup-Format."}), 400

    if clear_existing:
        for attachment in Attachment.query.all():
            path = _attachment_path(attachment)
            db.session.delete(attachment)
            try:
                if os.path.isfile(path):
                    os.remove(path)
            except OSError:
                pass
        for vehicle in Vehicle.query.all():
            db.session.delete(vehicle)
        db.session.flush()

    vehicle_map = {}
    service_map = {}
    note_map = {}
    attachment_map = {}

    for old_vehicle in data.get("vehicles", []):
        old_id = str(old_vehicle.get("id"))
        vehicle = Vehicle(
            name=old_vehicle.get("name") or "Unbenannt",
            brand=old_vehicle.get("marke"),
            model=old_vehicle.get("modell"),
            engine=old_vehicle.get("motor"),
            year=old_vehicle.get("baujahr"),
            color=old_vehicle.get("farbe"),
            license_plate=old_vehicle.get("kennzeichen"),
            mileage=old_vehicle.get("kmStand"),
            fin=old_vehicle.get("fin"),
            purchase_price=old_vehicle.get("purchasePrice"),
            purchase_date=date.fromisoformat(old_vehicle["purchaseDate"]) if old_vehicle.get("purchaseDate") else None,
            insurance_amount=old_vehicle.get("insuranceAmount"),
            insurance_frequency=old_vehicle.get("insuranceFrequency") or "yearly",
            insurance_due_month=old_vehicle.get("insuranceDueMonth"),
            tax_amount=old_vehicle.get("taxAmount"),
            tax_due_month=old_vehicle.get("taxDueMonth"),
            hu_due_date=parse_vehicle_date("hu_due_date", old_vehicle.get("huDueDate"))
        )
        db.session.add(vehicle)
        db.session.flush()
        vehicle_map[old_id] = vehicle.id

    for old_service in data.get("maintenances", []):
        new_vehicle_id = vehicle_map.get(str(old_service.get("vehicleId")))
        if not new_vehicle_id:
            continue
        works = old_service.get("arbeiten", {})
        service_type = "Inspektion" if (works.get("inspektion12Monate") or works.get("inspektionMitZusatz")) else None
        extra_work = old_service.get("weitereArbeiten") or ""
        if works.get("inspektionMitZusatz"):
            extra_text = "Inspektion mit Zusatzarbeiten"
            extra_work = extra_text + "\n" + extra_work if extra_work else extra_text
        if old_service.get("serviceType"):
            service_type = old_service.get("serviceType")
        service = Service(
            vehicle_id=new_vehicle_id,
            date=timestamp_to_date(old_service.get("datum")) or date.today(),
            mileage=old_service.get("kmStand"),
            service_type=service_type,
            engine_oil=works.get("oelwechsel", False),
            oil_filter=works.get("oelfilter", False),
            spark_plugs=works.get("zuendkerzen", False),
            air_filter=works.get("luftfiltereinsatz", False),
            cabin_filter=works.get("innenraumfilter", False),
            timing_belt=works.get("zahnriemenWechsel", False),
            brake_fluid=works.get("bremsfluessigkeitWechsel", False),
            coolant=works.get("kuehlmittel", False),
            transmission_oil=works.get("getriebeoel", False),
            workshop=old_service.get("workshop"),
            cost=old_service.get("cost"),
            notes=(old_service.get("notes") or extra_work or None),
            next_service_mileage=old_service.get("nextServiceMileage"),
            next_service_date=date.fromisoformat(old_service["nextServiceDate"]) if old_service.get("nextServiceDate") else None
        )
        db.session.add(service)
        db.session.flush()
        service_map[str(old_service.get("id"))] = service.id

    for old_note in data.get("notes", []):
        new_vehicle_id = vehicle_map.get(str(old_note.get("vehicleId")))
        if not new_vehicle_id:
            continue
        note = Note(vehicle_id=new_vehicle_id, title=old_note.get("titel"), content=old_note.get("inhalt"))
        db.session.add(note)
        db.session.flush()
        note_map[str(old_note.get("id"))] = note.id

    imported_attachments = 0
    for old_attachment in data.get("attachments", []):
        new_vehicle_id = vehicle_map.get(str(old_attachment.get("vehicleId")))
        if not new_vehicle_id:
            continue
        new_service_id = service_map.get(str(old_attachment.get("serviceId"))) if old_attachment.get("serviceId") is not None else None
        new_note_id = note_map.get(str(old_attachment.get("noteId"))) if old_attachment.get("noteId") is not None else None
        if old_attachment.get("serviceId") is not None and new_service_id is None:
            continue
        if old_attachment.get("noteId") is not None and new_note_id is None:
            continue

        stored_filename = f"{__import__('uuid').uuid4().hex}_{_safe_backup_filename(old_attachment.get('filename'))}"
        destination = os.path.join(UPLOAD_DIR, stored_filename)
        os.makedirs(UPLOAD_DIR, exist_ok=True)

        if zip_file:
            member = old_attachment.get("path")
            if not member or member not in zip_file.namelist():
                continue
            with zip_file.open(member) as src, open(destination, "wb") as dst:
                while True:
                    chunk = src.read(1024 * 1024)
                    if not chunk:
                        break
                    dst.write(chunk)
        else:
            # Alte JSON-Backups enthalten keine Binärdateien.
            continue

        attachment = Attachment(
            vehicle_id=new_vehicle_id,
            service_id=new_service_id,
            note_id=new_note_id,
            filename=old_attachment.get("filename") or "Datei",
            title=old_attachment.get("title") or old_attachment.get("filename") or "Datei",
            stored_filename=stored_filename,
            mime_type=_sanitize_mime_type(old_attachment.get("mimeType")),
            file_size=os.path.getsize(destination),
            is_vehicle_image=bool(old_attachment.get("isVehicleImage")),
            created_at=(datetime.fromisoformat(old_attachment["createdAt"]) if old_attachment.get("createdAt") else datetime.now(timezone.utc))
        )
        db.session.add(attachment)
        db.session.flush()
        imported_attachments += 1

        # Merke die Zuordnung der alten Attachment-ID zur neuen DB-ID.
        # Die Fahrzeug-Titelbilder werden weiter unten anhand von
        # vehicle.photoAttachmentId gesetzt. Dadurch bleibt beim Import
        # exakt das gleiche Titelbild erhalten, auch wenn ein Fahrzeug
        # mehrere Bilder besitzt.
        attachment_map[str(old_attachment.get("id"))] = attachment.id

    # Fahrzeug-Titelbilder über den expliziten Pointer wiederherstellen.
    # Nicht nur über isVehicleImage gehen: diese Markierung beschreibt zwar
    # das Bild, aber photoAttachmentId ist die tatsächliche Auswahl des
    # Titelbildes.
    for old_vehicle in data.get("vehicles", []):
        new_vehicle_id = vehicle_map.get(str(old_vehicle.get("id")))
        old_photo_id = old_vehicle.get("photoAttachmentId")
        if not new_vehicle_id or old_photo_id is None:
            continue
        new_photo_id = attachment_map.get(str(old_photo_id))
        if new_photo_id is not None:
            vehicle = db.session.get(Vehicle, new_vehicle_id)
            if vehicle:
                vehicle.photo_attachment_id = new_photo_id

    if isinstance(data.get("settings"), dict):
        apply_app_settings(data["settings"])

    db.session.commit()

    if zip_file:
        zip_file.close()

    return jsonify({
        "vehicle_count": len(data.get("vehicles", [])),
        "service_count": len(data.get("maintenances", [])),
        "note_count": len(data.get("notes", [])),
        "attachment_count": imported_attachments
    })


# ============================================================
# Kommandozeile: Benutzer verwalten (scripts/benutzer.sh)
# ============================================================

import click


@app.cli.command("user-add")
@click.argument("username")
@click.option("--admin", is_flag=True, help="Benutzer wird Administrator.")
@click.password_option("--password", prompt="Passwort", confirmation_prompt="Passwort wiederholen")
def cli_user_add(username, admin, password):
    """Legt einen Benutzer an."""
    username = _normalize_username(username)
    error = _validate_username(username) or _validate_password(password)
    if error:
        raise click.ClickException(error)
    if User.query.filter_by(username=username).first():
        raise click.ClickException("Diesen Benutzernamen gibt es bereits.")
    db.session.add(User(username=username, password_hash=generate_password_hash(password), is_admin=admin, active=True))
    db.session.commit()
    click.echo(f"Benutzer „{username}“ angelegt{' (Administrator)' if admin else ''}.")


@app.cli.command("user-password")
@click.argument("username")
@click.password_option("--password", prompt="Neues Passwort", confirmation_prompt="Passwort wiederholen")
def cli_user_password(username, password):
    """Setzt das Passwort eines Benutzers neu und meldet alle seine Geräte ab."""
    user = User.query.filter_by(username=_normalize_username(username)).first()
    if not user:
        raise click.ClickException("Benutzer nicht gefunden.")
    error = _validate_password(password)
    if error:
        raise click.ClickException(error)
    user.password_hash = generate_password_hash(password)
    user.active = True
    for device in list(user.sessions):
        db.session.delete(device)
    db.session.commit()
    click.echo(f"Passwort für „{user.username}“ geändert, alle Geräte abgemeldet.")


@app.cli.command("user-list")
def cli_user_list():
    """Zeigt alle Benutzer."""
    users = User.query.order_by(User.username).all()
    if not users:
        click.echo("Noch keine Benutzer angelegt.")
    for user in users:
        flags = [f for f, on in (("Admin", user.is_admin), ("deaktiviert", not user.active)) if on]
        click.echo(f"{user.username:<30} {len(user.sessions)} Gerät(e) {' '.join(flags)}")


# ============================================================
# Datenbank erstellen
# ============================================================

with app.app_context():
    db.create_all()

    # Kleine, rückwärtskompatible Migration für bestehende Installationen.
    from sqlalchemy import inspect, text
    attachment_columns = {c["name"] for c in inspect(db.engine).get_columns("attachment")}
    if "title" not in attachment_columns:
        db.session.execute(text("ALTER TABLE attachment ADD COLUMN title VARCHAR(255)"))
        db.session.commit()
    inspector = inspect(db.engine)
    vehicle_columns = {c["name"] for c in inspector.get_columns("vehicle")}
    migrations = {
        "photo_attachment_id": "INTEGER",
        "purchase_price": "NUMERIC(10, 2)", "purchase_date": "DATE",
        "insurance_amount": "NUMERIC(10, 2)", "insurance_frequency": "VARCHAR(10) NOT NULL DEFAULT 'yearly'",
        "insurance_due_month": "INTEGER", "tax_amount": "NUMERIC(10, 2)", "tax_due_month": "INTEGER",
        "hu_due_date": "DATE"
    }
    for column, sql_type in migrations.items():
        if column not in vehicle_columns:
            db.session.execute(text(f"ALTER TABLE vehicle ADD COLUMN {column} {sql_type}"))
        db.session.commit()
    db.create_all()


# ============================================================
# App starten
# ============================================================
#
# Nur für lokale Entwicklung. Für den Betrieb bitte gunicorn
# verwenden, z.B.:
#   gunicorn -w 2 -b 127.0.0.1:5000 app:app
# und die App per Cloudflare Tunnel / Reverse Proxy mit TLS
# nach außen bringen.

if __name__ == "__main__":

    app.run(
        host="127.0.0.1",
        port=5000,
        debug=False
    )
