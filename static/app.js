/* ============================================================
   ServicePlan – PWA-Client
   Alle Daten liegen lokal in IndexedDB. Änderungen werden
   sofort lokal übernommen und in eine Warteschlange gelegt,
   die synchronisiert wird, sobald eine Verbindung besteht.
   ============================================================ */

// ---------- IndexedDB ----------f

const DB_NAME = "serviceplan";
const DB_VERSION = 4;
let dbPromise = null;

function openDatabase() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains("vehicles")) db.createObjectStore("vehicles", { keyPath: "id" });
      if (!db.objectStoreNames.contains("services")) db.createObjectStore("services", { keyPath: "id" });
      if (!db.objectStoreNames.contains("notes")) db.createObjectStore("notes", { keyPath: "id" });
      if (!db.objectStoreNames.contains("attachments")) db.createObjectStore("attachments", { keyPath: "id" });
      if (!db.objectStoreNames.contains("attachmentBlobs")) db.createObjectStore("attachmentBlobs", { keyPath: "id" });
      if (!db.objectStoreNames.contains("queue")) db.createObjectStore("queue", { keyPath: "localId", autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function idbGetAll(store) {
  return openDatabase().then(db => new Promise((resolve, reject) => {
    const req = db.transaction(store, "readonly").objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

function idbGet(store, key) {
  return openDatabase().then(db => new Promise((resolve, reject) => {
    const req = db.transaction(store, "readonly").objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

function idbPut(store, value) {
  return openDatabase().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  }));
}

function idbDelete(store, key) {
  // Server-IDs liegen als Zahl im Speicher, aus HTML-Attributen kommen sie als
  // Text („3“). Deshalb immer beide Varianten löschen.
  const keys = [key];
  if (typeof key === "string" && /^\d+$/.test(key)) keys.push(Number(key));
  else if (typeof key === "number") keys.push(String(key));
  return openDatabase().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    const os = tx.objectStore(store);
    for (const k of keys) os.delete(k);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  }));
}

function idbClear(store) {
  return openDatabase().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  }));
}

function idbAdd(store, value) {
  return openDatabase().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    const req = tx.objectStore(store).add(value);
    req.onsuccess = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
  }));
}

// ---------- Hilfsfunktionen ----------

function idEq(a, b) {
  return String(a) === String(b);
}

async function idbGetById(store, id) {
  const all = await idbGetAll(store);
  return all.find(item => idEq(item.id, id)) || null;
}

function escapeHtml(value) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function formatDateDisplay(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

function makeTempId(kind) {
  const rand = (crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random());
  return `tmp-${kind}-${rand}`;
}

function numOrNull(value) {
  if (value === "" || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isNaN(n) ? null : n;
}

// ---------- API-Client ----------

function getToken() {
  return localStorage.getItem("apiToken") || "";
}

function isProxyLoginResponse(res) {
  // 204 = erfolgreiche Antwort ohne Inhalt (z.B. nach dem Löschen) – nie eine Login-Seite.
  if (res.status === 204) return false;
  if (res.status === 401 || res.status === 403) {
    return !res.headers.get("X-ServicePlan-Auth") && !(res.headers.get("Content-Type") || "").includes("application/json");
  }
  // fetch folgt Weiterleitungen: landet die Anfrage auf einer Login-Seite,
  // kommt statt JSON eine HTML-Seite zurück.
  if (res.redirected) return true;
  return res.ok && (res.headers.get("Content-Type") || "").includes("text/html");
}

// Unterscheidet „Geräte-Token ungültig“ (ServicePlan selbst) von „Anmeldung
// am vorgeschalteten Login abgelaufen“ (z.B. Authelia über nginx).
function checkAuthResponse(res) {
  if (res.status === 401 && res.headers.get("X-ServicePlan-Auth") === "invalid-token") {
    localStorage.removeItem("apiToken");
    localStorage.removeItem("account");
    const err = new Error("Nicht autorisiert");
    err.code = 401;
    throw err;
  }
  if (isProxyLoginResponse(res)) {
    // Token NICHT löschen – nur die Proxy-Anmeldung ist abgelaufen.
    const err = new Error("Deine Anmeldung ist abgelaufen. Lade die Seite neu und melde dich erneut an.");
    err.code = "reauth";
    throw err;
  }
}

async function apiFetch(path, { method = "GET", body } = {}) {
  const token = getToken();

  const res = await fetch(path, {
    method,
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  checkAuthResponse(res);

  if (!res.ok) {
    let message = `Fehler ${res.status}`;
    try {
      const data = await res.json();
      if (data && data.error) message = data.error;
    } catch (e) { /* ignore */ }
    const err = new Error(message);
    err.code = res.status;
    throw err;
  }

  if (res.status === 204) return null;

  const text = await res.text();
  return text ? JSON.parse(text) : null;
}



async function checkServerConnection() {
  try {
    const token = getToken();

    if (!token) {
      return false;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    const res = await fetch("/api/sync", {
      method: "GET",
      headers: {
        "Authorization": `Bearer ${token}`
      },
      cache: "no-store",
      signal: controller.signal
    });

    clearTimeout(timeout);

    return res.ok && !isProxyLoginResponse(res);
  } catch (err) {
    return false;
  }
}

function kindEndpoint(kind) {
  return { vehicle: "/api/vehicles", service: "/api/services", note: "/api/notes", attachment: "/api/attachments" }[kind];
}

function storeFor(kind) {
  return { vehicle: "vehicles", service: "services", note: "notes", attachment: "attachments" }[kind];
}

// ---------- Warteschlange & Mutationen ----------

async function enqueue(kind, op, entityId, payload) {
  await idbAdd("queue", { kind, op, entityId, payload: payload || null, createdAt: Date.now() });
  await refreshPendingBadge();
}

async function refreshPendingBadge() {
  const items = await idbGetAll("queue");
  const badge = document.getElementById("pending-badge");
  if (badge) {
    if (items.length > 0) {
      badge.textContent = items.length;
      badge.style.display = "flex";
    } else {
      badge.style.display = "none";
    }
  }
  return items.length;
}

async function createVehicle(fields) {
  const tempId = makeTempId("vehicle");
  await idbPut("vehicles", { id: tempId, ...fields });
  await enqueue("vehicle", "create", tempId, fields);
  triggerSync();
  return tempId;
}

async function updateVehicle(id, fields) {
  const existing = await idbGetById("vehicles", id);
  await idbPut("vehicles", { ...existing, ...fields });
  await enqueue("vehicle", "update", id, fields);
  triggerSync();
}

async function deleteVehicle(id) {
  await idbDelete("vehicles", id);
  const services = (await idbGetAll("services")).filter(s => idEq(s.vehicle_id, id));
  for (const s of services) await idbDelete("services", s.id);
  const notes = (await idbGetAll("notes")).filter(n => idEq(n.vehicle_id, id));
  for (const n of notes) await idbDelete("notes", n.id);
  const attachments = (await idbGetAll("attachments")).filter(a => idEq(a.vehicle_id, id));
  for (const a of attachments) await idbDelete("attachments", a.id);
  const alreadyQueued = (await idbGetAll("queue"))
    .some(q => q.kind === "vehicle" && q.op === "delete" && idEq(q.entityId, id));
  if (!alreadyQueued) await enqueue("vehicle", "delete", id, null);
  triggerSync();
}

async function createService(vehicleId, fields) {
  const tempId = makeTempId("service");
  const record = { id: tempId, vehicle_id: vehicleId, ...fields };
  await idbPut("services", record);

  const vehicle = await idbGet("vehicles", vehicleId);
  if (vehicle && fields.mileage != null && (vehicle.mileage == null || fields.mileage > vehicle.mileage)) {
    vehicle.mileage = fields.mileage;
    await idbPut("vehicles", vehicle);
  }

  await enqueue("service", "create", tempId, { vehicle_id: vehicleId, ...fields });
  return tempId;
}

async function updateService(id, fields) {
  const existing = await idbGetById("services", id);
  if (!existing) throw new Error("Wartung konnte lokal nicht gefunden werden.");
  const updated = { ...existing, ...fields, id: existing.id, vehicle_id: existing.vehicle_id };
  await idbPut("services", updated);

  const vehicle = await idbGet("vehicles", updated.vehicle_id);
  if (vehicle && updated.mileage != null && (vehicle.mileage == null || updated.mileage > vehicle.mileage)) {
    vehicle.mileage = updated.mileage;
    await idbPut("vehicles", vehicle);
  }

  await enqueue("service", "update", id, fields);
}

async function deleteService(id) {
  await idbDelete("services", id);
  await enqueue("service", "delete", id, null);
  triggerSync();
}

async function createNote(vehicleId, fields) {
  const tempId = makeTempId("note");
  await idbPut("notes", { id: tempId, vehicle_id: vehicleId, ...fields });
  await enqueue("note", "create", tempId, { vehicle_id: vehicleId, ...fields });
  return tempId;
}

async function updateNote(id, fields) {
  const existing = await idbGetById("notes", id);
  if (!existing) throw new Error("Notiz konnte lokal nicht gefunden werden.");
  await idbPut("notes", { ...existing, ...fields, id: existing.id, vehicle_id: existing.vehicle_id });
  await enqueue("note", "update", id, fields);
}

async function deleteNote(id) {
  await idbDelete("notes", id);
  await enqueue("note", "delete", id, null);
  triggerSync();
}


async function createAttachment(vehicleId, file, { serviceId = null, noteId = null, isVehicleImage = false, title: providedTitle = null } = {}) {
  if (!file) return null;

  const title = String(providedTitle ?? defaultFileTitle(file)).trim() || defaultFileTitle(file);

  const tempId = makeTempId("attachment");
  const record = {
    id: tempId,
    vehicle_id: vehicleId,
    service_id: serviceId,
    note_id: noteId,
    filename: file.name || "Datei",
    title,
    mime_type: file.type || "application/octet-stream",
    file_size: file.size || 0,
    is_vehicle_image: !!isVehicleImage,
    created_at: new Date().toISOString(),
    blob: file
  };

  await idbPut("attachments", record);

  if (isVehicleImage) {
    const vehicle = await idbGetById("vehicles", vehicleId);
    if (vehicle) {
      for (const a of await idbGetAll("attachments")) {
        if (idEq(a.vehicle_id, vehicleId)) {
          a.is_vehicle_image = idEq(a.id, tempId);
          await idbPut("attachments", a);
        }
      }
      vehicle.photo_attachment_id = tempId;
      await idbPut("vehicles", vehicle);
    }
  }

  await enqueue("attachment", "create", tempId, {
    vehicle_id: vehicleId,
    service_id: serviceId,
    note_id: noteId,
    title,
    is_vehicle_image: !!isVehicleImage
  });
  triggerSync();
  return tempId;
}

async function deleteAttachment(id) {
  const attachment = await idbGetById("attachments", id);
  if (!attachment) return;

  const vehicle = await idbGetById("vehicles", attachment.vehicle_id);
  if (vehicle && idEq(vehicle.photo_attachment_id, id)) {
    vehicle.photo_attachment_id = null;
    await idbPut("vehicles", vehicle);
  }

  await idbDelete("attachments", id);
  await idbDelete("attachmentBlobs", id);
  await enqueue("attachment", "delete", id, null);
  triggerSync();
}

async function apiUploadAttachment(localAttachment, refs = {}) {
  const form = new FormData();
  form.append("file", localAttachment.blob, localAttachment.filename);
  form.append("title", localAttachment.title || localAttachment.filename);
  form.append("vehicle_id", String(refs.vehicle_id ?? localAttachment.vehicle_id));
  if (refs.service_id != null) form.append("service_id", String(refs.service_id));
  if (refs.note_id != null) form.append("note_id", String(refs.note_id));
  form.append("is_vehicle_image", localAttachment.is_vehicle_image ? "1" : "0");

  const res = await fetch("/api/attachments", {
    method: "POST",
    headers: { "Authorization": `Bearer ${getToken()}` },
    body: form
  });

  checkAuthResponse(res);
  if (!res.ok) {
    let message = `Fehler ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
    } catch (e) { /* ignore */ }
    throw new Error(message);
  }
  return res.json();
}

async function loadAttachmentBlob(attachment) {
  if (!attachment?.id) return null;
  if (attachment.blob instanceof Blob) return attachment.blob;

  // Bereits geladene Bilder/Dokumente dauerhaft lokal zwischenspeichern.
  const cached = await idbGet("attachmentBlobs", attachment.id);
  if (cached?.blob instanceof Blob) return cached.blob;

  if (String(attachment.id).startsWith("tmp-")) return null;

  const res = await fetch(`/api/attachments/${encodeURIComponent(attachment.id)}/content`, {
    headers: { "Authorization": `Bearer ${getToken()}` },
    cache: "force-cache"
  });
  if (!res.ok || isProxyLoginResponse(res)) return null;
  const blob = await res.blob();
  try { await idbPut("attachmentBlobs", { id: attachment.id, blob }); } catch (e) {
    console.warn("Lokaler Bild-Cache konnte nicht gespeichert werden", e);
  }
  return blob;
}

// Nur diese Typen werden in der App/im Browser angezeigt. Alles andere wird
// heruntergeladen, damit z.B. eine HTML- oder SVG-Datei keinen Code im
// Kontext der App ausführen kann.
const INLINE_SAFE_TYPES = new Set([
  "image/jpeg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif", "image/bmp", "image/avif",
  "application/pdf", "text/plain"
]);

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(new Blob([blob], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename || "Datei";
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function openAttachment(id) {
  const attachment = await idbGetById("attachments", id);
  if (!attachment) return;
  const blob = await loadAttachmentBlob(attachment);
  if (!blob) return;
  const type = (blob.type || attachment.mime_type || "").split(";")[0].trim().toLowerCase();
  if (!INLINE_SAFE_TYPES.has(type)) {
    downloadBlob(blob, attachment.filename || attachment.title);
    return;
  }
  const url = URL.createObjectURL(blob.type === type ? blob : new Blob([blob], { type }));
  const win = window.open(url, "_blank");
  if (!win) window.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function openImageViewer(id) {
  const attachment = await idbGetById("attachments", id);
  if (!attachment) return;
  const blob = await loadAttachmentBlob(attachment);
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  let modal = document.getElementById("image-viewer-modal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "image-viewer-modal";
    modal.className = "image-viewer-modal";
    modal.innerHTML = `
      <div class="image-viewer-backdrop" data-action="close-image-viewer"></div>
      <div class="image-viewer-panel" role="dialog" aria-modal="true">
        <button type="button" class="image-viewer-close" data-action="close-image-viewer" aria-label="Schließen">${icon("x", 22, 2)}</button>
        <img id="image-viewer-img" alt="">
        <div class="image-viewer-footer">
          <span id="image-viewer-name"></span>
          <button type="button" class="btn btn-sm" id="image-viewer-delete">Löschen</button>
        </div>
      </div>`;
    document.body.appendChild(modal);
    modal.addEventListener("click", async (e) => {
      if (e.target.closest('[data-action="close-image-viewer"]')) closeImageViewer();
      if (e.target.id === "image-viewer-delete") {
        const current = modal.dataset.attachmentId;
        if (current && confirm("Bild wirklich löschen?")) {
          closeImageViewer();
          await deleteAttachment(current);
        }
      }
    });
  }
  modal.dataset.attachmentId = String(id);
  modal.querySelector("#image-viewer-img").src = url;
  modal.querySelector("#image-viewer-img").alt = attachment.title || attachment.filename || "Bild";
  modal.querySelector("#image-viewer-name").textContent = attachment.title || attachment.filename || "Bild";
  modal.classList.add("open");
  document.body.classList.add("image-viewer-open");
}

function closeImageViewer() {
  const modal = document.getElementById("image-viewer-modal");
  if (!modal) return;
  const img = modal.querySelector("#image-viewer-img");
  const old = img?.src;
  modal.classList.remove("open");
  document.body.classList.remove("image-viewer-open");
  if (old && old.startsWith("blob:")) setTimeout(() => URL.revokeObjectURL(old), 1000);
  if (img) img.removeAttribute("src");
}

async function hydrateAttachmentImages() {
  const images = Array.from(document.querySelectorAll("img[data-attachment-id]"));
  await Promise.all(images.map(async (img) => {
    const attachment = await idbGetById("attachments", img.dataset.attachmentId);
    if (!attachment) return;
    try {
      const blob = await loadAttachmentBlob(attachment);
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      img.src = url;
      img.onload = () => URL.revokeObjectURL(url);
    } catch (err) {
      console.warn("Bild konnte nicht geladen werden", err);
    }
  }));
}

function attachmentIcon(a, size = 20) {
  return icon((a.mime_type || "").startsWith("image/") ? "image" : "file", size, 1.7);
}

// Dateiname ohne Endung als Titel, z.B. „Rechnung_2026.pdf“ → „Rechnung_2026“.
function defaultFileTitle(file) {
  const name = file?.name || "Datei";
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? name.slice(0, dot) : name) || "Datei";
}

function formatFileSize(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function attachmentPreviewHtml(a) {
  const title = a.title || a.filename;
  return `<button type="button" class="gallery-item" data-action="view-image" data-id="${escapeHtml(a.id)}" aria-label="${escapeHtml(title)} vergrößern"><img data-attachment-id="${escapeHtml(a.id)}" alt="${escapeHtml(title)}" loading="lazy"></button>`;
}

function attachmentsForTarget(attachments, { serviceId = null, noteId = null } = {}) {
  return attachments.filter(a =>
    serviceId != null ? idEq(a.service_id, serviceId) :
    noteId != null ? idEq(a.note_id, noteId) :
    a.service_id == null && a.note_id == null
  );
}

// ---------- Sync ----------

let syncing = false;

async function flushQueue() {
  const items = await idbGetAll("queue");
  items.sort((a, b) => a.localId - b.localId);

  const idMap = {};

  for (const item of items) {
    let entityId = idMap[item.entityId] || item.entityId;
    let payload = item.payload ? { ...item.payload } : undefined;

    if (payload) {
      for (const field of ["vehicle_id", "service_id", "note_id"]) {
        if (payload[field] && idMap[payload[field]]) payload[field] = idMap[payload[field]];
      }
    }

    if (item.op === "delete" && String(entityId).startsWith("tmp-")) {
      await idbDelete("queue", item.localId);
      continue;
    }

    if (item.op === "update" && String(entityId).startsWith("tmp-")) break;

    try {
      if (item.kind === "settings") {
        const saved = await apiFetch("/api/settings", { method: "PUT", body: payload });
        storeDueSettings(saved);
        await idbDelete("queue", item.localId);
        continue;
      }

      if (item.kind === "attachment" && item.op === "create") {
        const localAttachment = await idbGetById("attachments", item.entityId);
        if (!localAttachment?.blob) break;

        // Bei einem offline neu angelegten Fahrzeug/Wartung/Notiz können
        // die IDs noch temporär sein. Immer die tatsächlichen Referenzen
        // aus dem lokalen Attachment verwenden und bereits aufgelöste
        // Server-IDs aus idMap einsetzen.
        payload = { ...(payload || {}) };
        const attachmentVehicleId = payload.vehicle_id ?? localAttachment.vehicle_id;
        const attachmentServiceId = payload.service_id ?? localAttachment.service_id;
        const attachmentNoteId = payload.note_id ?? localAttachment.note_id;
        if (attachmentVehicleId != null) payload.vehicle_id = idMap[attachmentVehicleId] || attachmentVehicleId;
        if (attachmentServiceId != null) payload.service_id = idMap[attachmentServiceId] || attachmentServiceId;
        if (attachmentNoteId != null) payload.note_id = idMap[attachmentNoteId] || attachmentNoteId;

        // Sicherheit: niemals einen Upload ohne Fahrzeug-ID an die API schicken.
        if (payload.vehicle_id == null || String(payload.vehicle_id).startsWith("tmp-")) break;

        const created = await apiUploadAttachment(localAttachment, payload);
        idMap[item.entityId] = created.id;
        await idbDelete("attachments", item.entityId);

        const localVehicle = await idbGetById("vehicles", payload.vehicle_id);
        if (localVehicle && idEq(localVehicle.photo_attachment_id, item.entityId)) {
          localVehicle.photo_attachment_id = created.id;
          await idbPut("vehicles", localVehicle);
        }

        await idbPut("attachments", created);
      } else if (item.op === "create") {
        const created = await apiFetch(kindEndpoint(item.kind), { method: "POST", body: payload });

        if (!idEq(entityId, created.id)) {
          idMap[entityId] = created.id;
          await idbDelete(storeFor(item.kind), entityId);

          if (item.kind === "vehicle") {
            // Nach dem ersten Server-Sync bekommt ein neues Fahrzeug eine
            // numerische ID. Die Detailseite muss auf diese ID umgestellt werden.
            const route = parseRoute();
            if (route.name === "vehicle" && idEq(route.vehicleId, entityId)) {
              location.hash = `#/vehicle/${created.id}`;
            }
            for (const s of await idbGetAll("services")) {
              if (idEq(s.vehicle_id, entityId)) { s.vehicle_id = created.id; await idbPut("services", s); }
            }
            for (const n of await idbGetAll("notes")) {
              if (idEq(n.vehicle_id, entityId)) { n.vehicle_id = created.id; await idbPut("notes", n); }
            }
            for (const a of await idbGetAll("attachments")) {
              if (idEq(a.vehicle_id, entityId)) { a.vehicle_id = created.id; await idbPut("attachments", a); }
            }
          }
        }

        await idbPut(storeFor(item.kind), created);
      } else if (item.op === "update") {
        const updated = await apiFetch(`${kindEndpoint(item.kind)}/${entityId}`, { method: "PUT", body: payload });
        await idbPut(storeFor(item.kind), updated);
      } else if (item.op === "delete") {
        await apiFetch(`${kindEndpoint(item.kind)}/${entityId}`, { method: "DELETE" });
        await idbDelete(storeFor(item.kind), entityId);
      }
    } catch (err) {
      // 404: Der Datensatz existiert auf dem Server nicht (mehr), z.B. weil er
      // schon gelöscht wurde. Den Eintrag verwerfen, sonst blockiert er jeden
      // weiteren Sync mit „Nicht gefunden“.
      if (err.code !== 404) throw err;
      console.warn("Veralteter Eintrag in der Warteschlange verworfen:", item, err.message);
    }

    await idbDelete("queue", item.localId);
  }
}

async function pullSnapshot() {
  const data = await apiFetch("/api/sync");

  const queue = await idbGetAll("queue");
  // Snapshot ersetzen, aber lokale Datensätze mit offenen Änderungen erhalten.
  // Sonst verschwindet ein gerade offline angelegtes Fahrzeug beim Sync und
  // die Detailansicht zeigt fälschlich „Fahrzeug nicht gefunden“.
  if (data.settings && !queue.some(item => item.kind === "settings")) {
    storeDueSettings(data.settings);
  }

  const pendingRecords = [];
  const pendingDeletes = [];
  for (const item of queue) {
    if (item.kind === "settings") continue;
    if (item.op === "delete") {
      pendingDeletes.push({ store: storeFor(item.kind), id: item.entityId });
    } else {
      const record = await idbGetById(storeFor(item.kind), item.entityId);
      if (record) pendingRecords.push({ store: storeFor(item.kind), record });
    }
  }
  const pendingAttachmentIds = queue
    .filter(q => q.kind === "attachment" && q.op === "create")
    .map(q => q.entityId);
  const pendingAttachments = [];
  for (const id of pendingAttachmentIds) {
    const a = await idbGetById("attachments", id);
    if (a) pendingAttachments.push(a);
  }

  await idbClear("vehicles");
  await idbClear("services");
  await idbClear("notes");
  await idbClear("attachments");

  for (const v of data.vehicles) {
    const { services, notes, attachments, ...vehicleFields } = v;
    await idbPut("vehicles", vehicleFields);
    for (const s of services || []) await idbPut("services", s);
    for (const n of notes || []) await idbPut("notes", n);
    for (const a of attachments || []) await idbPut("attachments", a);
  }

  for (const a of pendingAttachments) {
    await idbPut("attachments", a);
    if (a.is_vehicle_image) {
      const vehicle = await idbGetById("vehicles", a.vehicle_id);
      if (vehicle) {
        vehicle.photo_attachment_id = a.id;
        await idbPut("vehicles", vehicle);
      }
    }
  }

  for (const { store, id } of pendingDeletes) await idbDelete(store, id);
  for (const { store, record } of pendingRecords) await idbPut(store, record);

  localStorage.setItem("lastSync", data.server_time);
  updateLastSyncDisplay(data.server_time);
}

function updateLastSyncDisplay(value = localStorage.getItem("lastSync")) {
  const display = document.getElementById("last-sync-time");
  if (display) display.textContent = value ? new Date(value).toLocaleString("de-DE") : "nie";
}

async function sync({ rerender = true, manual = false } = {}) {
  if (!getToken() || !navigator.onLine || syncing) return "skipped";

  syncing = true;
  setSyncStatus("syncing");

  try {
    await flushQueue();
    await pullSnapshot();
    setSyncStatus("idle");
  } catch (err) {
    console.warn("Sync fehlgeschlagen:", err);
    setSyncStatus(err.code === 401 ? "auth-error" : err.code === "reauth" ? "reauth" : "error");
    if (manual) throw err;
    if (err.code === 401) await renderCurrentRoute();
    syncing = false;
    return "error";
  }

  syncing = false;
  await refreshPendingBadge();
  updateOfflineBanner();
  if (rerender) await renderCurrentRoute();
  return "ok";
}

function triggerSync() {
  renderCurrentRoute();
  refreshPendingBadge();
  updateOfflineBanner();
  sync();
}

function setSyncStatus(status) {
  const dot = document.getElementById("sync-dot");
  if (!dot) return;
  dot.className = "sync-dot sync-dot-" + status;
  const labels = {
    idle: "Synchronisiert",
    syncing: "Synchronisiere…",
    error: "Sync fehlgeschlagen",
    "auth-error": "Token ungültig",
    "reauth": "Neu anmelden"
  };
  dot.title = labels[status] || "";
}

function updateOfflineBanner() {
  const banner = document.getElementById("offline-banner");
  if (!banner) return;
  banner.style.display = navigator.onLine ? "none" : "block";
}

window.addEventListener("online", () => { updateOfflineBanner(); sync(); });
window.addEventListener("offline", updateOfflineBanner);

// ---------- Router ----------

function parseRoute() {
  const hash = location.hash.replace(/^#/, "") || "/";
  const segments = hash.split("/").filter(Boolean);

  if (segments[0] === "vehicle" && segments[1] === "add") return { name: "vehicle-add" };
  if (segments[0] === "vehicle" && segments[2] === "costs") return { name: "vehicle-costs", vehicleId: segments[1] };
  if (segments[0] === "vehicle" && segments[2] === "edit") return { name: "vehicle-edit", vehicleId: segments[1] };
  if (segments[0] === "vehicle" && segments[2] === "service" && segments[3] === "add") return { name: "service-add", vehicleId: segments[1] };
  if (segments[0] === "vehicle" && segments[2] === "note" && segments[3] === "add") return { name: "note-add", vehicleId: segments[1] };
  if (segments[0] === "vehicle" && segments[1]) return { name: "vehicle", vehicleId: segments[1] };
  if (segments[0] === "service" && segments[2] === "edit") return { name: "service-edit", serviceId: segments[1] };
  if (segments[0] === "note" && segments[2] === "edit") return { name: "note-edit", noteId: segments[1] };
  if (segments[0] === "settings") return { name: "settings" };

  return { name: "list" };
}

async function renderCurrentRoute() {
  const root = document.getElementById("app");

  if (!getToken()) {
    if (await needsFirstSetup()) {
      root.innerHTML = renderSetupScreen();
      bindSetupScreen();
      return;
    }
    root.innerHTML = renderTokenScreen();
    bindTokenScreen();
    return;
  }

  // Ein geöffnetes Formular wird nicht neu aufgebaut (z.B. durch den Sync
  // im Hintergrund), sonst wären bereits getippte Eingaben weg.
  if (formGuard && formGuard.route === location.hash && document.body.contains(formGuard.form)) {
    await refreshPendingBadge();
    updateOfflineBanner();
    return;
  }
  formGuard = null;

  const route = parseRoute();
  let html;

  try {
    switch (route.name) {
      case "vehicle": html = await renderVehicleDetailView(route.vehicleId); break;
      case "vehicle-costs": html = await renderVehicleCostsView(route.vehicleId); break;
      case "vehicle-add": html = renderVehicleFormView(null); break;
      case "vehicle-edit": html = await renderVehicleFormViewAsync(route.vehicleId); break;
      case "service-add": html = await renderServiceFormView(route.vehicleId, null); break;
      case "service-edit": html = await renderServiceFormView(null, route.serviceId); break;
      case "note-add": html = await renderNoteFormView(route.vehicleId, null); break;
      case "note-edit": html = await renderNoteFormView(null, route.noteId); break;
      case "settings": html = await renderSettingsView(); break;
      default: html = await renderVehicleListView();
    }
  } catch (err) {
    html = renderErrorView(err);
  }

  root.innerHTML = html;
  bindCurrentView(route);
  placeActionBar();
  hydrateAttachmentImages();
  await refreshPendingBadge();
  updateOfflineBanner();
}

// ---------- Ungesicherte Änderungen ----------
// Formulare merken sich ihren Ausgangszustand. Wer sie mit Änderungen verlässt
// (Zurück, Abbrechen, Link, Zurück-Taste des Handys), wird gefragt.

let formGuard = null;
let restoringHash = false;

function formSnapshot(form) {
  return Array.from(form.elements)
    .filter(el => el.name && el.type !== "file" && el.type !== "submit")
    .map(el => `${el.name}=${el.type === "checkbox" ? el.checked : el.value}`)
    .join("\u0001");
}

function guardForm(form, { label, extraDirty = () => false } = {}) {
  const initial = formSnapshot(form);
  formGuard = {
    form,
    label,
    route: location.hash,
    afterSave: null,
    isDirty() {
      return document.body.contains(form) && form.dataset.saving !== "1" && (formSnapshot(form) !== initial || extraDirty());
    }
  };
}

// Nach dem Sichern dorthin, wohin der Nutzer eigentlich wollte.
function finishFormSave(defaultHash) {
  const target = formGuard?.afterSave || defaultHash;
  formGuard = null;
  if (location.hash === target) renderCurrentRoute();
  else location.hash = target;
}

// Verhindert doppeltes Speichern (Taste oben und unten, doppeltes Tippen).
function beginSave(form) {
  if (form.dataset.saving === "1") return false;
  form.dataset.saving = "1";
  return true;
}

function endSaveWithError(form) {
  delete form.dataset.saving;
}

function closeUnsavedDialog() {
  document.getElementById("unsaved-sheet")?.remove();
  document.body.classList.remove("sheet-open");
}

function showUnsavedDialog(target) {
  closeUnsavedDialog();
  const guard = formGuard;
  if (!guard) return;
  const host = document.createElement("div");
  host.id = "unsaved-sheet";
  host.className = "sheet-host";
  host.innerHTML = `
    <div class="sheet-backdrop" data-sheet="stay"></div>
    <div class="sheet" role="alertdialog" aria-modal="true" aria-labelledby="unsaved-title" aria-describedby="unsaved-text">
      <h2 id="unsaved-title">Änderungen sichern?</h2>
      <p id="unsaved-text">Deine Änderungen an ${escapeHtml(guard.label || "diesem Eintrag")} sind noch nicht gesichert.</p>
      <div class="sheet-actions">
        <button type="button" class="btn btn-primary btn-block" data-sheet="save">Sichern</button>
        <button type="button" class="btn btn-danger btn-block" data-sheet="discard">Verwerfen</button>
        <button type="button" class="btn btn-tinted btn-block" data-sheet="stay">Weiter bearbeiten</button>
      </div>
    </div>`;
  document.body.appendChild(host);
  document.body.classList.add("sheet-open");
  requestAnimationFrame(() => host.classList.add("open"));
  host.querySelector('[data-sheet="save"]').focus();

  const onKey = (e) => { if (e.key === "Escape") { stay(); } };
  const stay = () => { document.removeEventListener("keydown", onKey); closeUnsavedDialog(); };
  document.addEventListener("keydown", onKey);

  host.addEventListener("click", (e) => {
    const action = e.target.closest("[data-sheet]")?.dataset.sheet;
    if (!action) return;
    document.removeEventListener("keydown", onKey);
    closeUnsavedDialog();
    if (action === "save") {
      guard.afterSave = target;
      guard.form.requestSubmit();
    } else if (action === "discard") {
      formGuard = null;
      location.hash = target;
    }
  });
}

// Links innerhalb der App (Zurück, Abbrechen, Kopfzeile)
document.addEventListener("click", (e) => {
  const link = e.target.closest('a[href^="#"]');
  if (!link || !formGuard || !formGuard.isDirty()) return;
  const href = link.getAttribute("href");
  if (href === formGuard.route) return;
  e.preventDefault();
  showUnsavedDialog(href);
}, true);

// Zurück-Taste des Handys bzw. Browsers
window.addEventListener("hashchange", () => {
  if (restoringHash) { restoringHash = false; return; }
  if (formGuard && formGuard.isDirty() && location.hash !== formGuard.route) {
    const target = location.hash || "#/";
    restoringHash = true;
    location.hash = formGuard.route;
    showUnsavedDialog(target);
    return;
  }
  closeUnsavedDialog();
  renderCurrentRoute();
});

// Seite neu laden oder schließen
window.addEventListener("beforeunload", (e) => {
  if (formGuard && formGuard.isDirty()) {
    e.preventDefault();
    e.returnValue = "";
  }
});

// Speichern-Leiste über der Bildschirmtastatur halten (vor allem iPhone).
function placeActionBar() {
  const bar = document.querySelector(".action-bar");
  const vv = window.visualViewport;
  if (!bar || !vv) return;
  const keyboard = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
  bar.style.transform = keyboard > 40 ? `translateY(${-keyboard}px)` : "";
  bar.classList.toggle("keyboard-open", keyboard > 40);
}

if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", placeActionBar);
  window.visualViewport.addEventListener("scroll", placeActionBar);
}

// ---------- Gemeinsame Bausteine ----------

function offlineBannerHtml() {
  return `<div id="offline-banner" class="offline-banner" style="display:${navigator.onLine ? "none" : "flex"}">
    ${icon("offline", 16, 2)}<span>Offline. Änderungen werden übertragen, sobald du wieder verbunden bist.</span>
  </div>`;
}

// Kopfzeile im Stil einer nativen App:
// links „Zurück“ bzw. die Wortmarke, Mitte der Titel, rechts eine Aktion.
// staticTitle: Titel immer zeigen (Formulare); sonst erscheint er beim Scrollen,
// weil die Seite selbst eine große Überschrift hat.
function topbarHtml({ backHref = null, backLabel = "Zurück", title = "", staticTitle = false, right = null, home = false } = {}) {
  const left = home
    ? `<span class="wordmark"><img src="/static/icons/icon-192.png" alt="">ServicePlan</span>`
    : backHref
      ? `<a href="${backHref}" class="nav-btn nav-btn-back" aria-label="${escapeHtml(backLabel)}">${icon("back", 22, 2.2)}<span>${escapeHtml(backLabel)}</span></a>`
      : "";

  const settingsBtn = `<a href="#/settings" class="nav-btn" aria-label="Einstellungen" title="Einstellungen">
      ${icon("gear", 22, 1.7)}
      <span id="pending-badge" class="pending-badge" style="display:none;"></span>
    </a>`;

  return `<header class="topbar">
    <div class="topbar-inner">
      <div class="topbar-left">${left}</div>
      <div class="topbar-title ${staticTitle ? "is-static" : ""}">${escapeHtml(title)}</div>
      <div class="topbar-right">${right === "settings" ? settingsBtn : (right || "")}</div>
    </div>
  </header>`;
}

// ---------- Icons ----------
// Eine einheitliche Strich-Icon-Familie (24er Raster, 1,8 px Linie).

const ICON_PATHS = {
  plus: `<path d="M12 5v14M5 12h14"/>`,
  back: `<path d="m15 5-7 7 7 7"/>`,
  chevron: `<path d="m9 6 6 6-6 6"/>`,
  gear: `<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>`,
  pencil: `<path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>`,
  trash: `<path d="M4 7h16M10 11v6M14 11v6M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7M6 7l1 12.2A2 2 0 0 0 9 21h6a2 2 0 0 0 2-1.8L18 7"/>`,
  camera: `<path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h2.3l1.6-2.4A1.5 1.5 0 0 1 9.6 4h4.8a1.5 1.5 0 0 1 1.2.6L17.2 7h2.3A1.5 1.5 0 0 1 21 8.5v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5Z"/><circle cx="12" cy="13" r="3.5"/>`,
  image: `<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m21 16-5-5-9 9"/>`,
  file: `<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>`,
  shield: `<path d="M12 3 5 6v5.5c0 4.3 2.9 8 7 9.5 4.1-1.5 7-5.2 7-9.5V6Z"/><path d="m9 12 2 2 4-4"/>`,
  wrench: `<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94Z"/>`,
  car: `<path d="M5 11.5 6.6 7a2 2 0 0 1 1.9-1.4h7a2 2 0 0 1 1.9 1.4l1.6 4.5"/><path d="M4 11.5h16a1 1 0 0 1 1 1V16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-3.5a1 1 0 0 1 1-1ZM6 17v2M18 17v2"/><circle cx="7.5" cy="14.2" r=".9"/><circle cx="16.5" cy="14.2" r=".9"/>`,
  check: `<path d="m5 12.5 4.5 4.5L19 7.5"/>`,
  checkCircle: `<circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.8-5"/>`,
  alert: `<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/>`,
  clock: `<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>`,
  offline: `<path d="m3 3 18 18M8.5 16.5a5 5 0 0 1 7 0M5 12.6a10 10 0 0 1 4.2-2.4M19 12.6a10 10 0 0 0-2.1-1.5M2 8.8a15 15 0 0 1 4.3-2.6M22 8.8A15 15 0 0 0 11 5M12 20h.01"/>`,
  x: `<path d="M6 6l12 12M18 6 6 18"/>`,
  note: `<path d="M5 4.5A1.5 1.5 0 0 1 6.5 3h11A1.5 1.5 0 0 1 19 4.5v15a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19.5Z"/><path d="M9 8h6M9 12h6M9 16h3"/>`,
  paperclip: `<path d="m20.5 11.5-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"/>`,
  next: `<path d="M5 12h14M13 6l6 6-6 6"/>`
};

function icon(name, size = 20, stroke = 1.8) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ""}</svg>`;
}

const iconPencil = icon("pencil", 18);
const iconTrash = icon("trash", 18);
const iconPlus = icon("plus", 20, 2.2);

// ---------- Zahlen ----------

const numberFmt = new Intl.NumberFormat("de-DE");
const formatNumber = value => numberFmt.format(Number(value));
const formatKmShort = value => (value === null || value === undefined || value === "") ? "" : `${formatNumber(value)} km`;
const euroRound = value => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(Number(value || 0));

// ---------- Kurze Rückmeldung (Toast) ----------

function toast(text) {
  let host = document.getElementById("toast-host");
  if (!host) {
    host = document.createElement("div");
    host.id = "toast-host";
    host.className = "toast-host";
    host.setAttribute("aria-live", "polite");
    document.body.appendChild(host);
  }
  host.innerHTML = `<div class="toast">${escapeHtml(text)}</div>`;
  const el = host.firstElementChild;
  requestAnimationFrame(() => el.classList.add("show"));
  clearTimeout(toast._t);
  toast._t = setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => { if (el.parentNode) el.remove(); }, 300);
  }, 2600);
}

// Kopfzeile bekommt beim Scrollen eine Trennlinie und zeigt den Titel.
window.addEventListener("scroll", () => {
  const bar = document.querySelector(".topbar");
  if (bar) bar.classList.toggle("is-scrolled", window.scrollY > 24);
}, { passive: true });

// ---------- Anmeldung ----------

function guessDeviceName() {
  const ua = navigator.userAgent || "";
  const device = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android"
    : /Macintosh/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows-PC" : /Linux/.test(ua) ? "Linux-PC" : "Gerät";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome"
    : /Safari\//.test(ua) ? "Safari" : "";
  return browser ? `${device} (${browser})` : device;
}

function getAccount() {
  try { return JSON.parse(localStorage.getItem("account") || "null"); } catch (_) { return null; }
}

function setAccount(account) {
  try {
    if (account) localStorage.setItem("account", JSON.stringify(account));
    else localStorage.removeItem("account");
  } catch (_) {}
}

function renderTokenScreen() {
  return `<main class="auth">
    <div class="auth-brand">
      <img src="/static/icons/icon-192.png" alt="">
      <h1>ServicePlan</h1>
      <p>Melde dich an, um dieses Gerät mit deinem Server zu verbinden.</p>
    </div>
    <div id="token-message"></div>
    <form id="login-form">
      <div class="field">
        <label for="login-username">Benutzername</label>
        <input id="login-username" type="text" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required autofocus>
      </div>
      <div class="field">
        <label for="login-password">Passwort</label>
        <input id="login-password" type="password" name="password" autocomplete="current-password" required>
      </div>
      <div class="field">
        <label for="login-device">Name dieses Geräts</label>
        <input id="login-device" type="text" name="device_name" maxlength="100" value="${escapeHtml(guessDeviceName())}">
        <p class="field-hint">So erscheint das Gerät später unter „Angemeldete Geräte“.</p>
      </div>
      <button type="submit" class="btn btn-primary btn-block">Anmelden</button>
    </form>

    <details class="auth-alt">
      <summary>Mit Geräte-Token verbinden (Notfallzugang)</summary>
      <form id="token-form">
        <div class="field">
          <label for="token-input">Geräte-Token</label>
          <input id="token-input" type="password" name="token" autocomplete="off" required>
          <p class="field-hint">Steht auf dem Server in <code>/etc/serviceplan.env</code>, der Teil nach dem <code>=</code>.</p>
        </div>
        <button type="submit" class="btn btn-secondary btn-block">Mit Token verbinden</button>
      </form>
    </details>
  </main>`;
}

// ---------- Ersteinrichtung (erster Administrator) ----------

async function needsFirstSetup() {
  if (!navigator.onLine) return false;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch("/api/auth/setup", { signal: ctrl.signal, cache: "no-store" });
    if (!res.ok || isProxyLoginResponse(res)) return false;
    const data = await res.json();
    return data.needs_setup === true;
  } catch (_) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function renderSetupScreen() {
  return `<main class="auth">
    <div class="auth-brand">
      <img src="/static/icons/icon-192.png" alt="">
      <h1>ServicePlan einrichten</h1>
      <p>Lege das erste Konto an. Es wird Administrator und kann später weitere Personen hinzufügen.</p>
    </div>
    <div id="setup-message"></div>
    <form id="setup-form">
      <div class="field">
        <label for="setup-code">Einrichtungs-Code</label>
        <input id="setup-code" type="password" name="setup_code" autocomplete="off" required autofocus>
        <p class="field-hint">Das Geräte-Token vom Server. Anzeigen mit <code>sudo grep SERVICEPLAN_API_TOKEN /etc/serviceplan.env</code>, der Teil nach dem <code>=</code>.</p>
      </div>
      <div class="field">
        <label for="setup-username">Benutzername</label>
        <input id="setup-username" type="text" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required minlength="3" maxlength="50">
        <p class="field-hint">3 bis 50 Zeichen: Kleinbuchstaben, Ziffern, Punkt, Binde- und Unterstrich.</p>
      </div>
      <div class="field">
        <label for="setup-password">Passwort</label>
        <input id="setup-password" type="password" name="password" autocomplete="new-password" required minlength="10" maxlength="200">
        <p class="field-hint">Mindestens 10 Zeichen.</p>
      </div>
      <div class="field">
        <label for="setup-password2">Passwort wiederholen</label>
        <input id="setup-password2" type="password" name="password2" autocomplete="new-password" required>
      </div>
      <div class="field">
        <label for="setup-device">Name dieses Geräts</label>
        <input id="setup-device" type="text" name="device_name" maxlength="100" value="${escapeHtml(guessDeviceName())}">
      </div>
      <button type="submit" class="btn btn-primary btn-block">Konto anlegen</button>
    </form>
  </main>`;
}

function bindSetupScreen() {
  const msgBox = document.getElementById("setup-message");
  const showError = (text) => { msgBox.innerHTML = `<div class="message error">${escapeHtml(text)}</div>`; };

  document.getElementById("setup-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const btn = form.querySelector('button[type="submit"]');
    const raw = readFormData(form);
    if (raw.password !== raw.password2) {
      showError("Die Passwörter stimmen nicht überein.");
      return;
    }
    btn.disabled = true;
    try {
      const res = await fetch("/api/auth/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          setup_code: raw.setup_code.trim(),
          username: raw.username.trim().toLowerCase(),
          password: raw.password,
          device_name: raw.device_name
        })
      });
      if (isProxyLoginResponse(res)) throw new Error("Die Anmeldung am vorgeschalteten Login ist abgelaufen. Bitte lade die Seite neu.");
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) {
        // Jemand anderes hat die Einrichtung schon abgeschlossen → normale Anmeldung.
        document.getElementById("app").innerHTML = renderTokenScreen();
        bindTokenScreen();
        return;
      }
      if (res.status === 429) throw new Error("Zu viele Fehlversuche. Bitte später erneut versuchen.");
      if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`);
      localStorage.setItem("apiToken", data.token);
      setAccount(data.account);
      await finishLogin();
    } catch (err) {
      showError(err.message === "Failed to fetch" ? "Server nicht erreichbar." : err.message);
      btn.disabled = false;
    }
  });
}

async function finishLogin() {
  location.hash = "#/";
  await renderCurrentRoute();
  sync();
}

function bindTokenScreen() {
  const msgBox = document.getElementById("token-message");
  const showError = (text) => { msgBox.innerHTML = `<div class="message error">${escapeHtml(text)}</div>`; };

  document.getElementById("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const btn = form.querySelector('button[type="submit"]');
    const raw = readFormData(form);
    btn.disabled = true;
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: raw.username.trim(), password: raw.password, device_name: raw.device_name })
      });
      if (isProxyLoginResponse(res)) throw new Error("Die Anmeldung am vorgeschalteten Login ist abgelaufen. Bitte lade die Seite neu.");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`);
      localStorage.setItem("apiToken", data.token);
      setAccount(data.account);
      await finishLogin();
    } catch (err) {
      showError(err.message === "Failed to fetch" ? "Server nicht erreichbar." : err.message);
      btn.disabled = false;
    }
  });

  document.getElementById("token-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const token = document.getElementById("token-input").value.trim();
    if (!token) return;
    localStorage.setItem("apiToken", token);
    try {
      setAccount(await apiFetch("/api/auth/me"));
      await finishLogin();
    } catch (err) {
      localStorage.removeItem("apiToken");
      setAccount(null);
      showError(`Verbindung fehlgeschlagen: ${err.message}`);
    }
  });
}

// ---------- Fehleransicht ----------

function renderErrorView(err) {
  return `${topbarHtml({ backHref: "#/", backLabel: "Fahrzeuge" })}
  <main class="page">
    <div class="empty">
      <div class="empty-mark">${icon("alert", 26)}</div>
      <h2>Das hat nicht geklappt</h2>
      <p>${escapeHtml(err.message || String(err))}</p>
      <a href="#/" class="btn btn-primary">Zur Übersicht</a>
    </div>
  </main>`;
}

// ---------- Fälligkeiten ----------

// Standardwerte für „bald fällig“. Eigene Werte werden in den Einstellungen
// gesetzt, auf dem Server gespeichert und lokal für den Offline-Betrieb vorgehalten.
const DUE_SETTING_DEFAULTS = { due_soon_days: 30, due_soon_days_hu: 60, due_soon_km: 1000 };
const DUE_SETTING_LIMITS = { due_soon_days: [0, 365], due_soon_days_hu: [0, 365], due_soon_km: [0, 100000] };

function getDueSettings() {
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem("dueSettings") || "{}") || {}; } catch (_) { stored = {}; }
  const result = {};
  for (const [key, def] of Object.entries(DUE_SETTING_DEFAULTS)) {
    const value = Number(stored[key]);
    const [min, max] = DUE_SETTING_LIMITS[key];
    result[key] = Number.isInteger(value) && value >= min && value <= max ? value : def;
  }
  return result;
}

function storeDueSettings(settings) {
  try { localStorage.setItem("dueSettings", JSON.stringify(settings)); } catch (_) {}
}

async function saveDueSettings(settings) {
  storeDueSettings(settings);
  // Ältere, noch nicht gesendete Einstellungsänderungen ersetzen.
  for (const item of await idbGetAll("queue")) {
    if (item.kind === "settings") await idbDelete("queue", item.localId);
  }
  await enqueue("settings", "update", "settings", settings);
  // Ohne Neuaufbau der Seite synchronisieren, damit die Bestätigung sichtbar bleibt.
  return sync({ rerender: false });
}

const DUE_RANK = { overdue: 0, soon: 1, ok: 2 };

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function daysUntil(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const [ty, tm, td] = todayIso().split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / 86400000);
}

function dateDueStatus(iso, soonDays) {
  const days = daysUntil(iso);
  const status = days < 0 ? "overdue" : days <= soonDays ? "soon" : "ok";
  let text;
  if (days < 0) text = `seit ${-days} Tag${days === -1 ? "" : "en"}`;
  else if (days === 0) text = "heute";
  else if (days === 1) text = "morgen";
  else if (days < 60) text = `in ${days} Tagen`;
  else text = `in ${Math.round(days / 30.4)} Monaten`;
  return { status, days, text };
}

// HU/TÜV wird nur mit Monat/Jahr geführt und gilt bis zum Monatsende.
function huEndOfMonth(iso) {
  const [y, m] = String(iso).split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
}

function formatMonthYear(iso) {
  const [y, m] = String(iso).split("-");
  return `${m}/${y}`;
}

function formatKm(value) {
  return new Intl.NumberFormat("de-DE").format(Number(value)) + " km";
}

function worstStatus(statuses) {
  return statuses.reduce((worst, s) => (DUE_RANK[s] < DUE_RANK[worst] ? s : worst), "ok");
}

// Ermittelt alle anstehenden Termine eines Fahrzeugs.
// Pro Wartungsart zählt nur die jüngste Wartung mit Angabe zur nächsten Wartung,
// ältere Vorgaben sind damit erledigt.
// Jeder Termin hat „target“ (wann genau) und „when“ (wie lange noch, kurz).
function computeDueItems(vehicle, services, settings = getDueSettings()) {
  const items = [];

  if (vehicle.hu_due_date) {
    const d = dateDueStatus(huEndOfMonth(vehicle.hu_due_date), settings.due_soon_days_hu);
    items.push({
      vehicle, kind: "hu", title: "Hauptuntersuchung", status: d.status,
      target: `HU bis ${formatMonthYear(vehicle.hu_due_date)}`, when: d.text,
      sortKey: d.days
    });
  }

  const latestByType = new Map();
  services
    .filter(s => s.next_service_mileage || s.next_service_date)
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
    .forEach(s => {
      const type = s.service_type || "Wartung";
      if (!latestByType.has(type)) latestByType.set(type, s);
    });

  for (const [type, s] of latestByType) {
    const parts = [];

    if (s.next_service_date) {
      const d = dateDueStatus(s.next_service_date, settings.due_soon_days);
      parts.push({ status: d.status, when: d.text, target: `am ${formatDateDisplay(s.next_service_date)}`, key: d.days });
    }

    if (s.next_service_mileage) {
      const target = Number(s.next_service_mileage);
      if (vehicle.mileage != null && vehicle.mileage !== "") {
        const remaining = target - Number(vehicle.mileage);
        const status = remaining <= 0 ? "overdue" : remaining <= settings.due_soon_km ? "soon" : "ok";
        parts.push({
          status,
          when: remaining <= 0 ? `${formatKm(-remaining)} drüber` : `noch ${formatKm(remaining)}`,
          target: `bei ${formatKm(target)}`,
          // grobe Umrechnung, damit km-Termine sinnvoll zwischen Datums-Terminen einsortiert werden
          key: remaining / 50
        });
      } else {
        parts.push({ status: "ok", when: "", target: `bei ${formatKm(target)}`, key: Infinity });
      }
    }

    const lead = [...parts].sort((a, b) => DUE_RANK[a.status] - DUE_RANK[b.status] || a.key - b.key)[0];
    items.push({
      vehicle, kind: "service", serviceId: s.id, title: type,
      status: lead.status, when: lead.when, target: parts.map(p => p.target).join(" oder "),
      sortKey: lead.key
    });
  }

  return items.sort((a, b) => DUE_RANK[a.status] - DUE_RANK[b.status] || a.sortKey - b.sortKey);
}

const DUE_LABELS = { overdue: "Überfällig", soon: "Bald fällig", ok: "OK" };

function dueRowHtml(item, { showVehicle = false } = {}) {
  const href = item.kind === "hu" ? `#/vehicle/${item.vehicle.id}/edit` : `#/vehicle/${item.vehicle.id}`;
  const sub = showVehicle ? `${item.vehicle.name} · ${item.target}` : item.target;
  return `<a class="row" href="${href}">
    <span class="due-lead due-${item.status}" aria-hidden="true"></span>
    <span class="row-main">
      <span class="row-title">${escapeHtml(item.title)}</span>
      <span class="row-sub">${escapeHtml(sub)}</span>
    </span>
    <span class="row-end">
      <span class="status-text status-${item.status}">${escapeHtml(item.when || DUE_LABELS[item.status])}</span>
      <span class="sr-only">${DUE_LABELS[item.status]}</span>
    </span>
  </a>`;
}

// ---------- Fahrzeugliste ----------

async function renderVehicleListView() {
  const vehicles = (await idbGetAll("vehicles")).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  const allServices = await idbGetAll("services");

  const dueSettings = getDueSettings();
  const dueByVehicle = new Map(vehicles.map(v => [
    String(v.id), computeDueItems(v, allServices.filter(s => idEq(s.vehicle_id, v.id)), dueSettings)
  ]));
  const pendingDue = [...dueByVehicle.values()].flat()
    .filter(i => i.status !== "ok")
    .sort((a, b) => DUE_RANK[a.status] - DUE_RANK[b.status] || a.sortKey - b.sortKey);

  const vehicleStatus = (v) => {
    const items = (dueByVehicle.get(String(v.id)) || []).filter(i => i.status !== "ok");
    if (!items.length) return "";
    const status = worstStatus(items.map(i => i.status));
    const count = items.filter(i => i.status === status).length;
    const label = status === "overdue" ? (count > 1 ? `${count} überfällig` : "Überfällig") : (count > 1 ? `${count} bald fällig` : "Bald fällig");
    return `<span class="status-inline status-${status}"><span class="dot dot-${status}" aria-hidden="true"></span>${label}</span>`;
  };

  const dueSection = vehicles.length ? `
    <section class="section">
      <div class="section-head">
        <h2 class="section-title">Anstehend</h2>
      </div>
      ${pendingDue.length
        ? `<div class="group">${pendingDue.map(i => dueRowHtml(i, { showVehicle: true })).join("")}</div>`
        : `<div class="calm">${icon("checkCircle", 22)}<span>Alles erledigt. In nächster Zeit ist nichts fällig.</span></div>`}
    </section>` : "";

  const rows = vehicles.map(v => {
    const desc = [[v.brand, v.model].filter(Boolean).join(" "), v.year].filter(Boolean).join(" · ");
    const meta = [v.mileage != null && v.mileage !== "" ? formatKmShort(v.mileage) : "", v.license_plate || ""].filter(Boolean).join(" · ");
    const status = vehicleStatus(v);
    return `<a class="row vehicle-row has-lead" href="#/vehicle/${v.id}">
      <span class="thumb">${v.photo_attachment_id ? `<img data-attachment-id="${escapeHtml(v.photo_attachment_id)}" alt="">` : icon("car", 26, 1.5)}</span>
      <span class="row-main">
        <span class="row-title">${escapeHtml(v.name)}</span>
        ${desc ? `<span class="row-sub">${escapeHtml(desc)}</span>` : ""}
        ${(meta || status) ? `<span class="row-sub num">${status}${status && meta ? " · " : ""}${escapeHtml(meta)}</span>` : ""}
      </span>
      <span class="row-end"><span class="row-chevron">${icon("chevron", 18, 2)}</span></span>
    </a>`;
  }).join("");

  return `${offlineBannerHtml()}
    ${topbarHtml({ home: true, right: "settings" })}
    <main class="page">
      <header class="page-header">
        <div>
          <h1 class="page-title">Fahrzeuge</h1>
          ${vehicles.length ? `<p class="page-sub">${vehicles.length === 1 ? "1 Fahrzeug" : `${vehicles.length} Fahrzeuge`}${pendingDue.length ? ` · ${pendingDue.length} ${pendingDue.length === 1 ? "Termin steht" : "Termine stehen"} an` : ""}</p>` : ""}
        </div>
        ${vehicles.length ? `<a class="btn btn-primary btn-icon-only" href="#/vehicle/add" aria-label="Fahrzeug hinzufügen" title="Fahrzeug hinzufügen">${iconPlus}</a>` : ""}
      </header>

      ${vehicles.length ? `
        ${dueSection}
        <section class="section">
          <div class="section-head"><h2 class="section-title">Garage</h2></div>
          <div class="group">${rows}</div>
        </section>` : `
        <div class="empty">
          <div class="empty-mark">${icon("car", 28, 1.6)}</div>
          <h2>Noch keine Fahrzeuge</h2>
          <p>Leg dein erstes Fahrzeug an. Danach trägst du Wartungen ein und siehst hier, was als Nächstes fällig ist.</p>
          <a class="btn btn-primary" href="#/vehicle/add">${iconPlus} Fahrzeug anlegen</a>
        </div>`}
    </main>`;
}

// ---------- Fahrzeug-Detail ----------

const WORK_LABELS = {
  engine_oil: "Motoröl", oil_filter: "Ölfilter", spark_plugs: "Zündkerzen",
  air_filter: "Luftfilter", cabin_filter: "Pollenfilter", timing_belt: "Zahnriemen",
  brake_fluid: "Bremsflüssigkeit", coolant: "Kühlmittel", transmission_oil: "Getriebeöl"
};

const DOCUMENT_ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.txt,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/plain";

// Drei gleich große Tasten: Kamera, Galerie, Dokument.
function uploadBarHtml(prefix, { multiple = true } = {}) {
  const m = multiple ? "multiple" : "";
  return `<div class="upload-bar">
    <label class="btn btn-tinted btn-sm">${icon("camera", 18)}<span>Kamera</span><input id="${prefix}-camera" type="file" accept="image/*" capture="environment" ${m} hidden></label>
    <label class="btn btn-tinted btn-sm">${icon("image", 18)}<span>Fotos</span><input id="${prefix}-images" type="file" accept="image/*" ${m} hidden></label>
    <label class="btn btn-tinted btn-sm">${icon("file", 18)}<span>Dokument</span><input id="${prefix}-documents" type="file" accept="${DOCUMENT_ACCEPT}" ${m} hidden></label>
  </div>`;
}

function fileRowHtml(a) {
  return `<div class="file-row">
    <button type="button" class="file-open" data-action="open-attachment" data-id="${escapeHtml(a.id)}">
      <span class="file-icon">${attachmentIcon(a)}</span>
      <span class="file-name">${escapeHtml(a.title || a.filename)}</span>
      <span class="file-size">${formatFileSize(a.file_size)}</span>
    </button>
    <button type="button" class="tool-btn tool-btn-danger" data-action="delete-attachment" data-id="${escapeHtml(a.id)}" aria-label="${escapeHtml(a.title || a.filename)} löschen" title="Löschen">${iconTrash}</button>
  </div>`;
}

function linkedFilesHtml(items) {
  if (!items.length) return "";
  const images = items.filter(a => (a.mime_type || "").startsWith("image/"));
  const docs = items.filter(a => !(a.mime_type || "").startsWith("image/"));
  return `<div class="attachments">
    ${images.length ? `<div class="gallery">${images.map(a => attachmentPreviewHtml(a)).join("")}</div>` : ""}
    ${docs.map(fileRowHtml).join("")}
  </div>`;
}

async function renderVehicleDetailView(vehicleId) {
  const vehicle = await idbGetById("vehicles", vehicleId);
  if (!vehicle) return renderErrorView(new Error("Dieses Fahrzeug gibt es nicht mehr. Vielleicht wurde es auf einem anderen Gerät gelöscht."));

  const services = (await idbGetAll("services"))
    .filter(s => idEq(s.vehicle_id, vehicleId))
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""));

  const notes = (await idbGetAll("notes")).filter(n => idEq(n.vehicle_id, vehicleId));
  const dueItems = computeDueItems(vehicle, services);
  const attachments = (await idbGetAll("attachments"))
    .filter(a => idEq(a.vehicle_id, vehicleId))
    .sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));

  const vehiclePhoto = vehicle.photo_attachment_id
    ? attachments.find(a => idEq(a.id, vehicle.photo_attachment_id))
    : null;

  const galleryAttachments = attachments.filter(a => !a.is_vehicle_image && a.service_id == null && a.note_id == null);

  const kv = (label, value, { mono = false } = {}) => {
    const empty = value === null || value === undefined || value === "";
    return `<div class="row kv"><span class="kv-label">${label}</span><span class="kv-value ${mono && !empty ? "mono" : ""} ${empty ? "kv-empty" : ""}">${empty ? "Nicht angegeben" : escapeHtml(value)}</span></div>`;
  };

  const desc = [[vehicle.brand, vehicle.model].filter(Boolean).join(" "), vehicle.engine, vehicle.year].filter(Boolean).join(" · ");
  const hasMileage = vehicle.mileage != null && vehicle.mileage !== "";
  const huItem = dueItems.find(i => i.kind === "hu");

  const noteEntries = notes.map(n => {
    const linked = attachmentsForTarget(attachments, { noteId: n.id });
    return `<article class="entry">
      <div class="entry-head">
        <div class="entry-main">
          <h3 class="entry-title">${n.title ? escapeHtml(n.title) : "Notiz"}</h3>
        </div>
        <div class="entry-tools">
          <a class="tool-btn" href="#/note/${n.id}/edit" aria-label="Notiz bearbeiten" title="Bearbeiten">${iconPencil}</a>
          <button type="button" class="tool-btn tool-btn-danger" data-action="delete-note" data-id="${n.id}" aria-label="Notiz löschen" title="Löschen">${iconTrash}</button>
        </div>
      </div>
      ${n.content ? `<p class="entry-body">${escapeHtml(n.content)}</p>` : ""}
      ${linkedFilesHtml(linked)}
    </article>`;
  }).join("");

  const serviceEntries = services.map(s => {
    const work = Object.entries(WORK_LABELS).filter(([key]) => s[key]).map(([, label]) => label);
    const meta = [formatDateDisplay(s.date), formatKmShort(s.mileage), s.workshop].filter(Boolean).join(" · ");
    const nextParts = [];
    if (s.next_service_mileage) nextParts.push(`bei ${formatKm(s.next_service_mileage)}`);
    if (s.next_service_date) nextParts.push(`am ${formatDateDisplay(s.next_service_date)}`);
    const linked = attachmentsForTarget(attachments, { serviceId: s.id });

    return `<article class="entry">
      <div class="entry-head">
        <div class="entry-main">
          <h3 class="entry-title">${escapeHtml(s.service_type || "Wartung")}</h3>
        </div>
        ${s.cost != null && s.cost !== "" ? `<span class="entry-amount">${euro(s.cost)}</span>` : ""}
        <div class="entry-tools">
          <a class="tool-btn" href="#/service/${s.id}/edit" aria-label="Wartung bearbeiten" title="Bearbeiten">${iconPencil}</a>
          <button type="button" class="tool-btn tool-btn-danger" data-action="delete-service" data-id="${s.id}" aria-label="Wartung löschen" title="Löschen">${iconTrash}</button>
        </div>
      </div>
      <p class="entry-meta">${escapeHtml(meta)}</p>
      ${work.length ? `<p class="entry-work">${escapeHtml(work.join(", "))}</p>` : ""}
      ${s.notes ? `<p class="entry-body">${escapeHtml(s.notes)}</p>` : ""}
      ${linkedFilesHtml(linked)}
      ${nextParts.length ? `<p class="entry-next">${icon("next", 16)}<span>Nächster Termin <strong>${escapeHtml(nextParts.join(" oder "))}</strong></span></p>` : ""}
    </article>`;
  }).join("");

  return `${offlineBannerHtml()}
    ${topbarHtml({ backHref: "#/", backLabel: "Fahrzeuge", title: vehicle.name, right: `<a href="#/vehicle/${vehicle.id}/edit" class="nav-btn nav-btn-text">Bearbeiten</a>` })}
    <main class="page">

      ${vehiclePhoto ? `<div class="vehicle-hero"><img data-attachment-id="${escapeHtml(vehiclePhoto.id)}" alt="${escapeHtml(vehicle.name)}"></div>` : ""}

      <header class="vehicle-head">
        <h1 class="page-title">${escapeHtml(vehicle.name)}</h1>
        ${desc ? `<p class="page-sub">${escapeHtml(desc)}</p>` : ""}
        ${vehicle.license_plate ? `<div class="plate" aria-label="Kennzeichen ${escapeHtml(vehicle.license_plate)}"><span class="plate-eu">D</span><span class="plate-text">${escapeHtml(vehicle.license_plate)}</span></div>` : ""}
      </header>

      <div class="facts">
        <div class="fact">
          <span class="fact-label">Kilometerstand</span>
          <span class="fact-value ${hasMileage ? "" : "is-empty"}">${hasMileage ? escapeHtml(formatKmShort(vehicle.mileage)) : "Offen"}</span>
        </div>
        <a class="fact" href="#/vehicle/${vehicle.id}/edit">
          <span class="fact-label">Nächste HU</span>
          <span class="fact-value ${huItem ? (huItem.status === "ok" ? "" : `status-${huItem.status}`) : "is-empty"}">${huItem ? formatMonthYear(vehicle.hu_due_date) : "Offen"}</span>
        </a>
      </div>

      <div class="quick-actions">
        <a href="#/vehicle/${vehicle.id}/service/add" class="btn btn-primary">${iconPlus} Wartung eintragen</a>
        <a href="#/vehicle/${vehicle.id}/costs" class="btn btn-tinted">Kostenübersicht</a>
      </div>

      <section class="section">
        <div class="section-head"><h2 class="section-title">Anstehend</h2></div>
        ${dueItems.length
          ? `<div class="group">${dueItems.map(i => dueRowHtml(i)).join("")}</div>`
          : `<p class="empty-inline">Noch keine Termine. Trag beim Bearbeiten die nächste HU ein oder bei einer Wartung, wann die nächste fällig ist.</p>`}
      </section>

      <section class="section">
        <div class="section-head">
          <h2 class="section-title">Wartungen</h2>
          ${services.length ? `<span class="section-label num">${services.length}</span>` : ""}
        </div>
        ${services.length
          ? `<div class="group">${serviceEntries}</div>`
          : `<p class="empty-inline">Noch nichts eingetragen. Die erste Wartung legst du oben mit „Wartung eintragen“ an.</p>`}
      </section>

      <section class="section">
        <div class="section-head">
          <h2 class="section-title">Notizen</h2>
          <a href="#/vehicle/${vehicle.id}/note/add" class="section-action">${icon("plus", 18, 2)} Neu</a>
        </div>
        ${notes.length ? `<div class="group">${noteEntries}</div>` : `<p class="empty-inline">Platz für alles, was du dir merken willst, zum Beispiel ein Geräusch für den nächsten Werkstatttermin.</p>`}
      </section>

      <section class="section">
        <div class="section-head"><h2 class="section-title">Dokumente &amp; Fotos</h2></div>
        <div class="group group-pad">
          ${uploadBarHtml("vehicle-attachment")}
          ${galleryAttachments.length ? linkedFilesHtml(galleryAttachments) : `<p class="section-foot" style="margin:12px 0 0">Fahrzeugschein, Rechnungen oder Fotos von Schäden. Bilder kannst du direkt mit der Kamera aufnehmen.</p>`}
        </div>
      </section>

      <section class="section">
        <div class="section-head"><h2 class="section-title">Fahrzeugdaten</h2></div>
        <div class="group">
          ${kv("Marke", vehicle.brand)}
          ${kv("Modell", vehicle.model)}
          ${kv("Motor", vehicle.engine)}
          ${kv("Baujahr", vehicle.year)}
          ${kv("Farbe", vehicle.color)}
          ${kv("Kennzeichen", vehicle.license_plate)}
          ${kv("FIN", vehicle.fin, { mono: true })}
          ${kv("Kilometerstand", hasMileage ? formatKmShort(vehicle.mileage) : "")}
          ${kv("HU / TÜV", vehicle.hu_due_date ? formatMonthYear(vehicle.hu_due_date) : "")}
        </div>
      </section>

      <section class="section">
        <div class="group">
          <button type="button" class="row" data-action="delete-vehicle" data-id="${vehicle.id}" style="justify-content:center;color:var(--danger);font-weight:500">Fahrzeug löschen</button>
        </div>
        <p class="section-foot">Löscht das Fahrzeug mit allen Wartungen, Notizen und Dateien auf allen Geräten.</p>
      </section>

    </main>`;
}

const euro = value => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(Number(value || 0));
const monthNames = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];

const monthNamesLong = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

async function renderVehicleCostsView(vehicleId) {
  const vehicle = await idbGetById("vehicles", vehicleId);
  if (!vehicle) return renderErrorView(new Error("Dieses Fahrzeug gibt es nicht mehr."));
  const services = (await idbGetAll("services")).filter(s => idEq(s.vehicle_id, vehicleId) && s.cost != null && s.date);
  const totals = new Map();
  const byCategory = { service: 0, insurance: 0, tax: 0, purchase: 0 };
  const add = (date, amount, category) => {
    if (!date || !(Number(amount) > 0)) return;
    const [year, month] = date.split("-").map(Number);
    if (!year || !month) return;
    if (!totals.has(year)) totals.set(year, Array(12).fill(0));
    totals.get(year)[month - 1] += Number(amount);
    byCategory[category] += Number(amount);
  };
  services.forEach(s => add(s.date, s.cost, "service"));
  if (vehicle.purchase_date) add(vehicle.purchase_date, vehicle.purchase_price, "purchase");
  const currentYear = new Date().getFullYear();
  const oldest = Math.min(currentYear, ...Array.from(totals.keys()));
  for (let year = oldest; year <= currentYear; year++) {
    if (Number(vehicle.insurance_amount) > 0) {
      for (let month = 1; month <= 12; month++) {
        if (vehicle.insurance_frequency === "monthly" || month === Number(vehicle.insurance_due_month)) add(`${year}-${String(month).padStart(2, "0")}-01`, vehicle.insurance_amount, "insurance");
      }
    }
    if (Number(vehicle.tax_amount) > 0 && Number(vehicle.tax_due_month) > 0) add(`${year}-${String(vehicle.tax_due_month).padStart(2, "0")}-01`, vehicle.tax_amount, "tax");
  }
  const years = [...totals.keys()].sort((a, b) => b - a);
  const overall = Object.values(byCategory).reduce((a, b) => a + b, 0);
  const running = overall - byCategory.purchase;

  const categories = [
    ["Wartung & Reparatur", byCategory.service, "var(--accent)"],
    ["Versicherung", byCategory.insurance, "var(--text-2)"],
    ["Kfz-Steuer", byCategory.tax, "var(--text-3)"],
    ["Kaufpreis", byCategory.purchase, "var(--border-strong)"]
  ].filter(([, value]) => value > 0);

  const sections = years.map(year => {
    const months = totals.get(year);
    const sum = months.reduce((a, b) => a + b, 0);
    const max = Math.max(1, ...months);
    const list = months
      .map((amount, i) => amount ? `<div class="row kv"><span class="kv-label">${monthNamesLong[i]}</span><span class="kv-value">${euro(amount)}</span></div>` : "")
      .join("");
    return `<section class="section">
      <div class="group group-pad">
        <div class="year-head"><h3>${year}</h3><strong>${euro(sum)}</strong></div>
        <div class="chart" role="img" aria-label="Kosten pro Monat ${year}">
          ${months.map((amount, i) => `<div class="chart-col" title="${monthNamesLong[i]}: ${euro(amount)}">
            <div class="chart-track"><div class="chart-bar" style="height:${amount ? Math.max(4, amount / max * 100) : 0}%"></div></div>
            <span class="chart-label">${monthNames[i].charAt(0)}</span>
          </div>`).join("")}
        </div>
        <div class="month-list">${list}</div>
      </div>
    </section>`;
  }).join("");

  return `${offlineBannerHtml()}
    ${topbarHtml({ backHref: `#/vehicle/${vehicle.id}`, backLabel: vehicle.name, title: "Kosten" })}
    <main class="page">
      <header class="total">
        <p class="page-sub" style="margin:0 0 4px">Gesamtkosten ${escapeHtml(vehicle.name)}</p>
        <div class="total-value">${euro(overall)}</div>
        ${byCategory.purchase && running ? `<p class="page-sub">davon ${euro(running)} laufende Kosten</p>` : ""}
      </header>
      ${categories.length ? `
        <div class="group breakdown">
          ${categories.map(([label, value, color]) => `<div class="row"><span class="swatch" style="background:${color}"></span><span class="row-main"><span class="row-title" style="font-weight:500">${label}</span></span><span class="row-end num" style="color:var(--text)">${euro(value)}</span></div>`).join("")}
        </div>` : ""}
      ${sections || `<div class="empty">
          <div class="empty-mark">${icon("clock", 26)}</div>
          <h2>Noch keine Kosten</h2>
          <p>Trag Kaufpreis, Versicherung und Steuer beim Fahrzeug ein. Kosten aus Wartungen kommen automatisch dazu.</p>
          <a class="btn btn-primary" href="#/vehicle/${vehicle.id}/edit">Fahrzeug bearbeiten</a>
        </div>`}
    </main>`;
}

// ---------- Fahrzeug-Formular ----------

function monthOptions(selected) {
  return monthNamesLong.map((m, i) => `<option value="${i + 1}" ${Number(selected) === i + 1 ? "selected" : ""}>${m}</option>`).join("");
}

function vehicleFormFields(v) {
  return `
    <div class="fieldset">
      <h2 class="section-label">Foto</h2>
      <div class="fields">
        <div class="photo-picker">
          <div id="vehicle-photo-preview" class="thumb">${v?.photo_attachment_id ? `<img data-attachment-id="${escapeHtml(v.photo_attachment_id)}" alt="Fahrzeugfoto">` : icon("car", 34, 1.4)}</div>
          <div class="photo-picker-actions">
            <label class="btn btn-plain btn-sm">${icon("camera", 18)} Foto aufnehmen<input id="vehicle-photo-camera" type="file" accept="image/*" capture="environment" hidden></label>
            <label class="btn btn-plain btn-sm">${icon("image", 18)} Aus Fotos wählen<input id="vehicle-photo-gallery" type="file" accept="image/*" hidden></label>
            ${v?.photo_attachment_id ? `<button type="button" class="btn btn-danger-plain btn-sm" id="vehicle-photo-remove">${icon("trash", 18)} Foto entfernen</button>` : ""}
          </div>
        </div>
      </div>
    </div>

    <div class="fieldset">
      <h2 class="section-label">Fahrzeug</h2>
      <div class="fields">
        <div class="field">
          <label for="f-name">Name</label>
          <input id="f-name" type="text" name="name" value="${escapeHtml(v?.name || "")}" placeholder="Wie nennst du das Fahrzeug?" required autocapitalize="words">
        </div>
        <div class="field-row">
          <div class="field"><label for="f-brand">Marke</label><input id="f-brand" type="text" name="brand" value="${escapeHtml(v?.brand || "")}" placeholder="VW" autocapitalize="words"></div>
          <div class="field"><label for="f-model">Modell</label><input id="f-model" type="text" name="model" value="${escapeHtml(v?.model || "")}" placeholder="T4" autocapitalize="words"></div>
        </div>
        <div class="field-row">
          <div class="field"><label for="f-engine">Motor</label><input id="f-engine" type="text" name="engine" value="${escapeHtml(v?.engine || "")}" placeholder="2.5 TDI"></div>
          <div class="field"><label for="f-year">Baujahr</label><input id="f-year" type="number" inputmode="numeric" name="year" value="${v?.year ?? ""}" placeholder="1999" min="1886" max="2100"></div>
        </div>
        <div class="field-row">
          <div class="field"><label for="f-color">Farbe</label><input id="f-color" type="text" name="color" value="${escapeHtml(v?.color || "")}" placeholder="Weiß"></div>
          <div class="field"><label for="f-plate">Kennzeichen</label><input id="f-plate" type="text" name="license_plate" value="${escapeHtml(v?.license_plate || "")}" placeholder="IN-AB 123" autocapitalize="characters" autocorrect="off" spellcheck="false"></div>
        </div>
        <div class="field"><label for="f-fin">Fahrzeug-Identnummer (FIN)</label><input id="f-fin" type="text" name="fin" value="${escapeHtml(v?.fin || "")}" placeholder="17 Zeichen, steht im Fahrzeugschein" autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="17"></div>
        <div class="field"><label for="f-mileage">Kilometerstand</label><input id="f-mileage" type="number" inputmode="numeric" name="mileage" value="${v?.mileage ?? ""}" placeholder="0" min="0"></div>
      </div>
    </div>

    <div class="fieldset">
      <h2 class="section-label">Hauptuntersuchung</h2>
      <div class="fields">
        ${huFieldsHtml(v?.hu_due_date)}
      </div>
    </div>

    <div class="fieldset">
      <h2 class="section-label">Kosten</h2>
      <div class="fields">
        <div class="field-row">
          <div class="field"><label for="f-purchase-price">Kaufpreis (€)</label><input id="f-purchase-price" type="number" inputmode="decimal" step="0.01" min="0" name="purchase_price" value="${v?.purchase_price ?? ""}"></div>
          <div class="field"><label for="f-purchase-date">Gekauft am</label><input id="f-purchase-date" type="date" name="purchase_date" value="${v?.purchase_date || ""}"></div>
        </div>
        <div class="field-row">
          <div class="field"><label for="f-insurance">Versicherung (€)</label><input id="f-insurance" type="number" inputmode="decimal" step="0.01" min="0" name="insurance_amount" value="${v?.insurance_amount ?? ""}"></div>
          <div class="field"><label for="f-insurance-frequency">Zahlweise</label><select id="f-insurance-frequency" name="insurance_frequency"><option value="yearly" ${v?.insurance_frequency !== "monthly" ? "selected" : ""}>Jährlich</option><option value="monthly" ${v?.insurance_frequency === "monthly" ? "selected" : ""}>Monatlich</option></select></div>
        </div>
        <div class="field"><label for="f-insurance-month">Versicherung fällig im</label><select id="f-insurance-month" name="insurance_due_month"><option value="">Monat wählen</option>${monthOptions(v?.insurance_due_month)}</select><p class="field-hint">Nur bei jährlicher Zahlung.</p></div>
        <div class="field-row">
          <div class="field"><label for="f-tax">Kfz-Steuer pro Jahr (€)</label><input id="f-tax" type="number" inputmode="decimal" step="0.01" min="0" name="tax_amount" value="${v?.tax_amount ?? ""}"></div>
          <div class="field"><label for="f-tax-month">Steuer fällig im</label><select id="f-tax-month" name="tax_due_month"><option value="">Monat wählen</option>${monthOptions(v?.tax_due_month)}</select></div>
        </div>
      </div>
    </div>`;
}

function huFieldsHtml(huDueDate) {
  const [selYear, selMonth] = huDueDate ? String(huDueDate).split("-").map(Number) : [null, null];
  const thisYear = new Date().getFullYear();
  const firstYear = Math.min(thisYear - 2, selYear || thisYear);
  const lastYear = Math.max(thisYear + 5, selYear || thisYear);
  const years = [];
  for (let y = firstYear; y <= lastYear; y++) years.push(y);
  return `<div class="field-row">
        <div class="field"><label for="f-hu-month">Monat</label><select id="f-hu-month" name="hu_month"><option value="">Kein Termin</option>${monthNamesLong.map((m, i) => `<option value="${i + 1}" ${selMonth === i + 1 ? "selected" : ""}>${m}</option>`).join("")}</select></div>
        <div class="field"><label for="f-hu-year">Jahr</label><select id="f-hu-year" name="hu_year"><option value="">Kein Termin</option>${years.map(y => `<option value="${y}" ${selYear === y ? "selected" : ""}>${y}</option>`).join("")}</select></div>
      </div>
      <p class="field-hint">Wie auf der Plakette. Die HU gilt bis zum Monatsende. ${getDueSettings().due_soon_days_hu} Tage vorher erscheint sie unter „Anstehend“.</p>`;
}

// „Sichern“ oben rechts: immer erreichbar, auch wenn die Tastatur offen ist.
function topbarSaveHtml(formId) {
  return `<button type="submit" form="${formId}" class="nav-btn nav-btn-text nav-btn-strong">Sichern</button>`;
}

function actionBarHtml(label, cancelHref) {
  return `<div class="action-bar"><div class="action-bar-inner">
    <a href="${cancelHref}" class="btn btn-tinted">Abbrechen</a>
    <button type="submit" class="btn btn-primary">${label}</button>
  </div></div>`;
}

function renderVehicleFormView(vehicle) {
  const editMode = !!vehicle;
  const cancelHref = vehicle ? `#/vehicle/${vehicle.id}` : "#/";
  return `${offlineBannerHtml()}
    ${topbarHtml({ backHref: cancelHref, backLabel: vehicle ? vehicle.name : "Fahrzeuge", title: editMode ? "Bearbeiten" : "Neues Fahrzeug", staticTitle: true, right: topbarSaveHtml("vehicle-form") })}
    <main class="page page-with-bar">
      <form id="vehicle-form" class="form-stack" data-mode="${editMode ? "edit" : "create"}" data-id="${vehicle?.id ?? ""}">
        ${vehicleFormFields(vehicle)}
        ${actionBarHtml(editMode ? "Sichern" : "Anlegen", cancelHref)}
      </form>
    </main>`;
}

async function renderVehicleFormViewAsync(vehicleId) {
  const vehicle = await idbGetById("vehicles", vehicleId);
  if (!vehicle) return renderErrorView(new Error("Fahrzeug nicht gefunden."));
  return renderVehicleFormView(vehicle);
}

// ---------- Wartungs-Formular ----------

const SERVICE_TYPES = ["Inspektion", "Ölwechsel", "Reparatur", "Bremsen", "Zahnriemen", "TÜV", "Sonstiges"];
const WORK_ITEMS = [
  ["engine_oil", "Motoröl"], ["oil_filter", "Ölfilter"], ["spark_plugs", "Zündkerzen"],
  ["air_filter", "Luftfilter"], ["cabin_filter", "Pollenfilter"], ["timing_belt", "Zahnriemen"],
  ["brake_fluid", "Bremsflüssigkeit"], ["coolant", "Kühlmittel"], ["transmission_oil", "Getriebeöl"]
];

// ---------- Nächste Fälligkeit als Abstand ----------
// Eingegeben wird „in X km“ bzw. „in X Jahren“, gespeichert bleiben wie bisher
// der Ziel-Kilometerstand und das Zieldatum.

function parseNumberDe(text) {
  const t = String(text ?? "").trim().replace(/\s/g, "");
  if (!t) return null;
  // „15.000“ = fünfzehntausend, „1,5“ = eineinhalb
  const normalized = /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, "") : t.replace(",", ".");
  const n = Number(normalized);
  return Number.isFinite(n) ? n : NaN;
}

function formatYearsDe(years) {
  return new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 }).format(years);
}

function addMonthsIso(iso, months) {
  const [y, m, d] = iso.split("-").map(Number);
  const total = (y * 12 + (m - 1)) + months;
  const ny = Math.floor(total / 12), nm = total % 12 + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

// Ganze Monate zwischen zwei Daten, oder null, wenn es keine glatten Monate sind.
function wholeMonthsBetween(fromIso, toIso) {
  const [y1, m1] = fromIso.split("-").map(Number);
  const [y2, m2] = toIso.split("-").map(Number);
  const months = (y2 - y1) * 12 + (m2 - m1);
  return months > 0 && addMonthsIso(fromIso, months) === toIso ? months : null;
}

function initialIntervalKm(service) {
  if (!service?.next_service_mileage || service.mileage == null || service.mileage === "") return "";
  const km = Number(service.next_service_mileage) - Number(service.mileage);
  return km > 0 ? formatNumber(km) : "";
}

function initialIntervalYears(service) {
  if (!service?.next_service_date || !service.date) return "";
  const months = wholeMonthsBetween(service.date, service.next_service_date);
  return months ? formatYearsDe(months / 12) : "";
}

async function renderServiceFormView(vehicleId, serviceId) {
  let service = null;
  let vehicle;

  if (serviceId) {
    service = await idbGetById("services", serviceId);
    if (!service) return renderErrorView(new Error("Diese Wartung gibt es nicht mehr."));
    vehicle = await idbGetById("vehicles", service.vehicle_id);
  } else {
    vehicle = await idbGetById("vehicles", vehicleId);
  }
  if (!vehicle) return renderErrorView(new Error("Dieses Fahrzeug gibt es nicht mehr."));

  const editMode = !!service;
  const typeOptions = SERVICE_TYPES.map(t =>
    `<option value="${t}" ${service?.service_type === t ? "selected" : ""}>${t}</option>`
  ).join("");

  const workChecks = WORK_ITEMS.map(([key, label]) => `
    <label class="choice">
      <input type="checkbox" name="${key}" ${service?.[key] ? "checked" : ""}>
      <span class="choice-check">${icon("check", 16, 2.4)}</span>
      <span>${label}</span>
    </label>`).join("");

  const cancelHref = `#/vehicle/${vehicle.id}`;

  return `${offlineBannerHtml()}
    ${topbarHtml({ backHref: cancelHref, backLabel: vehicle.name, title: editMode ? "Wartung bearbeiten" : "Neue Wartung", staticTitle: true, right: topbarSaveHtml("service-form") })}
    <main class="page page-with-bar">
      <form id="service-form" class="form-stack" data-mode="${editMode ? "edit" : "create"}" data-id="${service?.id ?? ""}" data-vehicle-id="${vehicle.id}">
        <div class="fieldset">
          <h2 class="section-label">Was wurde gemacht?</h2>
          <div class="fields">
            <div class="field">
              <label for="s-type">Art</label>
              <select id="s-type" name="service_type"><option value="">Bitte wählen</option>${typeOptions}</select>
            </div>
            <div class="field-row">
              <div class="field"><label for="s-date">Datum</label><input id="s-date" type="date" name="date" value="${service?.date || todayIso()}" required></div>
              <div class="field"><label for="s-mileage">Kilometerstand</label><input id="s-mileage" type="number" inputmode="numeric" min="0" name="mileage" value="${service?.mileage ?? ""}" placeholder="${vehicle.mileage != null && vehicle.mileage !== "" ? escapeHtml(vehicle.mileage) : ""}"></div>
            </div>
            <div class="field">
              <span class="field-label">Erledigte Arbeiten</span>
              <div class="choice-grid">${workChecks}</div>
            </div>
          </div>
        </div>

        <div class="fieldset">
          <h2 class="section-label">Werkstatt und Kosten</h2>
          <div class="fields">
            <div class="field-row">
              <div class="field"><label for="s-workshop">Werkstatt</label><input id="s-workshop" type="text" name="workshop" value="${escapeHtml(service?.workshop || "")}" placeholder="Name" autocapitalize="words"></div>
              <div class="field"><label for="s-cost">Kosten (€)</label><input id="s-cost" type="number" inputmode="decimal" step="0.01" min="0" name="cost" value="${service?.cost ?? ""}" placeholder="0,00"></div>
            </div>
            <div class="field"><label for="s-notes">Notizen</label><textarea id="s-notes" name="notes" rows="4" placeholder="Was sollte man später noch wissen?">${escapeHtml(service?.notes || "")}</textarea></div>
          </div>
        </div>

        <div class="fieldset">
          <h2 class="section-label">Nächste Fälligkeit</h2>
          <div class="fields">
            <div class="field-row interval-row">
              <div class="field">
                <label for="s-interval-km">In</label>
                <div class="input-unit"><input id="s-interval-km" type="text" inputmode="numeric" autocomplete="off" placeholder="15.000" value="${escapeHtml(initialIntervalKm(service))}"><span>km</span></div>
              </div>
              <div class="interval-or" aria-hidden="true">oder</div>
              <div class="field">
                <label for="s-interval-years">In</label>
                <div class="input-unit"><input id="s-interval-years" type="text" inputmode="decimal" autocomplete="off" placeholder="1" value="${escapeHtml(initialIntervalYears(service))}"><span id="s-years-unit">Jahren</span></div>
              </div>
            </div>
            <input type="hidden" id="s-next-mileage" name="next_service_mileage" value="${service?.next_service_mileage ?? ""}">
            <input type="hidden" id="s-next-date" name="next_service_date" value="${service?.next_service_date || ""}">
            <p id="s-next-preview" class="next-preview" aria-live="polite"></p>
          </div>
          <p class="section-foot">Je nachdem, was zuerst erreicht ist. Jahre auch mit Komma, z.B. 1,5. Bei der Art „TÜV“ wird das Datum als nächste HU übernommen.</p>
        </div>

        <div class="fieldset">
          <h2 class="section-label">Rechnung und Fotos</h2>
          <div class="fields">
            <div id="service-attachment-preview" class="selected-files"></div>
            ${uploadBarHtml("service")}
          </div>
        </div>

        ${actionBarHtml(editMode ? "Sichern" : "Eintragen", cancelHref)}
      </form>
    </main>`;
}

// ---------- Notiz-Formular ----------

async function renderNoteFormView(vehicleId, noteId) {
  let note = null;
  let vehicle;

  if (noteId) {
    note = await idbGetById("notes", noteId);
    if (!note) return renderErrorView(new Error("Diese Notiz gibt es nicht mehr."));
    vehicle = await idbGetById("vehicles", note.vehicle_id);
  } else {
    vehicle = await idbGetById("vehicles", vehicleId);
  }
  if (!vehicle) return renderErrorView(new Error("Dieses Fahrzeug gibt es nicht mehr."));

  const editMode = !!note;
  const cancelHref = `#/vehicle/${vehicle.id}`;

  return `${offlineBannerHtml()}
    ${topbarHtml({ backHref: cancelHref, backLabel: vehicle.name, title: editMode ? "Notiz bearbeiten" : "Neue Notiz", staticTitle: true, right: topbarSaveHtml("note-form") })}
    <main class="page page-with-bar">
      <form id="note-form" class="form-stack" data-mode="${editMode ? "edit" : "create"}" data-id="${note?.id ?? ""}" data-vehicle-id="${vehicle.id}">
        <div class="fields">
          <div class="field"><label for="n-title">Titel</label><input id="n-title" type="text" name="title" value="${escapeHtml(note?.title || "")}" placeholder="Geräusch beim Bremsen"></div>
          <div class="field"><label for="n-content">Notiz</label><textarea id="n-content" name="content" rows="8" placeholder="Was möchtest du dir merken?">${escapeHtml(note?.content || "")}</textarea></div>
        </div>
        <div class="fieldset">
          <h2 class="section-label">Fotos und Dokumente</h2>
          <div class="fields">
            <div id="note-attachment-preview" class="selected-files"></div>
            ${uploadBarHtml("note")}
          </div>
        </div>
        ${actionBarHtml(editMode ? "Sichern" : "Speichern", cancelHref)}
      </form>
    </main>`;
}

// ---------- Einstellungen ----------

function accountInfoHtml(account) {
  if (!account) return "Wird geladen…";
  if (account.type === "master") {
    return "Verbunden mit dem Notfall-Token (Administrator). Leg unten unter „Benutzer“ ein eigenes Konto an und melde dich damit an.";
  }
  return `Angemeldet als <strong>${escapeHtml(account.username)}</strong>${account.is_admin ? ", Administrator" : ""}.`;
}

function formatDateTime(iso) {
  return iso ? new Date(iso).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }) : "–";
}

async function loadAccountSection() {
  const devicesBox = document.getElementById("devices-list");
  if (!devicesBox) return;
  if (!navigator.onLine) {
    devicesBox.innerHTML = `<div class="row"><span class="row-sub">Nur mit Verbindung zum Server verfügbar.</span></div>`;
    return;
  }
  try {
    const account = await apiFetch("/api/auth/me");
    setAccount(account);
    const info = document.getElementById("account-info");
    if (info) info.innerHTML = accountInfoHtml(account);
    document.getElementById("users-card")?.toggleAttribute("hidden", !account.is_admin);
    document.getElementById("import-card")?.toggleAttribute("hidden", !account.is_admin);

    const devices = await apiFetch("/api/auth/devices");
    devicesBox.innerHTML = devices.length ? devices.map(d => `
      <div class="row">
        <span class="row-main">
          <span class="row-title">${escapeHtml(d.name)}${d.current ? `<span class="tag">Dieses Gerät</span>` : ""}</span>
          <span class="row-sub row-sub-wrap">${account.is_admin ? `${escapeHtml(d.username || "")} · ` : ""}zuletzt aktiv ${formatDateTime(d.last_used_at)}</span>
        </span>
        ${d.current ? "" : `<button type="button" class="btn btn-danger-plain btn-sm" data-action="revoke-device" data-id="${escapeHtml(d.id)}">Abmelden</button>`}
      </div>`).join("") : `<div class="row"><span class="row-sub">Noch keine Geräte mit Benutzeranmeldung.</span></div>`;

    if (account.is_admin) await loadUsers(account);
  } catch (err) {
    devicesBox.innerHTML = `<div class="row"><span class="row-sub row-sub-wrap">Konnte nicht geladen werden: ${escapeHtml(err.message)}</span></div>`;
  }
}

async function loadUsers(account) {
  const box = document.getElementById("users-list");
  if (!box) return;
  const users = await apiFetch("/api/users");
  box.innerHTML = users.length ? users.map(u => {
    const self = account.type === "user" && account.user_id === u.id;
    return `<div class="row account-row">
      <span class="row-main">
        <span class="row-title">${escapeHtml(u.username)}${self ? `<span class="tag">Du</span>` : ""}</span>
        <span class="row-sub">${u.is_admin ? "Administrator" : "Benutzer"}${u.active ? "" : " · deaktiviert"}</span>
      </span>
      <div class="row-actions">
        <button type="button" class="btn btn-tinted btn-sm" data-action="user-reset-password" data-id="${u.id}" data-name="${escapeHtml(u.username)}">Passwort setzen</button>
        <button type="button" class="btn btn-tinted btn-sm" data-action="user-toggle-admin" data-id="${u.id}" data-admin="${u.is_admin ? 1 : 0}">${u.is_admin ? "Admin entziehen" : "Zum Admin machen"}</button>
        <button type="button" class="btn btn-tinted btn-sm" data-action="user-toggle-active" data-id="${u.id}" data-active="${u.active ? 1 : 0}">${u.active ? "Deaktivieren" : "Aktivieren"}</button>
        <button type="button" class="btn btn-danger-plain btn-sm" data-action="user-delete" data-id="${u.id}" data-name="${escapeHtml(u.username)}">Löschen</button>
      </div>
    </div>`;
  }).join("") : `<div class="row"><span class="row-sub">Noch keine Benutzer angelegt.</span></div>`;
}

function bindAccountSection() {
  loadAccountSection();

  document.getElementById("password-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const result = document.getElementById("password-result");
    const raw = readFormData(form);
    if (raw.new_password !== raw.repeat_password) { result.textContent = "Die neuen Passwörter stimmen nicht überein."; return; }
    try {
      const data = await apiFetch("/api/auth/password", { method: "PUT", body: { current_password: raw.current_password, new_password: raw.new_password } });
      form.reset();
      result.textContent = `Passwort geändert.${data.signed_out_devices ? ` ${data.signed_out_devices} andere(s) Gerät(e) abgemeldet.` : ""}`;
      loadAccountSection();
    } catch (err) { result.textContent = err.message; }
  });

  document.getElementById("user-add-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const result = document.getElementById("user-add-result");
    const raw = readFormData(form);
    try {
      const user = await apiFetch("/api/users", { method: "POST", body: { username: raw.username.trim(), password: raw.password, is_admin: !!raw.is_admin } });
      form.reset();
      result.textContent = "";
      toast(`„${user.username}“ angelegt`);
      loadAccountSection();
    } catch (err) { result.textContent = err.message; }
  });

  document.getElementById("account-card")?.closest("main")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const id = btn.dataset.id;
    try {
      switch (btn.dataset.action) {
        case "revoke-device":
          if (!confirm("Dieses Gerät abmelden?")) return;
          await apiFetch(`/api/auth/devices/${id}`, { method: "DELETE" });
          break;
        case "user-reset-password": {
          const pw = prompt(`Neues Passwort für „${btn.dataset.name}“ (mindestens 10 Zeichen).\nAlle Geräte dieses Benutzers werden abgemeldet.`);
          if (!pw) return;
          await apiFetch(`/api/users/${id}`, { method: "PUT", body: { password: pw } });
          toast("Passwort gesetzt");
          break;
        }
        case "user-toggle-admin":
          await apiFetch(`/api/users/${id}`, { method: "PUT", body: { is_admin: btn.dataset.admin !== "1" } });
          break;
        case "user-toggle-active":
          if (btn.dataset.active === "1" && !confirm("Benutzer deaktivieren? Alle seine Geräte werden abgemeldet.")) return;
          await apiFetch(`/api/users/${id}`, { method: "PUT", body: { active: btn.dataset.active !== "1" } });
          break;
        case "user-delete":
          if (!confirm(`Benutzer „${btn.dataset.name}“ wirklich löschen? Die Fahrzeugdaten bleiben erhalten.`)) return;
          await apiFetch(`/api/users/${id}`, { method: "DELETE" });
          break;
        default:
          return;
      }
      if (!getToken()) { await renderCurrentRoute(); return; }
      await loadAccountSection();
    } catch (err) {
      if (!getToken()) { await renderCurrentRoute(); return; }
      alert(err.message);
    }
  });
}

async function renderSettingsView() {
  const pending = (await idbGetAll("queue")).length;
  const vehicles = (await idbGetAll("vehicles")).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  const lastSync = localStorage.getItem("lastSync");
  const dueSettings = getDueSettings();
  const account = getAccount();
  const chevron = `<span class="row-chevron">${icon("chevron", 18, 2)}</span>`;

  return `${offlineBannerHtml()}
    ${topbarHtml({ backHref: "#/", backLabel: "Fahrzeuge", title: "Einstellungen" })}
    <main class="page">
      <header class="page-header"><h1 class="page-title">Einstellungen</h1></header>

      <div id="settings-message"></div>

      <section class="section">
        <h2 class="section-label section-head">Synchronisierung</h2>
        <div class="group">
          <div class="row kv">
            <span class="kv-label">Server</span>
            <span id="server-status" class="kv-value sync-state" style="justify-content:flex-end"><span class="dot server-status-dot"></span><span class="server-status-text">Prüfe…</span></span>
          </div>
          <div class="row kv"><span class="kv-label">Zuletzt abgeglichen</span><span class="kv-value" id="last-sync-time">${lastSync ? new Date(lastSync).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }) : "Noch nie"}</span></div>
          <div class="row kv"><span class="kv-label">Noch nicht übertragen</span><span class="kv-value">${pending === 0 ? "Nichts" : pending === 1 ? "1 Änderung" : `${pending} Änderungen`}</span></div>
          <button type="button" class="row" id="manual-sync-btn" style="color:var(--accent);font-weight:500">Jetzt abgleichen</button>
        </div>
        <p id="manual-sync-result" class="section-foot inline-result" aria-live="polite"></p>
      </section>

      <section class="section" id="account-card">
        <h2 class="section-label section-head">Konto</h2>
        <div class="group">
          <div class="row"><span class="row-main"><span class="row-sub row-sub-wrap" id="account-info" style="color:var(--text)">${accountInfoHtml(account)}</span></span></div>
          ${account?.type === "user" ? `
          <details class="disclosure">
            <summary>Passwort ändern${icon("chevron", 18, 2)}</summary>
            <form id="password-form" class="disclosure-body">
              <div class="field"><label for="pw-current">Aktuelles Passwort</label><input id="pw-current" type="password" name="current_password" autocomplete="current-password" required></div>
              <div class="field"><label for="pw-new">Neues Passwort</label><input id="pw-new" type="password" name="new_password" autocomplete="new-password" minlength="10" required></div>
              <div class="field"><label for="pw-repeat">Neues Passwort wiederholen</label><input id="pw-repeat" type="password" name="repeat_password" autocomplete="new-password" minlength="10" required></div>
              <p class="field-hint">Mindestens 10 Zeichen. Deine anderen Geräte werden danach abgemeldet.</p>
              <button type="submit" class="btn btn-primary">Passwort ändern</button>
              <p id="password-result" class="inline-result" aria-live="polite"></p>
            </form>
          </details>` : ""}
        </div>
      </section>

      <section class="section">
        <h2 class="section-label section-head">Angemeldete Geräte</h2>
        <div id="devices-list" class="group"><div class="row"><span class="row-sub">Wird geladen…</span></div></div>
      </section>

      <section class="section" id="users-card" ${account?.is_admin ? "" : "hidden"}>
        <h2 class="section-label section-head">Benutzer</h2>
        <div class="group">
          <div id="users-list"><div class="row"><span class="row-sub">Wird geladen…</span></div></div>
          <details class="disclosure">
            <summary>Benutzer hinzufügen${icon("chevron", 18, 2)}</summary>
            <form id="user-add-form" class="disclosure-body">
              <div class="field"><label for="ua-name">Benutzername</label><input id="ua-name" type="text" name="username" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="off" required pattern="[A-Za-z0-9._-]{3,50}"></div>
              <div class="field"><label for="ua-pw">Passwort</label><input id="ua-pw" type="password" name="password" autocomplete="new-password" minlength="10" required></div>
              <label class="switch-row"><span>Administrator</span><span class="switch"><input type="checkbox" name="is_admin"><span class="switch-track"></span></span></label>
              <button type="submit" class="btn btn-primary">Benutzer anlegen</button>
              <p id="user-add-result" class="inline-result" aria-live="polite"></p>
            </form>
          </details>
        </div>
        <p class="section-foot">Alle Benutzer sehen dieselben Fahrzeuge. Administratoren verwalten zusätzlich Benutzer und Geräte.</p>
      </section>

      <section class="section">
        <h2 class="section-label section-head">Vorwarnung</h2>
        <form id="due-settings-form" class="group">
          <div class="disclosure-body" style="padding-top:16px">
            <div class="field-row">
              <div class="field"><label for="due-soon-days">Wartung nach Datum</label><input id="due-soon-days" type="number" inputmode="numeric" min="0" max="365" step="1" name="due_soon_days" value="${dueSettings.due_soon_days}" required><span class="field-hint">Tage vorher</span></div>
              <div class="field"><label for="due-soon-km">Wartung nach km</label><input id="due-soon-km" type="number" inputmode="numeric" min="0" max="100000" step="1" name="due_soon_km" value="${dueSettings.due_soon_km}" required><span class="field-hint">km vorher</span></div>
            </div>
            <div class="field"><label for="due-soon-days-hu">Hauptuntersuchung</label><input id="due-soon-days-hu" type="number" inputmode="numeric" min="0" max="365" step="1" name="due_soon_days_hu" value="${dueSettings.due_soon_days_hu}" required><span class="field-hint">Tage vor Monatsende</span></div>
            <div class="btn-row">
              <button type="button" class="btn btn-tinted" id="due-settings-reset">Standardwerte</button>
              <button type="submit" class="btn btn-primary">Sichern</button>
            </div>
            <p id="due-settings-result" class="inline-result" aria-live="polite"></p>
          </div>
        </form>
        <p class="section-foot">Ab wann ein Termin unter „Anstehend“ erscheint. Gilt für alle Geräte. Standard: ${DUE_SETTING_DEFAULTS.due_soon_days} Tage, ${new Intl.NumberFormat("de-DE").format(DUE_SETTING_DEFAULTS.due_soon_km)} km, HU ${DUE_SETTING_DEFAULTS.due_soon_days_hu} Tage.</p>
      </section>

      <section class="section">
        <h2 class="section-label section-head">Wartungsbericht (PDF)</h2>
        <div class="group">
          <div class="disclosure-body" style="padding-top:16px">
            <div class="field"><label for="pdf-vehicle-select">Fahrzeug</label><select id="pdf-vehicle-select" ${vehicles.length ? "" : "disabled"}>${vehicles.length ? vehicles.map(v => `<option value="${escapeHtml(v.id)}">${escapeHtml(v.name || "Fahrzeug")}</option>`).join("") : `<option value="">Keine Fahrzeuge vorhanden</option>`}</select></div>
            <button type="button" class="btn btn-primary" id="pdf-export-btn" ${vehicles.length ? "" : "disabled"}>PDF erstellen</button>
            <p id="pdf-export-result" class="inline-result" aria-live="polite"></p>
          </div>
        </div>
        <p class="section-foot">Fahrzeugdaten ohne Kosten und die komplette Wartungshistorie, mit angehängten Dokumenten. Ideal für den Verkauf.</p>
      </section>

      <section class="section">
        <h2 class="section-label section-head">Datensicherung</h2>
        <div class="group">
          <button type="button" class="row" id="export-btn"><span class="row-main"><span class="row-title" style="font-weight:500">Backup herunterladen</span></span>${chevron}</button>
          <details class="disclosure" id="import-card" ${account && !account.is_admin ? "hidden" : ""}>
            <summary>Backup einspielen${icon("chevron", 18, 2)}</summary>
            <div class="disclosure-body">
              <div class="field"><label for="import-file">ZIP- oder JSON-Datei</label><input type="file" id="import-file" accept=".zip,.json,application/zip,application/json"></div>
              <label class="switch-row"><span>Vorhandene Daten vorher löschen</span><span class="switch"><input type="checkbox" id="import-clear"><span class="switch-track"></span></span></label>
              <button type="button" class="btn btn-primary" id="import-btn">Einspielen</button>
            </div>
          </details>
        </div>
        <p class="section-foot">Das Backup ist eine ZIP-Datei mit allen Fahrzeugen, Wartungen, Notizen, Fotos und Dokumenten.</p>
      </section>

      <section class="section">
        <div class="group">
          <button type="button" class="row" id="disconnect-btn" style="justify-content:center;color:var(--danger);font-weight:500">Abmelden</button>
        </div>
        <p class="section-foot">Entfernt alle Daten von diesem Gerät. Auf dem Server bleibt alles erhalten.</p>
      </section>
    </main>`;
}

async function updateServerStatus() {
  const status = document.getElementById("server-status");
  if (!status) return;

  const dot = status.querySelector(".server-status-dot");
  const text = status.querySelector(".server-status-text");

  const online = await checkServerConnection();
  if (!document.body.contains(status)) return;

  dot.className = `dot server-status-dot ${online ? "dot-ok" : "dot-overdue"}`;
  text.textContent = online ? "Verbunden" : "Nicht erreichbar";
  text.className = `server-status-text status-text ${online ? "status-ok" : "status-overdue"}`;
}


function setupFilePicker(inputIds, previewId, onFiles) {
  const preview = document.getElementById(previewId);
  if (!preview) return;
  const files = [];
  const render = () => {
    preview.innerHTML = files.length ? files.map(f => `<div class="selected-file">${attachmentIcon({mime_type:f.type})}<span>${escapeHtml(f.name)}</span><small>${formatFileSize(f.size)}</small></div>`).join("") : "";
  };
  for (const id of inputIds) {
    const input = document.getElementById(id);
    if (!input) continue;
    input.addEventListener("change", () => {
      for (const file of Array.from(input.files || [])) files.push(file);
      input.value = "";
      render();
      onFiles(files);
    });
  }
}

async function handleVehiclePhotoFile(file, vehicleId) {
  if (!file) return;
  const vehicle = await idbGetById("vehicles", vehicleId);
  if (!vehicle) return;
  const oldId = vehicle.photo_attachment_id;
  if (oldId) {
    const old = await idbGetById("attachments", oldId);
    if (old) {
      old.is_vehicle_image = false;
      await idbPut("attachments", old);
    }
  }
  await createAttachment(vehicleId, file, { isVehicleImage: true, title: "Fahrzeugfoto" });
}

async function queueFormFiles(files, vehicleId, { serviceId = null, noteId = null } = {}) {
  for (const item of files) {
    const file = item.file || item;
    await createAttachment(vehicleId, file, { serviceId, noteId, isVehicleImage: false, title: item.title ?? null });
  }
}

// ---------- Event-Bindings je View ----------

function readFormData(form) {
  const fd = new FormData(form);
  const data = {};
  for (const [key, value] of fd.entries()) data[key] = value;
  return data;
}

function bindCurrentView(route) {
  if (route.name === "vehicle") bindVehicleDetail();
  if (route.name === "vehicle-add" || route.name === "vehicle-edit") bindVehicleForm();
  if (route.name === "service-add" || route.name === "service-edit") bindServiceForm();
  if (route.name === "note-add" || route.name === "note-edit") bindNoteForm();
  if (route.name === "settings") bindSettings();
}

function bindVehicleDetail() {
  const vehicleId = parseRoute().vehicleId;
  const addVehicleFiles = async (input) => {
    const files = Array.from(input?.files || []);
    if (input) input.value = "";
    if (!files.length) return;
    for (const file of files) {
      await createAttachment(vehicleId, file, { isVehicleImage: false, title: defaultFileTitle(file) });
    }
    toast(files.length === 1 ? "Datei hinzugefügt" : `${files.length} Dateien hinzugefügt`);
  };
  ["vehicle-attachment-camera", "vehicle-attachment-images", "vehicle-attachment-documents"].forEach(id => {
    document.getElementById(id)?.addEventListener("change", e => addVehicleFiles(e.target));
  });
  document.querySelectorAll('[data-action="delete-vehicle"]').forEach(btn => {
    btn.addEventListener("click", async () => {
      if (!confirm("Fahrzeug mit allen Wartungen, Notizen und Dateien löschen? Das lässt sich nicht rückgängig machen.")) return;
      await deleteVehicle(btn.dataset.id);
      location.hash = "#/";
    });
  });
  document.querySelectorAll('[data-action="delete-service"]').forEach(btn => {
    btn.addEventListener("click", async () => {
      if (!confirm("Diese Wartung wirklich löschen?")) return;
      await deleteService(btn.dataset.id);
    });
  });
  document.querySelectorAll('[data-action="delete-note"]').forEach(btn => {
    btn.addEventListener("click", async () => {
      if (!confirm("Diese Notiz wirklich löschen?")) return;
      await deleteNote(btn.dataset.id);
    });
  });
  document.querySelectorAll('[data-action="delete-attachment"]').forEach(btn => {
    btn.addEventListener("click", async () => {
      if (!confirm("Datei wirklich löschen?")) return;
      await deleteAttachment(btn.dataset.id);
    });
  });
  document.querySelectorAll('[data-action="open-attachment"]').forEach(btn => {
    btn.addEventListener("click", () => openAttachment(btn.dataset.id));
  });
  document.querySelectorAll('[data-action="view-image"]').forEach(btn => {
    const open = () => openImageViewer(btn.dataset.id);
    btn.addEventListener("click", open);
    btn.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
  });
}

function bindVehicleForm() {
  const form = document.getElementById("vehicle-form");
  const camera = document.getElementById("vehicle-photo-camera");
  const gallery = document.getElementById("vehicle-photo-gallery");

  const handlePhoto = async (input) => {
    const file = input?.files?.[0];
    if (!file) return;
    input.value = "";
    if (form.dataset.mode === "edit") {
      await handleVehiclePhotoFile(file, form.dataset.id);
      const preview = document.getElementById("vehicle-photo-preview");
      if (preview) preview.innerHTML = `<img src="${URL.createObjectURL(file)}" alt="Fahrzeugfoto">`;
      toast("Foto geändert");
    } else {
      form._pendingVehiclePhoto = file;
      const preview = document.getElementById("vehicle-photo-preview");
      if (preview) preview.innerHTML = `<img src="${URL.createObjectURL(file)}" alt="Fahrzeugbild">`;
    }
  };
  camera?.addEventListener("change", () => handlePhoto(camera));
  gallery?.addEventListener("change", () => handlePhoto(gallery));
  document.getElementById("vehicle-photo-remove")?.addEventListener("click", async () => {
    const vehicle = await idbGetById("vehicles", form.dataset.id);
    if (!vehicle) return;
    const oldId = vehicle.photo_attachment_id;
    if (oldId) {
      const old = await idbGetById("attachments", oldId);
      if (old) { old.is_vehicle_image = false; await idbPut("attachments", old); }
    }
    vehicle.photo_attachment_id = null;
    await idbPut("vehicles", vehicle);
    await enqueue("vehicle", "update", form.dataset.id, { photo_attachment_id: null });
    triggerSync();
    const preview = document.getElementById("vehicle-photo-preview");
    if (preview) preview.innerHTML = icon("car", 34, 1.4);
    document.getElementById("vehicle-photo-remove")?.remove();
    toast("Foto entfernt");
  });

  guardForm(form, {
    label: form.dataset.mode === "edit" ? "diesem Fahrzeug" : "dem neuen Fahrzeug",
    extraDirty: () => !!form._pendingVehiclePhoto
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const raw = readFormData(form);
    if (!!raw.hu_month !== !!raw.hu_year) {
      alert("Für die nächste HU bitte Monat und Jahr wählen oder beides auf „Kein Termin“ lassen.");
      return;
    }
    if (!beginSave(form)) return;
    const fields = {
      name: raw.name, brand: raw.brand || null, model: raw.model || null,
      engine: raw.engine || null, year: numOrNull(raw.year), color: raw.color || null,
      license_plate: raw.license_plate || null, mileage: numOrNull(raw.mileage), fin: raw.fin || null,
      purchase_price: numOrNull(raw.purchase_price), purchase_date: raw.purchase_date || null,
      insurance_amount: numOrNull(raw.insurance_amount), insurance_frequency: raw.insurance_frequency,
      insurance_due_month: numOrNull(raw.insurance_due_month), tax_amount: numOrNull(raw.tax_amount), tax_due_month: numOrNull(raw.tax_due_month),
      hu_due_date: raw.hu_month && raw.hu_year
        ? huEndOfMonth(`${raw.hu_year}-${String(raw.hu_month).padStart(2, "0")}`)
        : null
    };

    if (form.dataset.mode === "edit") {
      await updateVehicle(form.dataset.id, fields);
      finishFormSave(`#/vehicle/${form.dataset.id}`);
    } else {
      const id = await createVehicle(fields);
      if (form._pendingVehiclePhoto) await createAttachment(id, form._pendingVehiclePhoto, { isVehicleImage: true, title: "Fahrzeugfoto" });
      finishFormSave(`#/vehicle/${id}`);
    }
  });
}

function bindServiceForm() {
  const form = document.getElementById("service-form");
  const pendingFiles = [];
  const preview = document.getElementById("service-attachment-preview");
  const addFiles = (input) => {
    for (const file of Array.from(input?.files || [])) pendingFiles.push({ file, title: file.name });
    if (input) input.value = "";
    if (preview) preview.innerHTML = pendingFiles.map((item, i) => `<div class="selected-file">${attachmentIcon({mime_type:item.file.type})}<input type="text" aria-label="Dateititel" data-file-title="${i}" value="${escapeHtml(item.title)}"><small>${formatFileSize(item.file.size)}</small></div>`).join("");
  };
  preview?.addEventListener("input", e => { const i = Number(e.target.dataset.fileTitle); if (Number.isInteger(i) && pendingFiles[i]) pendingFiles[i].title = e.target.value; });
  ["service-camera", "service-images", "service-documents"].forEach(id => document.getElementById(id)?.addEventListener("change", e => addFiles(e.target)));
  bindNextServiceInterval(form);

  guardForm(form, { label: form.dataset.mode === "edit" ? "dieser Wartung" : "der neuen Wartung", extraDirty: () => pendingFiles.length > 0 });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!beginSave(form)) return;
    const btn = form.querySelector('button[type="submit"]');
    const originalText = btn?.textContent || "Speichern";
    if (btn) { btn.disabled = true; btn.textContent = "Speichere…"; }
    try {
      const raw = readFormData(form);
      const fields = {
        date: raw.date,
        mileage: numOrNull(raw.mileage),
        service_type: raw.service_type || null,
        workshop: raw.workshop || null,
        cost: numOrNull(raw.cost),
        notes: raw.notes || null,
        next_service_mileage: numOrNull(raw.next_service_mileage),
        next_service_date: raw.next_service_date || null
      };
      for (const [key] of WORK_ITEMS) fields[key] = form.querySelector(`[name="${key}"]`).checked;

      const vehicleId = form.dataset.vehicleId;
      let serviceId;
      if (form.dataset.mode === "edit") {
        serviceId = form.dataset.id;
        await updateService(serviceId, fields);
      } else {
        serviceId = await createService(vehicleId, fields);
      }
      if (fields.service_type === "TÜV" && fields.next_service_date) {
        const vehicle = await idbGetById("vehicles", vehicleId);
        const huDue = huEndOfMonth(fields.next_service_date);
        if (vehicle && vehicle.hu_due_date !== huDue) {
          await updateVehicle(vehicle.id, { hu_due_date: huDue });
        }
      }
      await queueFormFiles(pendingFiles, vehicleId, { serviceId });
      finishFormSave(`#/vehicle/${vehicleId}`);
      if (navigator.onLine && getToken()) await sync({ rerender: false });
    } catch (err) {
      console.error("Wartung konnte nicht gespeichert werden:", err);
      alert(`Speichern fehlgeschlagen: ${err.message || err}`);
      if (btn) { btn.disabled = false; btn.textContent = originalText; }
      endSaveWithError(form);
    }
  });
}

function bindNextServiceInterval(form) {
  const kmInput = document.getElementById("s-interval-km");
  const yearsInput = document.getElementById("s-interval-years");
  const yearsUnit = document.getElementById("s-years-unit");
  const nextKm = document.getElementById("s-next-mileage");
  const nextDate = document.getElementById("s-next-date");
  const preview = document.getElementById("s-next-preview");
  const dateInput = document.getElementById("s-date");
  const mileageInput = document.getElementById("s-mileage");
  const typeSelect = document.getElementById("s-type");
  if (!kmInput || !yearsInput) return;

  // Bisher gespeicherte Werte, die sich nicht als Abstand darstellen lassen,
  // bleiben erhalten, bis das Feld geändert wird.
  let kmTouched = kmInput.value !== "";
  let yearsTouched = yearsInput.value !== "";
  let vehicleMileage = null;
  let kmInvalid = false, yearsInvalid = false;

  const recompute = () => {
    kmInvalid = yearsInvalid = false;
    const km = parseNumberDe(kmInput.value);
    const years = parseNumberDe(yearsInput.value);
    yearsUnit.textContent = years === 1 ? "Jahr" : "Jahren";

    if (kmTouched) {
      const base = parseNumberDe(mileageInput.value) ?? vehicleMileage;
      if (km === null) nextKm.value = "";
      else if (!(km > 0) || km > 1000000) { kmInvalid = true; nextKm.value = ""; }
      else nextKm.value = base != null ? String(Math.round(base + km)) : "";
    }
    if (yearsTouched) {
      if (years === null) nextDate.value = "";
      else if (!(years > 0) || years > 30) { yearsInvalid = true; nextDate.value = ""; }
      else nextDate.value = dateInput.value ? addMonthsIso(dateInput.value, Math.max(1, Math.round(years * 12))) : "";
    }

    const parts = [];
    if (nextKm.value) parts.push(`bei <strong>${escapeHtml(formatKm(nextKm.value))}</strong>`);
    if (nextDate.value) parts.push(`am <strong>${escapeHtml(formatDateDisplay(nextDate.value))}</strong>`);

    kmInput.closest(".input-unit").classList.toggle("is-invalid", kmInvalid);
    yearsInput.closest(".input-unit").classList.toggle("is-invalid", yearsInvalid);

    if (kmInvalid || yearsInvalid) {
      preview.innerHTML = `<span class="status-overdue">${kmInvalid ? "Bitte eine Kilometerzahl größer 0 eingeben." : "Bitte Jahre zwischen 0,1 und 30 eingeben, z.B. 1 oder 1,5."}</span>`;
    } else if (kmTouched && km > 0 && !nextKm.value) {
      preview.innerHTML = `Trag oben den Kilometerstand ein, dann rechne ich den nächsten Termin aus.`;
    } else if (parts.length) {
      preview.innerHTML = `${icon("next", 16)}<span>Nächster Termin ${parts.join(" oder ")}</span>`;
    } else {
      preview.innerHTML = "";
    }
  };

  kmInput.addEventListener("input", () => { kmTouched = true; recompute(); });
  yearsInput.addEventListener("input", () => { yearsTouched = true; recompute(); });
  kmInput.addEventListener("blur", () => { const n = parseNumberDe(kmInput.value); if (n > 0) kmInput.value = formatNumber(Math.round(n)); });
  [dateInput, mileageInput].forEach(el => el?.addEventListener("input", recompute));

  // Beim Speichern ungültige Abstände nicht still verwerfen.
  form.addEventListener("submit", (e) => {
    recompute();
    if (kmInvalid || yearsInvalid) {
      e.preventDefault();
      e.stopImmediatePropagation();
      (kmInvalid ? kmInput : yearsInput).focus();
    }
  }, true);

  // Vorschlag: Abstand der letzten Wartung derselben Art übernehmen.
  (async () => {
    const vehicle = await idbGetById("vehicles", form.dataset.vehicleId);
    if (vehicle?.mileage != null && vehicle.mileage !== "") vehicleMileage = Number(vehicle.mileage);
    const others = (await idbGetAll("services"))
      .filter(x => idEq(x.vehicle_id, form.dataset.vehicleId) && !idEq(x.id, form.dataset.id))
      .sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    typeSelect?.addEventListener("change", () => {
      if (form.dataset.mode === "edit" || kmInput.value || yearsInput.value) return;
      const last = others.find(x => x.service_type === typeSelect.value && (x.next_service_mileage || x.next_service_date));
      if (!last) return;
      const km = initialIntervalKm(last), years = initialIntervalYears(last);
      if (km) { kmInput.value = km; kmTouched = true; }
      if (years) { yearsInput.value = years; yearsTouched = true; }
      if (km || years) { recompute(); toast(`Abstand wie bei der letzten ${typeSelect.value}`); }
    });
    recompute();
  })();
}

function bindNoteForm() {
  const form = document.getElementById("note-form");
  const pendingFiles = [];
  const preview = document.getElementById("note-attachment-preview");
  const addFiles = (input) => {
    for (const file of Array.from(input?.files || [])) pendingFiles.push({ file, title: file.name });
    if (input) input.value = "";
    if (preview) preview.innerHTML = pendingFiles.map((item, i) => `<div class="selected-file">${attachmentIcon({mime_type:item.file.type})}<input type="text" aria-label="Dateititel" data-file-title="${i}" value="${escapeHtml(item.title)}"><small>${formatFileSize(item.file.size)}</small></div>`).join("");
  };
  preview?.addEventListener("input", e => { const i = Number(e.target.dataset.fileTitle); if (Number.isInteger(i) && pendingFiles[i]) pendingFiles[i].title = e.target.value; });
  ["note-camera", "note-images", "note-documents"].forEach(id => document.getElementById(id)?.addEventListener("change", e => addFiles(e.target)));

  guardForm(form, { label: form.dataset.mode === "edit" ? "dieser Notiz" : "der neuen Notiz", extraDirty: () => pendingFiles.length > 0 });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!beginSave(form)) return;
    const btn = form.querySelector('button[type="submit"]');
    const originalText = btn?.textContent || "Speichern";
    if (btn) { btn.disabled = true; btn.textContent = "Speichere…"; }
    try {
      const raw = readFormData(form);
      const fields = { title: raw.title || null, content: raw.content || null };
      const vehicleId = form.dataset.vehicleId;
      let noteId;
      if (form.dataset.mode === "edit") {
        noteId = form.dataset.id;
        await updateNote(noteId, fields);
      } else {
        noteId = await createNote(vehicleId, fields);
      }
      await queueFormFiles(pendingFiles, vehicleId, { noteId });
      finishFormSave(`#/vehicle/${vehicleId}`);
      if (navigator.onLine && getToken()) await sync({ rerender: false });
    } catch (err) {
      console.error("Notiz konnte nicht gespeichert werden:", err);
      alert(`Speichern fehlgeschlagen: ${err.message || err}`);
      if (btn) { btn.disabled = false; btn.textContent = originalText; }
      endSaveWithError(form);
    }
  });
}

function bindSettings() {
  const msgBox = document.getElementById("settings-message");
  bindAccountSection();

  updateServerStatus();

  if (window.serverStatusTimer) {
    clearInterval(window.serverStatusTimer);
  }

  window.serverStatusTimer = setInterval(() => {
    updateServerStatus();
  }, 10000);

  const dueForm = document.getElementById("due-settings-form");
  const dueResult = document.getElementById("due-settings-result");
  dueForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const raw = readFormData(dueForm);
    const settings = {};
    for (const key of Object.keys(DUE_SETTING_DEFAULTS)) {
      const value = Number(raw[key]);
      const [min, max] = DUE_SETTING_LIMITS[key];
      if (!Number.isInteger(value) || value < min || value > max) {
        if (dueResult) dueResult.textContent = `Bitte ganze Zahlen zwischen ${min} und ${max} eingeben.`;
        return;
      }
      settings[key] = value;
    }
    const status = await saveDueSettings(settings);
    if (dueResult) {
      dueResult.textContent = status === "ok" ? "" : "Auf diesem Gerät gesichert. Wird übertragen, sobald wieder Verbindung besteht.";
      if (status === "ok") toast("Vorwarnung gesichert");
    }
  });
  document.getElementById("due-settings-reset")?.addEventListener("click", () => {
    for (const [key, value] of Object.entries(DUE_SETTING_DEFAULTS)) {
      const input = dueForm?.querySelector(`[name="${key}"]`);
      if (input) input.value = value;
    }
    dueForm?.requestSubmit();
  });

  document.getElementById("pdf-export-btn")?.addEventListener("click", async (event) => {
    const btn = event.currentTarget;
    const vehicleSelect = document.getElementById("pdf-vehicle-select");
    const result = document.getElementById("pdf-export-result");
    const vehicleId = vehicleSelect?.value;
    const vehicleName = vehicleSelect?.selectedOptions?.[0]?.textContent || "Fahrzeug";
    if (!vehicleId) return;
    btn.disabled = true;
    btn.textContent = "Wird erstellt…";
    if (result) result.textContent = "";
    try {
      const response = await fetch(`/api/vehicles/${encodeURIComponent(vehicleId)}/export.pdf`, { headers: { "Authorization": `Bearer ${getToken()}` } });
      if (!response.ok) {
        let message = "PDF-Export fehlgeschlagen.";
        try { const data = await response.json(); message = data.error || message; } catch (_) {}
        throw new Error(message);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const safeName = vehicleName.replace(/[^a-z0-9_-]+/gi, "_").replace(/^_+|_+$/g, "") || "Fahrzeug";
      link.href = url;
      link.download = `${safeName}_Wartungsbericht.pdf`;
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("Bericht heruntergeladen");
    } catch (err) {
      if (result) result.textContent = `PDF-Export fehlgeschlagen: ${err.message || err}`;
    } finally {
      btn.disabled = false;
      btn.textContent = "PDF erstellen";
    }
  });

  document.getElementById("manual-sync-btn").addEventListener("click", async () => {
    const btn = document.getElementById("manual-sync-btn");
    const result = document.getElementById("manual-sync-result");
    if (result) result.textContent = "";
    if (btn) btn.textContent = "Gleiche ab…";
    if (btn) btn.disabled = true;
    try {
      const status = await sync({ rerender: true, manual: true });
      if (result) result.textContent = status === "skipped" ? "Nicht abgeglichen: Du bist offline." : "";
      if (status !== "skipped") toast("Alles abgeglichen");
    } catch (err) {
      if (result) result.textContent = `Abgleich fehlgeschlagen: ${err.message || err}`;
    } finally {
      const fresh = document.getElementById("manual-sync-btn");
      if (fresh) { fresh.disabled = false; fresh.textContent = "Jetzt abgleichen"; }
    }
  });

  document.getElementById("export-btn").addEventListener("click", async () => {
    const btn = document.getElementById("export-btn");
    try {
      if (btn) { btn.disabled = true; }
      const res = await fetch("/api/backup/export", {
        headers: { "Authorization": `Bearer ${getToken()}` }
      });
      if (!res.ok) {
        let detail = "Export fehlgeschlagen";
        try { const data = await res.json(); detail = data.error || detail; } catch (_) {}
        throw new Error(detail);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ServicePlan_Backup_${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("Backup heruntergeladen");
    } catch (err) {
      msgBox.innerHTML = `<div class="message error">${escapeHtml(err.message)}</div>`;
    } finally {
      if (btn) { btn.disabled = false; }
    }
  });

  document.getElementById("import-btn").addEventListener("click", async () => {
    const fileInput = document.getElementById("import-file");
    const file = fileInput.files[0];
    const btn = document.getElementById("import-btn");
    if (!file) {
      msgBox.innerHTML = `<div class="message error">Bitte zuerst eine ZIP- oder JSON-Backup-Datei auswählen.</div>`;
      return;
    }
    try {
      if (btn) { btn.disabled = true; btn.textContent = "Wird eingespielt…"; }
      const form = new FormData();
      form.append("file", file, file.name);
      form.append("clear_existing", document.getElementById("import-clear").checked ? "true" : "false");
      const res = await fetch("/api/backup/import", {
        method: "POST",
        headers: { "Authorization": `Bearer ${getToken()}` },
        body: form
      });
      const text = await res.text();
      let result;
      try { result = text ? JSON.parse(text) : {}; } catch (_) { result = { error: text || "Import fehlgeschlagen" }; }
      if (!res.ok) throw new Error(result.error || "Import fehlgeschlagen");
      msgBox.innerHTML = `<div class="message success">Import erfolgreich: ${result.vehicle_count || 0} Fahrzeuge, ${result.service_count || 0} Wartungen, ${result.note_count || 0} Notizen, ${result.attachment_count || 0} Dateien.</div>`;
      await sync();
    } catch (err) {
      msgBox.innerHTML = `<div class="message error">Import fehlgeschlagen: ${escapeHtml(err.message)}</div>`;
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Einspielen"; }
    }
  });

  document.getElementById("disconnect-btn").addEventListener("click", async () => {
    const pendingCount = (await idbGetAll("queue")).length;
    const warning = pendingCount
      ? `Achtung: ${pendingCount} Änderung(en) wurden noch nicht an den Server übertragen und gehen verloren.\n\n`
      : "";
    if (!confirm(`${warning}Wirklich abmelden? Alle lokalen Daten auf diesem Gerät werden gelöscht.`)) return;
    // Geräte-Schlüssel auf dem Server ungültig machen (wenn erreichbar).
    if (getAccount()?.type === "user" && navigator.onLine) {
      try { await apiFetch("/api/auth/logout", { method: "POST" }); } catch (_) { /* trotzdem lokal abmelden */ }
    }
    await idbClear("attachments");
    try { await idbClear("attachmentBlobs"); } catch (_) {}
    localStorage.removeItem("account");
    await idbClear("vehicles");
    await idbClear("services");
    await idbClear("notes");
    await idbClear("queue");
    localStorage.removeItem("apiToken");
    localStorage.removeItem("lastSync");
    localStorage.removeItem("dueSettings");
    location.hash = "#/";
    await renderCurrentRoute();
  });
}

// ---------- Start ----------

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/service-worker.js").catch(err => console.warn("SW-Registrierung fehlgeschlagen:", err));
  });
}

(async function init() {
  await renderCurrentRoute();

  if (getToken() && navigator.onLine) {
    sync().catch(err => {
      console.warn("Initialer Sync nicht möglich:", err);
    });
  }
})();
