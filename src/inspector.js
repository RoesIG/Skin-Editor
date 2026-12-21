"use strict";
// Paneles de edición, capas y colores.
function updateTool(t) {
  tool = t;
  focusTool(t);
  document
    .querySelectorAll("[data-tool]")
    .forEach((b) => b.classList.toggle("active", b.dataset.tool === tool));
  $("toolName").textContent = TOOL_NAMES[tool];
  $("eyedropOptions").hidden = tool !== "eyedrop";
  $("stageHint").textContent =
    tool === "select" || tool === "lasso"
      ? "Selección: arrastra un área; Ctrl + clic selecciona toda la pieza. Shift + arrastre suma; Ctrl + arrastre resta."
      : tool === "gradient"
        ? "Arrastra para definir la dirección. Usa una selección para limitar el degradado."
        : tool === "eyedrop"
          ? "Haz clic en un píxel para copiar su color sin modificar la skin."
          : tool === "stamp"
            ? "Haz clic en el destino para pegar el diseño copiado (girar/reflejar en el panel)."
            : "Pinta sobre los píxeles resaltados · Clic derecho para girar · Rueda para zoom";
}
function notify(s) {
  const n = $("notice");
  n.textContent = s;
  n.classList.add("show");
  clearTimeout(notify.t);
  notify.t = setTimeout(() => n.classList.remove("show"), 3000);
  $("statusText").textContent = s;
}
function renderLayers() {
  const box = $("layers");
  box.innerHTML = "";
  layers.forEach((l, i) => {
    const el = document.createElement("div");
    el.className = "layer" + (i === activeLayer ? " selected" : "");
    let eye = document.createElement("button");
    setIcon(eye, l.visible ? "eye" : "eye-off");
    eye.title = "Mostrar/ocultar capa";
    eye.setAttribute(
      "aria-label",
      (l.visible ? "Ocultar " : "Mostrar ") + l.name,
    );
    eye.onclick = () => {
      remember();
      l.visible = !l.visible;
      updateAll();
    };
    let title = document.createElement("span");
    title.className = "layer-name";
    title.textContent = l.name;
    title.title = "Doble clic para renombrar";
    title.tabIndex = 0;
    title.setAttribute("role", "button");
    title.onkeydown = (e) => {
      if (e.key === "Enter") title.click();
    };
    title.onclick = () => {
      if (activeLayer === i) return;
      activeLayer = i;
      lastFace = null;
      if (l.target === "outer" && !outerShown) {
        outerShown = true;
        updateToggles();
      }
      updateAll();
    };
    title.ondblclick = () => {
      let name = prompt("Nombre de capa", l.name);
      if (name && name.trim()) {
        l.name = name.trim().slice(0, 64);
        updateAll();
      }
    };
    let type = document.createElement("small");
    type.textContent = l.target === "outer" ? "Ext." : "Base";
    let slider = document.createElement("input");
    slider.type = "range";
    slider.min = "0";
    slider.max = "100";
    slider.title = "Opacidad de capa";
    slider.setAttribute("aria-label", "Opacidad de " + l.name);
    slider.value = Math.round(l.opacity * 100);
    slider.onpointerdown = () => remember();
    slider.oninput = () => {
      l.opacity = slider.value / 100;
      composite();
      queueSave();
    };
    let lock = document.createElement("button");
    setIcon(lock, l.locked ? "lock-keyhole" : "lock-keyhole-open");
    lock.title = "Bloquear/desbloquear";
    lock.setAttribute(
      "aria-label",
      (l.locked ? "Desbloquear " : "Bloquear ") + l.name,
    );
    lock.className = l.locked ? "locked" : "";
    lock.onclick = () => {
      remember();
      l.locked = !l.locked;
      renderLayers();
      queueSave();
    };
    el.append(eye, title, type, slider, lock);
    el.onclick = (e) => {
      if (e.target.closest("button,input,.layer-name")) return;
      activeLayer = i;
      lastFace = null;
      if (l.target === "outer" && !outerShown) {
        outerShown = true;
        updateToggles();
      }
      updateAll();
    };
    // La última capa que se compone se muestra arriba.
    box.prepend(el);
  });
  const row = box.querySelector(".selected");
  if (row && box.clientHeight && box.scrollHeight > box.clientHeight) {
    const delta =
      row.getBoundingClientRect().top - box.getBoundingClientRect().top;
    if (delta < 0) box.scrollTop += delta;
    else if (delta + row.offsetHeight > box.clientHeight)
      box.scrollTop += delta + row.offsetHeight - box.clientHeight;
  }
  $("targetName").textContent =
    layers[activeLayer].target === "outer" ? "Exterior" : "Base";
}
function renderParts() {
  const box = $("partButtons");
  box.innerHTML = "";
  PART_NAMES.forEach((n, i) => {
    const b = document.createElement("button");
    setIcon(b, visibleParts[i] ? "eye" : "eye-off");
    b.append(n);
    b.className = visibleParts[i] ? "" : "off";
    b.onclick = () => {
      remember();
      visibleParts[i] = !visibleParts[i];
      scheduleRender();
      renderParts();
      queueSave();
    };
    box.append(b);
  });
}
function countExteriorPixels() {
  let count = 0;
  for (const l of layers)
    if (l.target === "outer" && l.visible)
      for (let i = 3; i < l.data.length; i += 4)
        if (l.data[i] > 0) {
          count++;
        }
  return count;
}
function setPaintTarget(target) {
  let index = layers.findIndex(
    (l) => l.target === target && l.visible && !l.locked,
  );
  if (index < 0) index = layers.findIndex((l) => l.target === target);
  if (index < 0) {
    remember();
    layers.push(
      newLayer(
        target === "outer" ? "Detalles exteriores" : "Skin base",
        target,
      ),
    );
    index = layers.length - 1;
  }
  activeLayer = index;
  if (target === "outer" && !outerShown) outerShown = true;
  lastFace = null;
  hover = null; // Keep any active area selection when switching paint layer.
  updateToggles();
  updateAll();
  drawCursor();
  notify(
    target === "outer"
      ? "Pintando sobre la segunda capa (ropa y accesorios)"
      : "Pintando sobre la capa base",
  );
}
function updatePaintControls() {
  const target = layers[activeLayer]?.target || "base";
  for (const [id, mode] of [
    ["paintBase", "base"],
    ["paintOuter", "outer"],
  ]) {
    const b = $(id);
    if (!b) continue;
    b.setAttribute("aria-pressed", String(target === mode));
  }
  const hint = $("paintModeHint");
  if (hint)
    hint.textContent =
      target === "outer"
        ? "Editando capa exterior · Elige la zona en 3D o 2D"
        : "Editando capa base · Pulsa «Pintar exterior» para chaquetas y mangas";
}
function updateToggles() {
  $("outerToggle").setAttribute("aria-pressed", String(outerShown));
  setIcon($("outerToggle"), outerShown ? "eye" : "eye-off");
  $("outerToggle").setAttribute(
    "aria-label",
    outerShown ? "Ocultar exterior" : "Mostrar exterior",
  );
  $("outerToggle").title =
    "Solo mostrar u ocultar toda la capa exterior. No cambia dónde pintas.";
  $("explode").setAttribute("aria-pressed", String(exploded));
  setIcon($("explode"), exploded ? "shrink" : "expand");
  $("explode").title = exploded ? "Unir partes" : "Separar partes";
  $("explode").setAttribute("aria-label", $("explode").title);
  updatePaintControls();
}

// Embedded color editor; never opens an operating-system color dialog.
let editingColor = null,
  pickerHSV = { h: 0, s: 1, v: 1 },
  pickerInitial = "#ffffff";
function hsvToRgb(h, s, v) {
  let c = v * s,
    x = c * (1 - Math.abs(((h / 60) % 2) - 1)),
    m = v - c;
  let rgb =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x];
  return rgb.map((k) => Math.round((k + m) * 255));
}
function rgbToHsv([r, g, b]) {
  r /= 255;
  g /= 255;
  b /= 255;
  let max = Math.max(r, g, b),
    min = Math.min(r, g, b),
    d = max - min,
    h = 0;
  if (d) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  return { h: (h + 360) % 360, s: max ? d / max : 0, v: max };
}
function pickerHex() {
  return hexOf(hsvToRgb(pickerHSV.h, pickerHSV.s, pickerHSV.v));
}
function drawPickerArea() {
  const can = $("fxColorArea"),
    ctx = can.getContext("2d"),
    { width: w, height: h } = can,
    base = hsvToRgb(pickerHSV.h, 1, 1),
    data = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let sat = x / (w - 1),
        bright = 1 - y / (h - 1),
        k = (y * w + x) * 4;
      for (let ch = 0; ch < 3; ch++)
        data.data[k + ch] = Math.round(
          ((1 - sat) * 255 + sat * base[ch]) * bright,
        );
      data.data[k + 3] = 255;
    }
  ctx.putImageData(data, 0, 0);
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(
    pickerHSV.s * (w - 1),
    (1 - pickerHSV.v) * (h - 1),
    5,
    0,
    Math.PI * 2,
  );
  ctx.stroke();
  ctx.strokeStyle = "#111";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(
    pickerHSV.s * (w - 1),
    (1 - pickerHSV.v) * (h - 1),
    6,
    0,
    Math.PI * 2,
  );
  ctx.stroke();
  $("fxColorPreview").style.background = pickerHex();
  $("fxPickerHex").value = pickerHex().toUpperCase();
  $("fxHue").value = Math.round(pickerHSV.h);
}
function openFxColor(id) {
  selectPane("paintPanel");
  editingColor = id;
  const value = $(id).value;
  pickerInitial = value;
  pickerHSV = rgbToHsv(rgba(value));
  $("fxColorTitle").textContent =
    id === "foreground"
      ? "Color principal"
      : id === "backgroundColor"
        ? "Color secundario"
        : "Color intermedio";
  $("fxColorPicker").hidden = false;
  drawPickerArea();
  $("fxColorPicker").scrollIntoView({ block: "nearest", behavior: "smooth" });
}
function closeFxColor(accept) {
  if (accept && editingColor) {
    const v = pickerHex();
    $(editingColor).value = v;
    if (editingColor === "foreground") {
      fg = v;
      $("hexColor").value = v.toUpperCase();
      recentColor(v);
    }
    if (editingColor === "backgroundColor") bg = v;
    if (editingColor === "gradientMid") gradientMid = v;
    const swatch = $(editingColor + "Swatch");
    if (swatch) swatch.style.background = v;
    syncColorSwatches();
  }
  editingColor = null;
  $("fxColorPicker").hidden = true;
}
function syncColorSwatches() {
  for (const [id, color] of [
    ["foregroundSwatch", fg],
    ["railForegroundSwatch", fg],
    ["backgroundSwatch", bg],
    ["railBackgroundSwatch", bg],
  ]) {
    const el = $(id);
    if (el) el.style.background = color;
  }
  const hex = $("hexColor");
  if (hex) hex.value = fg.toUpperCase();
}
function setupFxColor() {
  document
    .querySelectorAll("[data-color-for]")
    .forEach((b) => (b.onclick = () => openFxColor(b.dataset.colorFor)));
  button("fxColorCancel", () => closeFxColor(false));
  button("fxColorAccept", () => closeFxColor(true));
  $("fxHue").oninput = (e) => {
    pickerHSV.h = +e.target.value;
    drawPickerArea();
  };
  let down = false;
  const pick = (e) => {
    const r = $("fxColorArea").getBoundingClientRect();
    pickerHSV.s = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    pickerHSV.v = 1 - Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    drawPickerArea();
  };
  $("fxColorArea").addEventListener("pointerdown", (e) => {
    down = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    pick(e);
  });
  $("fxColorArea").addEventListener("pointermove", (e) => {
    if (down) pick(e);
  });
  $("fxColorArea").addEventListener("pointerup", () => (down = false));
  $("fxColorArea").addEventListener("lostpointercapture", () => (down = false));
  $("fxPickerHex").addEventListener("change", (e) => {
    if (/^#[a-f0-9]{6}$/i.test(e.target.value))
      pickerHSV = rgbToHsv(rgba(e.target.value));
    drawPickerArea();
  });
}
function recentColor(col) {
  let arr = [];
  try {
    arr = JSON.parse(localStorage.getItem("skineditor.colors") || "[]");
    if (!Array.isArray(arr)) arr = [];
  } catch (e) {}
  arr = arr.filter((v) => /^#[a-f0-9]{6}$/i.test(v));
  if (col) {
    arr = [col, ...arr.filter((x) => x !== col)].slice(0, 12);
    if (!storageSuspended)
      try {
        localStorage.setItem("skineditor.colors", JSON.stringify(arr));
      } catch (e) {}
  }
  let host = $("recentColors");
  host.innerHTML = "";
  for (const c of arr) {
    let b = document.createElement("button");
    b.style.backgroundColor = c;
    b.title = c;
    b.onclick = () => {
      fg = c;
      $("foreground").value = c;
      syncColorSwatches();
    };
    host.append(b);
  }
}
