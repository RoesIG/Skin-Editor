"use strict";
// El portapapeles conserva cada coordenada local. Las asignaciones se resuelven
// contra el modelo de destino al confirmar, sin interpolar entre islas UV.
let clip11 = null,
  floating = null,
  pixelOwners = new Map(),
  refFocus = false;
const typeLabel = (t) => (t === "outer" ? "Exterior" : "Base");
const writable = (l) => !!l && l.visible && !l.locked;
function resetPixelState() {
  if (floating) {
    floating = null;
    lockForPreview(false);
  }
  if (clip11?.cut) clip11 = null;
  pixelOwners.clear();
  refFocus = false;
}
function updatePixelUI() {
  const show = !!floating || tool === "pixels";
  $("pixelBar").hidden = !show;
  $("stage").classList.toggle("has-pixels", show);
  $("transform").hidden = !floating;
  for (const id of ["pixelClear", "pixelCopy", "pixelCut", "pixelPaste"])
    $(id).hidden = !!floating;
  if (!show) return;
  if (floating) return;
  const n = selection?.reduce((a, b) => a + b, 0) || 0;
  $("pixelTitle").textContent = n ? n + " px" : "Píxeles";
  $("pixelInfoBar").textContent = clip11?.cut
    ? "Corte preparado · Ctrl + V o Esc"
    : n
      ? "Ctrl + clic para alternar"
      : "Ctrl + clic o arrastre";
  $("pixelCopy").disabled =
    $("pixelCut").disabled =
    $("pixelClear").disabled =
      !n;
  $("pixelPaste").disabled = !clip11 && !clipboard;
}
function beginMark(e, p, mode) {
  drag = {
    kind: "mark",
    mode,
    start: p,
    last: p,
    x: e.clientX,
    y: e.clientY,
    anchor: [e.clientX, e.clientY],
    moved: false,
    initial: selection ? selection.slice() : null,
    origOwners: new Map(pixelOwners),
  };
  if (!selection) selection = new Uint8Array(PIXELS);
  const idx = p.y * 64 + p.x;
  selection[idx] = selection[idx] ? 0 : 1;
  if (selection[idx]) pixelOwners.set(idx, layers[activeLayer]);
  else pixelOwners.delete(idx);
  updateSelectionNote();
  render2D();
}
function tracePixels(a, b, picker, add) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  const steps = Math.min(
    4096,
    Math.max(1, Math.ceil(Math.hypot(dx, dy) / 1.5)),
  );
  let last = -1;
  for (let k = 0; k <= steps; k++) {
    const p = picker(a[0] + (dx * k) / steps, a[1] + (dy * k) / steps);
    if (!p?.face) continue;
    const i = p.y * 64 + p.x;
    if (i !== last) add(i);
    last = i;
  }
}
function moveMark(e) {
  if (
    !drag.moved &&
    Math.hypot(e.clientX - drag.anchor[0], e.clientY - drag.anchor[1]) < 2 &&
    point(e)?.x === drag.start.x &&
    point(e)?.y === drag.start.y
  )
    return;
  drag.moved = true;
  tracePixels(
    [drag.x, drag.y],
    [e.clientX, e.clientY],
    drag.mode === "3d"
      ? (x, y) => pickFromClient(x, y)
      : (x, y) => pick2D({ clientX: x, clientY: y }),
    (i) => {
      selection[i] = 1;
      pixelOwners.set(i, layers[activeLayer]);
    },
  );
  drag.x = e.clientX;
  drag.y = e.clientY;
  updateSelectionNote();
  render2D();
}
function endMark(e) {
  moveMark(e);
  if (!selection?.some(Boolean)) selection = null;
  updateSelectionNote();
  render2D();
}
function preferredLayer(t) {
  const current = layers[activeLayer];
  return current?.target === t
    ? current
    : layers.findLast((l) => l.target === t && writable(l));
}
function copyPixels(cut = false, ref = refFocus ? activeRef() : null) {
  if (ref && cut) return notify("La referencia es de solo lectura");
  const mask = ref ? ref.mask : selection,
    kind = ref ? ref.kind : model;
  if (!mask?.some(Boolean))
    return notify("Selecciona los píxeles que quieres copiar");
  const groups = new Map();
  for (let i = 0; i < PIXELS; i++)
    if (mask[i]) {
      const f = layouts[kind].faces[i];
      if (!f) continue;
      const owner = pixelOwners.get(i);
      if (!ref && owner && !layers.includes(owner))
        return notify("La capa original ya no existe. Vuelve a seleccionar.");
      const l = ref
        ? null
        : layers.includes(owner) && owner.target === f.target
          ? owner
          : preferredLayer(f.target);
      if (
        !ref &&
        (!l || !l.visible || !viewAlpha(f.target, f.part) || (cut && l.locked))
      )
        return notify("Revisa la visibilidad y los bloqueos del origen");
      if (ref && !ref.eyes[f.target][f.part])
        return notify("Hay píxeles ocultos en la selección de referencia");
      const key = f.target + ":" + f.part + ":" + f.fi;
      if (!groups.has(key))
        groups.set(key, { f, items: [], minX: 64, minY: 64, maxX: 0, maxY: 0 });
      const group = groups.get(key),
        x = (i % 64) - f.x,
        y = (i >> 6) - f.y;
      group.minX = Math.min(x, group.minX);
      group.minY = Math.min(y, group.minY);
      group.maxX = Math.max(x, group.maxX);
      group.maxY = Math.max(y, group.maxY);
      group.items.push({
        x,
        y,
        i,
        pixel: (ref ? ref.rgba : l.data).slice(i * 4, i * 4 + 4),
        l: cut ? l : null,
      });
    }
  if (!groups.size) return notify("Selección vacía");
  const all = [...groups.values()],
    targets = [...new Set(all.map((g) => g.f.target))];
  clip11 = {
    groups: all,
    cut,
    kind,
    targets,
    ref: !!ref,
    name: ref ? ref.name : $("projectName").value,
    n: all.reduce((v, g) => v + g.items.length, 0),
  };
  clipboard = null;
  updatePasteInfo();
  updatePixelUI();
  notify(
    (cut ? "Corte preparado" : "Copiados " + clip11.n + " px") +
      " · Ctrl + V para colocar",
  );
  return true;
}
function lockForPreview(on) {
  for (const el of document.querySelectorAll(
    ".tool-rail,.inspector,.document-name,#mixOpen,#refOpen,#newSkin,#openProject,#importOpen,#undo,#redo,#refView,#explode,#outerToggle",
  ))
    el.inert = on;
}
function beginPaste() {
  if (floating) return;
  if (!clip11) {
    if (clipboard) {
      updateTool("stamp");
      return;
    }
    return notify("Primero copia una selección");
  }
  cancelGesture();
  refFocus = false;
  const clip = clip11,
    g = clip.groups[0],
    multi = clip.targets.length > 1;
  const select = $("pixelLayer");
  select.replaceChildren();
  if (multi) {
    select.add(new Option("Base y exterior", "-1"));
  } else {
    layers.forEach((l, i) => {
      const opt = new Option(typeLabel(l.target) + " · " + l.name, String(i));
      opt.disabled = !writable(l);
      select.add(opt);
    });
    if (!writable(layers[activeLayer]))
      return notify("Selecciona primero una capa visible y desbloqueada");
    select.value = String(activeLayer);
  }
  const indices = {};
  for (const t of clip.targets) {
    const index = multi ? layers.indexOf(preferredLayer(t)) : activeLayer;
    if (!writable(layers[index]))
      return notify("Falta una capa editable para " + typeLabel(t));
    indices[t] = index;
  }
  const target = layers[indices[g.f.target]].target;
  floating = {
    clip,
    indices,
    target,
    part: g.f.part,
    fi: g.f.fi,
    dx: 0,
    dy: 0,
    turn: 0,
    h: false,
    v: false,
    mask: null,
    valid: false,
  };
  lockForPreview(true);
  updatePixelUI();
  previewPixels();
}
function placePixels(p) {
  const a = floating,
    g = a.clip.groups[0];
  if (a.clip.groups.some((q) => q.f.part !== g.f.part) && p.part !== g.f.part)
    return notify(
      "Selecciona la pieza de origen para mover varias piezas a la vez",
    );
  if (a.clip.groups.some((q) => q.f.fi !== g.f.fi) && p.fi !== g.f.fi)
    return notify(
      "Elige la misma cara de anclaje para mantener todas las caras",
    );
  const dx = p.x - p.face.x - g.minX,
    dy = p.y - p.face.y - g.minY;
  if (a.part === p.part && a.fi === p.fi && a.dx === dx && a.dy === dy) return;
  a.part = p.part;
  a.fi = p.fi;
  a.dx = dx;
  a.dy = dy;
  if (!a.frame)
    a.frame = requestAnimationFrame(() => {
      a.frame = 0;
      if (floating === a) previewPixels();
    });
}
function previewPixels() {
  const a = floating;
  if (!a) return;
  const { clip } = a,
    first = clip.groups[0],
    marked = new Uint8Array(PIXELS);
  const copy = a.next || layers.map((l) => ({ ...l, data: l.data.slice() }));
  if (a.next)
    for (let i = 0; i < layers.length; i++) copy[i].data.set(layers[i].data);
  const positions = [],
    collision = new Set();
  let error = "";
  if (clip.cut)
    for (const g of clip.groups)
      for (const v of g.items) {
        const k = layers.indexOf(v.l);
        if (
          k < 0 ||
          !writable(v.l) ||
          !viewAlpha(g.f.target, g.f.part) ||
          model !== clip.kind ||
          v.pixel.some((val, c) => v.l.data[4 * v.i + c] !== val)
        ) {
          error = "El origen cambió. Cancela y vuelve a cortar.";
          break;
        }
        copy[k].data.fill(0, 4 * v.i, 4 * v.i + 4);
      }
  for (const g of clip.groups) {
    const k = a.indices[g.f.target],
      l = copy[k],
      part = g.f.part === first.f.part ? a.part : g.f.part,
      fi = g.f.fi === first.f.fi ? a.fi : g.f.fi;
    const face = layouts[model][l.target][part * 6 + fi];
    if (!writable(l) || !viewAlpha(l.target, part)) {
      error = "El destino está oculto o bloqueado.";
      break;
    }
    for (const item of g.items) {
      let w = g.maxX - g.minX + 1,
        h = g.maxY - g.minY + 1;
      let x = a.h ? g.maxX - item.x : item.x - g.minX,
        y = a.v ? g.maxY - item.y : item.y - g.minY;
      for (let i = 0; i < a.turn; i++) [x, y, w, h] = [h - 1 - y, x, h, w];
      x += g.minX + a.dx;
      y += g.minY + a.dy;
      if (x < 0 || y < 0 || x >= face.w || y >= face.h) {
        error = "El diseño sale de la cara. Ajusta la posición sin recortar.";
        continue;
      }
      const n = (face.y + y) * 64 + face.x + x;
      if (collision.has(n)) {
        error = "Dos píxeles compartirían el destino.";
        continue;
      }
      collision.add(n);
      marked[n] = 1;
      positions.push([n, k]);
      l.data.set(item.pixel, n * 4);
    }
  }
  a.valid = !error && positions.length === clip.n;
  a.positions = positions;
  a.next = copy;
  a.mask = marked;
  if (!a.buffer) a.buffer = new Uint8ClampedArray(PIXELS * 4);
  a.rgba = a.valid ? rasterLayers(copy, a.buffer) : composed;
  $("pixelTitle").textContent =
    (clip.cut ? "Mover" : "Pegar") + " · " + clip.n + " px";
  $("pixelInfoBar").textContent =
    (clip.ref ? "Referencia" : typeLabel(first.f.target)) +
    " · " +
    PART_NAMES[first.f.part] +
    " → " +
    typeLabel(a.target) +
    " · " +
    PART_NAMES[a.part] +
    " / " +
    FACES[a.fi];
  $("pixelStatus").textContent =
    error ||
    `X ${a.dx} · Y ${a.dy} · ${a.turn * 90}°${a.h ? " · H" : ""}${a.v ? " · V" : ""} · Clic o flechas para mover · Enter / Esc`;
  $("pixelStatus").classList.toggle("warning", !!error);
  $("applyPixels").disabled = !a.valid;
  $("mirrorH").setAttribute("aria-pressed", String(a.h));
  $("mirrorV").setAttribute("aria-pressed", String(a.v));
  uploadView(a.rgba);
  updateSelectionTexture();
}
function finishPaste(apply) {
  const a = floating;
  if (!a) return;
  if (apply) {
    previewPixels();
    if (!a.valid) return;
    remember();
    for (let i = 0; i < layers.length; i++) layers[i].data.set(a.next[i].data);
    activeLayer = a.indices[a.clip.groups[0].f.target];
    selection = null;
    pixelOwners.clear();
    lastFace = null;
  }
  if (a.frame) cancelAnimationFrame(a.frame);
  if (a.clip.cut) clip11 = null;
  floating = null;
  lockForPreview(false);
  hover = null;
  drag = null;
  if (apply) {
    updateAll();
    notify("Aplicados " + a.clip.n + " píxeles");
  } else {
    uploadView(composed);
    updateSelectionNote();
    notify("Pegado cancelado");
  }
  updatePixelUI();
}
function pixelKey(e) {
  const c = e.ctrlKey || e.metaKey,
    k = e.key.toLowerCase();
  if (floating) {
    if (c && k === "s") return false;
    if (e.target.id === "pixelLayer" && k !== "escape" && k !== "enter")
      return true;
    const a = floating;
    if (k === "enter") finishPaste(true);
    else if (k === "escape") finishPaste(false);
    else if (k === "arrowleft") a.dx--;
    else if (k === "arrowright") a.dx++;
    else if (k === "arrowup") a.dy--;
    else if (k === "arrowdown") a.dy++;
    else if (k === "r" && !c) a.turn = (a.turn + 1) % 4;
    else if (k === "h" && !c) a.h = !a.h;
    else if (k === "v" && !c) a.v = !a.v;
    else return true;
    e.preventDefault();
    if (floating) previewPixels();
    return true;
  }
  if (c && ["c", "x", "v"].includes(k)) {
    e.preventDefault();
    if (k === "v") beginPaste();
    else copyPixels(k === "x");
    return true;
  }
  if (k === "escape" && clip11?.cut) {
    clip11 = null;
    updatePixelUI();
    notify("Corte cancelado");
    return true;
  }
  if (k === "escape" && refFocus) {
    clearRefMark();
    return true;
  }
  return false;
}
function bindPixels() {
  button("pixelClear", () => $("clearSelection").click());
  button("pixelCopy", () => copyPixels(false, null));
  button("pixelCut", () => copyPixels(true, null));
  button("pixelPaste", beginPaste);
  button("movePixels", () => {
    if (copyPixels(true, null)) beginPaste();
  });
  $("pixelLayer").onchange = (e) => {
    const a = floating,
      k = +e.target.value;
    if (!a || k < 0) return;
    a.indices[a.clip.targets[0]] = k;
    a.target = layers[k].target;
    e.target.blur();
    previewPixels();
  };
  for (const [id, field] of [
    ["turnPixel", "turn"],
    ["mirrorH", "h"],
    ["mirrorV", "v"],
  ])
    button(id, () => {
      if (!floating) return;
      floating[field] =
        field === "turn" ? (floating.turn + 1) % 4 : !floating[field];
      previewPixels();
    });
  button("cancelPixels", () => finishPaste(false));
  button("applyPixels", () => finishPaste(true));
}
