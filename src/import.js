"use strict";
// Lectura y conversión del atlas PNG. El servicio de búsqueda es opcional.
function encodeRawLayerToBase64(l) {
  return btoa(String.fromCharCode(...l.data));
}
function splitImport(img, w, h, kind = h === 32 ? "classic" : model) {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  let ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, 64, 64);
  ctx.drawImage(img, 0, 0);
  let d = ctx.getImageData(0, 0, 64, 64).data;
  if (h === 32) {
    const copy = new Uint8ClampedArray(d);
    const copyFace = (a, b, swapX = false) => {
      for (let iy = 0; iy < b.h; iy++)
        for (let ix = 0; ix < b.w; ix++) {
          let sx = a.x + (swapX ? a.w - 1 - ix : ix),
            sy = a.y + iy,
            dx = b.x + ix,
            dy = b.y + iy;
          if (validPixel(dx, dy) && validPixel(sx, sy))
            d.set(
              copy.slice((sy * 64 + sx) * 4, (sy * 64 + sx) * 4 + 4),
              (dy * 64 + dx) * 4,
            );
        }
    };
    for (const [sourceIndex, targetIndex] of [
      [4, 5],
      [2, 3],
    ]) {
      const src = rectsFor(partState(sourceIndex, kind), false),
        dst = rectsFor(partState(targetIndex, kind), false);
      const fmap = [0, 1, 3, 2, 4, 5];
      dst.forEach((r, fi) => copyFace(src[fmap[fi]], r, true));
    }
  }
  const bas = new Uint8ClampedArray(PIXELS * 4),
    ext = new Uint8ClampedArray(PIXELS * 4);
  for (const r of allRects("base", kind))
    for (let y = r.y; y < r.y + r.h; y++)
      for (let x = r.x; x < r.x + r.w; x++) {
        let n = (y * 64 + x) * 4;
        bas.set(d.slice(n, n + 4), n);
      }
  for (const r of allRects("outer", kind))
    for (let y = r.y; y < r.y + r.h; y++)
      for (let x = r.x; x < r.x + r.w; x++) {
        let n = (y * 64 + x) * 4;
        ext.set(d.slice(n, n + 4), n);
      }
  return [
    newLayer("Skin importada", "base", bas),
    newLayer("Capa exterior", "outer", ext),
  ];
}
function importPNG(file) {
  if (!file) return;
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onload = () => {
    URL.revokeObjectURL(url);
    if (img.width !== 64 || ![32, 64].includes(img.height)) {
      notify("El PNG debe medir 64×64 o 64×32");
      return;
    }
    if (
      !confirm(
        "¿Importar esta skin? Reemplazará el proyecto actual; puedes guardarlo antes.",
      )
    )
      return;
    useImage(img, img.height === 32 ? "classic" : model);
    activeLayer = 0;
    selection = null;
    undoStack = [];
    redoStack = [];
    $("projectName").value = file.name.replace(/\.png$/i, "").slice(0, 80);
    updateAll();
    notify(
      img.height === 32
        ? "Skin clásica 64×32 convertida a 64×64"
        : "Skin importada correctamente",
    );
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    notify("No se pudo abrir el PNG");
  };
  img.src = url;
}

let service = null;
function useImage(img, kind) {
  resetAuxiliary();
  model = kind;
  $("modelType").value = model;
  layers = splitImport(img, img.width, img.height);
  savedProjectId = null;
  lastFace = null;
  hover = null;
  outerShown = true;
  outerPreview = "both";
  visibleParts = Array(6).fill(true);
  $("layerPreview").value = outerPreview;
  activeLayer = 0;
  selection = null;
  undoStack = [];
  redoStack = [];
  exploded = false;
  updateToggles();
  rebuildModel();
}
function initImports() {
  const dialog = $("importDialog");
  button("importOpen", () => dialog.showModal());
  button("closeImport", () => dialog.close());
  button("choosePNG", () => {
    dialog.close();
    $("importSkin").click();
  });
  try {
    const cfg = window.SKIN_EDITOR.api.trim();
    if (cfg) {
      const url = new URL(cfg, document.baseURI);
      if (
        url.protocol === "https:" ||
        (url.origin === location.origin && url.protocol === "http:") ||
        (url.protocol === "http:" &&
          ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
      ) {
        if (!url.username && !url.password) service = url;
      }
    }
  } catch {}
  if (!service) {
    $("searchMinecraftSkin").disabled = $("minecraftName").disabled = true;
    $("lookupStatus").textContent =
      "Para buscar por nombre usa el servidor incluido o configura la API en config.js. Puedes importar un PNG aquí mismo.";
  }
}
async function importSkinByName() {
  const name = $("minecraftName").value.trim();
  const action = $("searchMinecraftSkin"),
    label = $("lookupStatus");
  if (!service || action.disabled) return;
  if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) {
    label.textContent = "Escribe un usuario válido de Minecraft Java.";
    return;
  }
  const url = new URL(service);
  url.searchParams.set("name", name);
  const abort = new AbortController(),
    timer = setTimeout(() => abort.abort(), 26000);
  const dialog = $("importDialog");
  const end = () => abort.abort();
  dialog.addEventListener("close", end, { once: true });
  action.disabled = true;
  action.textContent = "Buscando…";
  label.textContent = "";
  try {
    let res;
    try {
      res = await fetch(url, {
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: abort.signal,
      });
    } catch {
      throw Error("No se pudo conectar al servicio. Puedes importar un PNG.");
    }
    if (res.status === 404) throw Error("Jugador no encontrado.");
    if (!res.ok)
      throw Error(
        "El servicio de skins no está disponible (" + res.status + ").",
      );
    const blob = await res.blob();
    if (blob.type !== "image/png" || blob.size > 1048576)
      throw Error("El servicio no devolvió un PNG válido.");
    const bytes = new Uint8Array(await blob.slice(0, 24).arrayBuffer());
    const viewBytes = new DataView(bytes.buffer);
    if (
      bytes.length < 24 ||
      viewBytes.getUint32(0) !== 0x89504e47 ||
      viewBytes.getUint32(16) !== 64 ||
      ![32, 64].includes(viewBytes.getUint32(20))
    )
      throw Error("PNG de skin no válido. Se requiere 64 × 64 o 64 × 32.");
    const kind =
      res.headers.get("X-Minecraft-Model") === "slim" ? "slim" : "classic";
    const obj = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = obj;
      try {
        await img.decode();
      } catch {
        throw Error("El PNG recibido está dañado.");
      }
      if (
        !dialog.open ||
        abort.signal.aborted ||
        !confirm(
          "¿Reemplazar la skin actual por la de " + name + " (" + kind + ")?",
        )
      )
        return;
      useImage(img, kind);
      $("projectName").value = name;
      updateAll();
      dialog.close();
      notify("Skin importada de " + name);
    } finally {
      URL.revokeObjectURL(obj);
    }
  } catch (e) {
    label.textContent = e.message;
  } finally {
    clearTimeout(timer);
    dialog.removeEventListener("close", end);
    action.disabled = false;
    action.textContent = "Buscar skin";
  }
}
