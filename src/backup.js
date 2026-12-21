"use strict";
// Espacio de datos independiente. Solo la migración inicial lee el prefijo histórico.
const RECENT = "skineditor.colors",
  MIGRATED = "skineditor.legacyChecked.v1";
let storageSuspended = false;
function suspendStorage() {
  storageSuspended = true;
  clearTimeout(saveTimer);
  $("autosaveStatus").textContent =
    "Guardado local protegido. Revisa los datos y descarga tu trabajo en .fxskin.";
}
function validId(id) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,96}$/.test(id);
}
function validateSkin(doc) {
  const reject = () => {
    throw Error("Proyecto .fxskin v1 no válido");
  };
  if (
    !doc ||
    doc.version !== 1 ||
    !Array.isArray(doc.layers) ||
    !doc.layers.length ||
    doc.layers.length > 30 ||
    !["classic", "slim"].includes(doc.model)
  )
    reject();
  if (
    !Number.isInteger(doc.activeLayer) ||
    doc.activeLayer < 0 ||
    doc.activeLayer >= doc.layers.length
  )
    reject();
  if (
    typeof doc.name !== "string" ||
    doc.name.length > 80 ||
    typeof doc.outerShown !== "boolean"
  )
    reject();
  if (
    (doc.outerPreview !== undefined &&
      !["both", "base", "outer", "ghost"].includes(doc.outerPreview)) ||
    (doc.exploded !== undefined && typeof doc.exploded !== "boolean")
  )
    reject();
  if (
    doc.visibleParts !== undefined &&
    (!Array.isArray(doc.visibleParts) ||
      doc.visibleParts.length !== 6 ||
      doc.visibleParts.some((v) => typeof v !== "boolean"))
  )
    reject();
  for (const l of doc.layers) {
    if (
      !l ||
      typeof l.name !== "string" ||
      l.name.length > 512 ||
      typeof l.data !== "string" ||
      l.data.length !== 21848 ||
      !["base", "outer"].includes(l.target) ||
      !Number.isFinite(l.opacity) ||
      l.opacity < 0 ||
      l.opacity > 1 ||
      typeof l.visible !== "boolean" ||
      typeof l.locked !== "boolean"
    )
      reject();
    if (atob(l.data).length !== PIXELS * 4) reject();
  }
  for (const key of ["viewLight", "explodeGap"])
    if (doc[key] !== undefined && !Number.isFinite(doc[key])) reject();
  return doc;
}
// Preparar todas las escrituras y revertir solo las claves tocadas si falla la cuota.
function writeBatch(entries) {
  const undo = [];
  try {
    for (const [key, val] of entries) {
      const old = localStorage.getItem(key);
      localStorage.setItem(key, val);
      undo.push([key, old]);
    }
  } catch (e) {
    for (const [key, value] of undo.reverse()) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
    throw Error(
      "No hay espacio para guardar la copia. Conserva los archivos fuera del navegador.",
    );
  }
}
function readBackup(prefix = "", includeWork = false) {
  const key = (k) =>
    prefix ? k.replace("skineditor.", "fxtools.skin-editor.") : k;
  const raw = localStorage.getItem(key(STORE));
  const index = JSON.parse(localStorage.getItem(key(LIBRARY)) ?? "[]");
  const projects = index.map(({ id, name, time }) => {
    if (!validId(id)) throw Error("Identificador inválido");
    return {
      id,
      name,
      time,
      doc: JSON.parse(localStorage.getItem(key(LIBRARY) + ":" + id)),
    };
  });
  return {
    format: "skin-editor-backup",
    version: 1,
    current: includeWork ? saveData() : JSON.parse(raw),
    projects,
    colors: JSON.parse(localStorage.getItem(key(RECENT)) ?? "[]"),
  };
}
function verifyBackup(data) {
  const error = () => {
    throw Error(
      "Respaldo incompleto o incompatible. No se realizaron cambios.",
    );
  };
  if (
    !data ||
    data.format !== "skin-editor-backup" ||
    data.version !== 1 ||
    !Array.isArray(data.projects) ||
    data.projects.length > 12 ||
    !Array.isArray(data.colors) ||
    data.colors.length > 12 ||
    data.colors.some((c) => typeof c !== "string" || !/^#[a-f0-9]{6}$/i.test(c))
  )
    error();
  if (data.current !== null) validateSkin(data.current);
  const ids = new Set();
  for (const p of data.projects) {
    if (
      !p ||
      !validId(p.id) ||
      ids.has(p.id) ||
      typeof p.name !== "string" ||
      p.name.length > 80 ||
      !Number.isSafeInteger(p.time) ||
      p.time < 0
    )
      error();
    ids.add(p.id);
    validateSkin(p.doc);
  }
  return data;
}
function exportBundle(data, reason = "copia") {
  const filename =
    "SkinEditor-" +
    reason +
    "-" +
    new Date().toISOString().replace(/[:.]/g, "-") +
    ".json";
  download(
    new Blob([JSON.stringify(data)], { type: "application/json" }),
    filename,
  );
}
function copyOriginal() {
  if (localStorage.getItem(MIGRATED)) return;
  const writes = new Map();
  const existing =
    [STORE, LIBRARY, RECENT].some((k) => localStorage.getItem(k) !== null) ||
    Object.keys(localStorage).some((k) => k.startsWith(LIBRARY + ":"));
  if (!existing) {
    const data = verifyBackup(readBackup("fxtools."));
    if (data.current) writes.set(STORE, JSON.stringify(data.current));
    if (data.projects.length) {
      writes.set(
        LIBRARY,
        JSON.stringify(data.projects.map(({ doc, ...meta }) => meta)),
      );
      for (const p of data.projects)
        writes.set(LIBRARY + ":" + p.id, JSON.stringify(p.doc));
    }
    if (data.colors.length) writes.set(RECENT, JSON.stringify(data.colors));
  }
  writes.set(MIGRATED, "1");
  writeBatch(writes);
}
function mergeBackup(data) {
  verifyBackup(data);
  const before = verifyBackup(readBackup("", true));
  const hasWork =
    dirty ||
    localStorage.getItem(STORE) !== null ||
    $("projectName").value !== "Mi skin" ||
    layers.some((l) => l.data.some(Boolean));
  const index = before.projects.map(({ doc, ...meta }) => meta);
  const names = new Set(index.map((p) => p.name.toLowerCase()));
  const writes = new Map();
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  let added = 0,
    renamed = 0;
  function append(p) {
    if (before.projects.some((old) => old.id === p.id && same(old.doc, p.doc)))
      return;
    let id = p.id,
      name = p.name,
      n = 1;
    while (
      !id ||
      index.some((entry) => entry.id === id) ||
      localStorage.getItem(LIBRARY + ":" + id) !== null
    ) {
      id = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    }
    while (names.has(name.toLowerCase()))
      name = p.name.slice(0, 63) + " (copia " + n++ + ")";
    if (name !== p.name) renamed++;
    index.push({ id, name, time: p.time });
    names.add(name.toLowerCase());
    added++;
    writes.set(
      LIBRARY + ":" + id,
      JSON.stringify({ ...p.doc, name: name === p.name ? p.doc.name : name }),
    );
  }
  data.projects.forEach(append);
  const openCurrent = data.current && !hasWork;
  if (openCurrent) writes.set(STORE, JSON.stringify(data.current));
  else if (
    data.current &&
    !same(data.current, before.current) &&
    !data.projects.some((p) => same(p.doc, data.current))
  ) {
    append({
      id: null,
      name: data.current.name || "Skin recuperada",
      time: Date.now(),
      doc: data.current,
    });
  }
  if (index.length > 12)
    throw Error(
      "La mezcla excede los 12 proyectos locales. Conserva el respaldo y prueba en un perfil vacío.",
    );
  const merged = [...new Set([...before.colors, ...data.colors])].slice(0, 12);
  if (
    !confirm(
      "Se añadirán " +
        added +
        " proyectos (" +
        renamed +
        " nombres ajustados). " +
        merged.length +
        " colores recientes. " +
        (openCurrent
          ? "Se abrirá el trabajo importado."
          : "Se conservará el trabajo actual.") +
        " Se descargará una copia previa antes de aplicar los cambios. ¿Continuar?",
    )
  )
    return;
  exportBundle(before, "antes-de-restaurar");
  writes.set(LIBRARY, JSON.stringify(index));
  writes.set(RECENT, JSON.stringify(merged));
  writeBatch(writes);
  if (openCurrent) loadData(data.current);
  recentColor();
  renderSavedProjects();
  $("backupStatus").textContent =
    "Respaldo restaurado. Proyectos añadidos: " + added + ".";
  notify("Respaldo restaurado");
}
function initBackups() {
  try {
    copyOriginal();
    verifyBackup(readBackup());
  } catch {
    suspendStorage();
  }
  button("backupExport", () => {
    try {
      exportBundle(verifyBackup(readBackup("", true)));
      $("backupStatus").textContent = "Copia preparada.";
    } catch {
      $("backupStatus").textContent =
        "No se pudo leer la biblioteca. Descarga el proyecto abierto en .fxskin.";
    }
  });
  button("backupImport", () => $("backupFile").click());
  $("backupFile").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = "";
    try {
      if (storageSuspended)
        throw Error(
          "Usa un perfil con almacenamiento disponible para restaurar la copia.",
        );
      if (file.size > 12 * 1024 * 1024)
        throw Error("El archivo excede los 12 MiB.");
      mergeBackup(JSON.parse(await file.text()));
    } catch (e) {
      $("backupStatus").textContent =
        e instanceof SyntaxError
          ? "JSON no válido. No se realizaron cambios."
          : e.message;
    }
  };
}
