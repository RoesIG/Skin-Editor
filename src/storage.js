"use strict";
// Proyectos .fxskin v1, almacenamiento local y exportaciones.
function queueSave() {
  if (storageSuspended) return;
  dirty = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveLocal(true), 1100);
}
function saveData() {
  return {
    version: 1,
    name: $("projectName").value || "Mi skin",
    model,
    outerShown,
    outerPreview,
    exploded,
    explodeGap,
    viewLight,
    layers: layers.map((l) => ({
      ...l,
      data: btoa(String.fromCharCode(...l.data)),
    })),
    activeLayer,
    visibleParts,
    ...(outerParts.some((v, i) => v !== visibleParts[i])
      ? { outerParts: [...outerParts] }
      : {}),
  };
}
function savedIndex() {
  try {
    let a = JSON.parse(localStorage.getItem(LIBRARY) || "[]");
    return Array.isArray(a)
      ? a.filter((v) => v && typeof v.id === "string").slice(0, 20)
      : [];
  } catch (e) {
    return [];
  }
}
function renderSavedProjects() {
  const select = $("savedProjects");
  if (!select) return;
  const index = savedIndex();
  select.replaceChildren(new Option("— Mis proyectos guardados —", ""));
  for (const entry of index) {
    const option = new Option(
      `${entry.name} · ${new Date(entry.time).toLocaleDateString("es-CL")}`,
      entry.id,
    );
    select.append(option);
  }
  select.value = index.some((e) => e.id === savedProjectId)
    ? savedProjectId
    : "";
}
function saveInLibrary(copy = false) {
  try {
    if (storageSuspended)
      return notify(
        "Guarda un archivo .fxskin antes de reparar el almacenamiento",
      );
    let index = savedIndex(),
      id =
        !copy && savedProjectId && index.some((e) => e.id === savedProjectId)
          ? savedProjectId
          : null;
    if (!id && index.length >= 12)
      return notify(
        "Máximo de 12 proyectos locales. Elimina uno o exporta .fxskin",
      );
    if (!id)
      id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const name = $("projectName").value.trim() || "Mi skin";
    index = index.filter((e) => e.id !== id);
    index.unshift({ id, name, time: Date.now() });
    writeBatch(
      new Map([
        [LIBRARY + ":" + id, JSON.stringify(saveData())],
        [LIBRARY, JSON.stringify(index)],
      ]),
    );
    savedProjectId = id;
    renderSavedProjects();
    notify(
      copy
        ? "Copia independiente guardada"
        : "Proyecto guardado en Mis proyectos",
    );
  } catch (e) {
    notify(
      "Sin espacio para más proyectos. Exporta un .fxskin para conservarlo",
    );
  }
}
function openSavedProject() {
  const id = $("savedProjects").value;
  if (!id) return notify("Elige un proyecto guardado");
  if (!confirm("¿Abrir este proyecto y sustituir la skin actual?")) return;
  try {
    const raw = localStorage.getItem(LIBRARY + ":" + id);
    if (!raw) throw Error();
    loadData(JSON.parse(raw));
    savedProjectId = id;
    renderSavedProjects();
    queueSave();
    notify("Proyecto abierto desde Mis proyectos");
  } catch (e) {
    notify("No se pudo recuperar ese proyecto");
  }
}
function deleteSavedProject() {
  if (storageSuspended) return;
  const id = $("savedProjects").value;
  if (!id) return notify("Elige un proyecto guardado");
  if (!confirm("¿Eliminar este proyecto de Mis proyectos?")) return;
  try {
    localStorage.setItem(
      LIBRARY,
      JSON.stringify(savedIndex().filter((e) => e.id !== id)),
    );
    localStorage.removeItem(LIBRARY + ":" + id);
    if (savedProjectId === id) savedProjectId = null;
    renderSavedProjects();
    notify("Proyecto borrado de la biblioteca; la skin abierta sigue intacta");
  } catch (e) {
    notify("No se pudo eliminar ese proyecto");
  }
}
function saveLocal(quiet = false) {
  try {
    if (storageSuspended) throw Error("Protección del respaldo");
    localStorage.setItem(STORE, JSON.stringify(saveData()));
    dirty = false;
    $("autosaveStatus").textContent = "Guardado local actualizado";
    if (!quiet) notify("Proyecto guardado en este navegador");
  } catch (e) {
    $("autosaveStatus").textContent = "El guardado local no está disponible";
    if (!quiet) notify("No se pudo guardar; descarga el proyecto");
  }
}
function decodeLayers(doc) {
  validateSkin(doc);
  const result = doc.layers.map((l) => {
    const raw = atob(l.data);
    if (raw.length !== PIXELS * 4) throw Error("Capa incompatible");
    const data = Uint8ClampedArray.from(raw, (c) => c.charCodeAt(0));
    return {
      ...newLayer(l.name, l.target === "outer" ? "outer" : "base", data),
      visible: l.visible !== false,
      locked: !!l.locked,
      opacity: Math.max(0, Math.min(1, +l.opacity || 0)),
    };
  });
  return result;
}
function loadData(doc) {
  const result = decodeLayers(doc);
  resetAuxiliary();
  savedProjectId = null;
  lastFace = null;
  hover = null;
  clearTimeout(saveTimer);
  dirty = false;
  layers = result;
  activeLayer = Math.min(doc.activeLayer || 0, layers.length - 1);
  model = doc.model === "slim" ? "slim" : "classic";
  $("modelType").value = model;
  $("projectName").value = String(doc.name || "Mi skin").slice(0, 80);
  outerShown = doc.outerShown !== false;
  outerPreview = ["both", "base", "outer", "ghost"].includes(doc.outerPreview)
    ? doc.outerPreview
    : "both";
  $("layerPreview").value = outerPreview;
  exploded = !!doc.exploded;
  explodeGap = doc.explodeGap ?? 5;
  viewLight = doc.viewLight ?? 1;
  visibleParts =
    Array.isArray(doc.visibleParts) && doc.visibleParts.length === 6
      ? doc.visibleParts.map(Boolean)
      : Array(6).fill(true);
  outerParts =
    Array.isArray(doc.outerParts) && doc.outerParts.length === 6
      ? doc.outerParts.map(Boolean)
      : [...visibleParts];
  selection = null;
  undoStack = [];
  redoStack = [];
  $("explodeDistance").value = explodeGap;
  $("explodeVal").textContent = explodeGap;
  $("viewBrightness").value = Math.round(viewLight * 100);
  $("brightnessVal").textContent = `${Math.round(viewLight * 100)}%`;
  updateToggles();
  rebuildModel();
  updateAll(true);
}
function download(blob, name) {
  let url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2500);
}
function fileSafe() {
  return (
    ($("projectName").value || "skin")
      .replace(/[^\wáéíóúñ -]+/gi, "")
      .trim()
      .replace(/ +/g, "_") || "skin"
  );
}
function exportPNG() {
  composite();
  sceneTextureCanvas.toBlob((blob) => {
    if (blob) download(blob, fileSafe() + ".png");
    notify("PNG 64×64 exportado");
  }, "image/png");
}
function projectExport() {
  download(
    new Blob([JSON.stringify(saveData())], { type: "application/json" }),
    fileSafe() + ".fxskin",
  );
  notify("Proyecto editable exportado");
}
