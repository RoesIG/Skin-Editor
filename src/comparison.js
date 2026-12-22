"use strict";
// Las fuentes se decodifican en memoria. No se abre otro documento en el editor.
let sourcePurpose = "mix",
  sourceToken = 0,
  donor = null,
  mixMode = "replace",
  mixSelection = {},
  mixPlan = null;
let mixYaw = -0.32,
  mixPitch = 0.14,
  mixDistance = 52,
  mixFrame = 0;
const refs = [];
let refIndex = -1,
  refFrame = 0,
  refDrag = null;
const activeRef = () => refs[refIndex];
const refShown = () => !!activeRef() && !$("refView").hidden;
const modelLabel = (kind) => (kind === "slim" ? "Slim" : "Classic");
function openSource(purpose) {
  sourceToken++;
  sourcePurpose = purpose;
  $("sourceTitle").textContent =
    purpose === "mix" ? "Elegir donante" : "Añadir referencia";
  $("sourceModel").value = model;
  const list = $("sourceLibrary");
  list.replaceChildren();
  for (const row of savedIndex()) list.add(new Option(row.name, row.id));
  if (!list.length) list.add(new Option("Biblioteca vacía", ""));
  list.disabled = $("sourceUse").disabled = !list.value;
  $("sourceMessage").textContent =
    "Los proyectos conservan su modelo. Los PNG de 64 × 32 usan Classic.";
  $("sourceDialog").showModal();
}
async function readSource(file) {
  const token = ++sourceToken;
  try {
    let source;
    if (file && /\.png$/i.test(file.name)) {
      if (file.size > 2097152) throw Error("PNG de más de 2 MiB");
      const url = URL.createObjectURL(file),
        img = new Image();
      try {
        img.src = url;
        await img.decode();
        if (img.width !== 64 || ![32, 64].includes(img.height))
          throw Error("El PNG debe medir 64 × 64 o 64 × 32.");
        const kind = img.height === 32 ? "classic" : $("sourceModel").value;
        source = {
          name: file.name.replace(/\.png$/i, ""),
          kind,
          rgba: rasterLayers(splitImport(img, 64, img.height, kind)),
        };
      } finally {
        URL.revokeObjectURL(url);
      }
    } else {
      if (file && file.size > 2097152) throw Error("Proyecto de más de 2 MiB");
      const raw = file
        ? await file.text()
        : localStorage.getItem(LIBRARY + ":" + $("sourceLibrary").value);
      const doc = JSON.parse(raw);
      const decoded = decodeLayers(doc);
      source = {
        kind: doc.model,
        name: doc.name || "Sin nombre",
        rgba: rasterLayers(decoded),
      };
    }
    if (token !== sourceToken || !$("sourceDialog").open) return;
    $("sourceDialog").close();
    if (sourcePurpose === "mix") startMix(source);
    else addRef(source);
  } catch (e) {
    $("sourceMessage").textContent =
      "No se pudo leer la skin. Elige un PNG o proyecto válido. " +
      (e instanceof SyntaxError ? "" : e.message);
  }
}
function startMix(source) {
  donor = source;
  mixMode = "replace";
  mixYaw = -0.32;
  mixPitch = 0.14;
  mixDistance = 52;
  $("convertArms").checked = false;
  $("mainCaption").textContent =
    $("projectName").value + " · " + modelLabel(model);
  $("donorCaption").textContent = source.name + " · " + modelLabel(source.kind);
  if (!$("mixDialog").open) $("mixDialog").showModal();
  setMixPieces("clear");
}
function setMixPieces(value) {
  mixSelection = {
    base: Array(6).fill(value === "both" || value === "base"),
    outer: Array(6).fill(value === "both" || value === "outer"),
  };
  refreshMix();
}
// Mapeo por pieza y cara nominal. El muestreo se hace desde el centro del texel
// destino para conservar los laterales de cuatro píxeles en ambos modelos.
function buildMix() {
  const copy = layers.map((l) => ({ ...l, data: l.data.slice() })),
    writes = [],
    destinations = [],
    cleared = new Set();
  const replace = mixMode === "replace";
  let error = "";
  for (const t of types11) {
    if (!mixSelection[t].some(Boolean)) continue;
    const targetLayers = copy.filter((l) => l.target === t && l.visible);
    let dest = targetLayers.at(-1);
    if (!replace || !writable(dest) || dest.opacity !== 1) {
      if (copy.length >= 24)
        return {
          error:
            "No hay espacio para otra capa. Revisa las capas del proyecto.",
          rgba: composed,
        };
      dest = newLayer("Fusión · " + typeLabel(t), t);
      copy.push(dest);
    }
    destinations.push(
      dest.name + (targetLayers.includes(dest) ? "" : " (nueva)"),
    );
    for (const f of layouts[model][t]) {
      if (!mixSelection[t][f.part]) continue;
      const origin = layouts[donor.kind][t][f.part * 6 + f.fi];
      for (let y = 0; y < f.h; y++)
        for (let x = 0; x < f.w; x++) {
          const n = ((f.y + y) * 64 + f.x + x) * 4;
          const u = Math.floor(((x + 0.5) * origin.w) / f.w),
            v = Math.floor(((y + 0.5) * origin.h) / f.h);
          const s = ((origin.y + v) * 64 + origin.x + u) * 4,
            pixel = donor.rgba.subarray(s, s + 4);
          if (replace) {
            for (const l of targetLayers)
              if (
                writable(l) &&
                l !== dest &&
                l.data[n + 3] &&
                pixel[3] < 255
              ) {
                l.data.fill(0, n, n + 4);
                cleared.add(l.name);
              }
            writes.push([n, pixel]);
          }
          if (pixel[3] || replace) dest.data.set(pixel, n);
        }
    }
  }
  const rgba = rasterLayers(copy);
  for (const [n, p] of writes)
    if (p.some((v, j) => v !== rgba[n + j])) {
      error =
        "Una capa bloqueada o de otro tipo impide el reemplazo exacto. Revisa las capas o usa Superponer.";
      break;
    }
  return { copy, rgba, error, destinations, cleared: [...cleared] };
}
function refreshMix() {
  if (!donor) return;
  const n = types11.reduce(
    (v, t) => v + mixSelection[t].filter(Boolean).length,
    0,
  );
  const arms =
    model !== donor.kind &&
    types11.some((t) => mixSelection[t][2] || mixSelection[t][3]);
  $("convertRow").hidden = !arms;
  $("conversion").textContent =
    "Convertir brazos " +
    modelLabel(donor.kind) +
    " → " +
    modelLabel(model) +
    " por cara y píxel más cercano. " +
    (model === "slim"
      ? "En las caras de 4 a 3 px se omite una columna."
      : "Se repite una columna en las caras de 3 a 4 px.");
  partsGrid(
    $("mixMatrix"),
    (t, i) => mixSelection[t][i],
    (t, i) => {
      mixSelection[t][i] = !mixSelection[t][i];
      refreshMix();
    },
    true,
  );
  const replace = mixMode === "replace";
  $("mixReplace").setAttribute("aria-pressed", String(replace));
  $("mixOverlay").setAttribute("aria-pressed", String(!replace));
  $("modeHelp").textContent = replace
    ? "Los huecos transparentes borran el contenido elegido."
    : "Los huecos transparentes conservan la skin principal.";
  mixPlan = buildMix();
  $("outCaption").textContent = n ? n + " de 12 zonas" : "Sin cambios";
  $("mixInfo").textContent =
    mixPlan.error ||
    (!n
      ? "Elige las piezas y capas que quieres transferir."
      : "Destino · " +
        mixPlan.destinations.join(", ") +
        (mixPlan.cleared.length
          ? ". Se borrarán los píxeles necesarios en " +
            mixPlan.cleared.join(", ") +
            " para reproducir la transparencia."
          : ""));
  $("mixInfo").classList.toggle("warning", !!mixPlan.error);
  $("applyMix").disabled =
    !n || !!mixPlan.error || (arms && !$("convertArms").checked);
  queueMix();
}
function queueMix() {
  if (!mixFrame)
    mixFrame = requestAnimationFrame(() => {
      mixFrame = 0;
      renderMix();
    });
}
function renderMix() {
  if (!$("mixDialog").open || !donor) return;
  const cam = {
    yaw: mixYaw,
    pitch: mixPitch,
    zoom: mixDistance,
    target: [0, 16, 0],
    separated: false,
  };
  for (const [id, kind, rgba] of [
    ["mixMain", model, composed],
    ["mixDonor", donor.kind, donor.rgba],
    ["mixResult", model, mixPlan.rgba],
  ]) {
    const canvas = $(id);
    sizeCanvas(canvas);
    const ratio = canvas.height / Math.max(1, canvas.width);
    drawRaster(canvas, {
      kind,
      rgba,
      cam: { ...cam, zoom: cam.zoom * Math.max(1, ratio * 0.52) },
    });
  }
}
function confirmMix() {
  if (!donor) return;
  refreshMix();
  if ($("applyMix").disabled) return;
  if (
    mixPlan.cleared.length &&
    !confirm(
      "¿Borrar también los píxeles señalados en " +
        mixPlan.cleared.join(", ") +
        " para conservar las transparencias?",
    )
  )
    return;
  remember();
  layers = mixPlan.copy;
  selection = null;
  resetPixelState();
  lastFace = null;
  hover = null;
  $("mixDialog").close();
  updateAll();
  notify("Fusión aplicada · Ctrl + Z para deshacer");
}
function sizeCanvas(c) {
  const scale = renderScale(),
    w = Math.max(1, Math.round(c.clientWidth * scale)),
    h = Math.max(1, Math.round(c.clientHeight * scale));
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
}
function addRef(source) {
  refs.push({
    ...source,
    cam: mainCamera(),
    mask: new Uint8Array(PIXELS),
    eyes: { base: Array(6).fill(true), outer: Array(6).fill(true) },
    target: "base",
    uvZoom: 1,
    uvPan: [0, 0],
  });
  refIndex = refs.length - 1;
  showRef(true);
}
function showRef(show) {
  refDrag = null;
  refFocus = false;
  show = show && !!activeRef();
  $("refView").hidden = !show;
  $("refOptions").hidden = true;
  $("refOpen").setAttribute("aria-pressed", String(show));
  $("stage").classList.toggle("comparing", show);
  if (show) {
    const list = $("refList");
    list.replaceChildren(
      ...refs.map((r, i) => new Option(r.name + " · " + modelLabel(r.kind), i)),
    );
    list.value = String(refIndex);
    $("refTarget").value = activeRef().target;
    drawRefEyes();
  }
  resizeGL();
  resizeRef();
  syncFromPrimary();
  scheduleRender();
}
function drawRefEyes() {
  const r = activeRef();
  if (!r) return;
  partsGrid(
    $("refMatrix"),
    (t, i) => r.eyes[t][i],
    (t, i) => {
      r.eyes[t][i] = !r.eyes[t][i];
      drawRefEyes();
      queueRef();
    },
  );
}
function syncFromPrimary() {
  if (!refShown() || !$("refSync").checked) return;
  const r = activeRef();
  r.cam = mainCamera();
  r.uvZoom = uvZoom;
  r.uvPan = [...uvPan];
  queueRef();
}
function syncToPrimary() {
  if (!$("refSync").checked) return;
  const r = activeRef(),
    cam = r.cam;
  yaw = cam.yaw;
  pitch = cam.pitch;
  zoom = cam.zoom;
  cameraTarget = [...cam.target];
  uvZoom = r.uvZoom;
  uvPan = [...r.uvPan];
  updateAtlasTransform();
  scheduleRender();
}
function resizeRef() {
  if (!refShown()) return;
  $("refSpace").dataset.mode = view;
  $("refCanvas").hidden = view === "2d";
  $("refUVFrame").hidden = view === "3d";
  if (view !== "2d") sizeCanvas($("refCanvas"));
  queueRef();
}
function queueRef() {
  if (!refFrame)
    refFrame = requestAnimationFrame(() => {
      refFrame = 0;
      drawRef();
    });
}
function drawRef() {
  if (!refShown()) return;
  const r = activeRef(),
    alpha = (t, i) => (r.eyes[t][i] ? 1 : 0);
  if (view !== "2d")
    drawRaster($("refCanvas"), {
      kind: r.kind,
      rgba: r.rgba,
      cam: r.cam,
      mask: r.mask,
      alpha,
    });
  if (view !== "3d") {
    const c = $("refUV"),
      frame = $("refUVFrame"),
      ctx = c.getContext("2d"),
      d =
        Math.max(30, Math.min(frame.clientWidth, frame.clientHeight) - 18) *
        r.uvZoom;
    c.style.width = c.style.height = d + "px";
    c.style.transform = `translate(calc(-50% + ${r.uvPan[0]}px),calc(-50% + ${r.uvPan[1]}px))`;
    ctx.clearRect(0, 0, 768, 768);
    for (let i = 0; i < PIXELS; i++) {
      const f = layouts[r.kind].faces[i];
      if (!f || !r.eyes[f.target][f.part]) continue;
      const x = (i % 64) * 12,
        y = (i >> 6) * 12,
        n = i * 4;
      if (r.rgba[n + 3]) {
        ctx.fillStyle = `rgba(${r.rgba[n]},${r.rgba[n + 1]},${r.rgba[n + 2]},${r.rgba[n + 3] / 255})`;
        ctx.fillRect(x, y, 12, 12);
      }
      if (r.mask[i]) {
        ctx.fillStyle = "#4bc5ff88";
        ctx.fillRect(x, y, 12, 12);
        ctx.strokeStyle = "#73e5ff";
        ctx.strokeRect(x + 0.5, y + 0.5, 11, 11);
      }
    }
  }
  const count = r.mask.reduce((a, b) => a + b, 0);
  $("refCopy").disabled = $("refClear").disabled = !count;
  $("refHelp").textContent = count
    ? count + " px · Ctrl + C para copiar"
    : "Ctrl + clic para marcar · Arrastra para girar";
}
function pickRef(x, y, uv = false) {
  const r = activeRef(),
    rect = $(uv ? "refUV" : "refCanvas").getBoundingClientRect();
  if (
    !r ||
    x < rect.left ||
    x >= rect.right ||
    y < rect.top ||
    y >= rect.bottom
  )
    return null;
  if (uv) {
    const u = Math.floor(((x - rect.left) * 64) / rect.width),
      v = Math.floor(((y - rect.top) * 64) / rect.height);
    const f = findFace(u, v, r.target, r.kind);
    return f && r.eyes[r.target][f.part]
      ? { x: u, y: v, face: f, part: f.part, fi: f.fi }
      : null;
  }
  const { eye, dir } = worldRay(r.cam, rect, x, y);
  let hit = null;
  for (let i = 0; i < 6; i++) {
    if (!r.eyes[r.target][i]) continue;
    const quads = softwareCorners(
      partState(i, r.kind),
      r.target === "outer",
      r.cam.separated,
      r.cam.gap,
    );
    for (let fi = 0; fi < 6; fi++) {
      const [a, b, , d] = quads[fi];
      const dx = b.map((v, j) => v - a[j]),
        dy = d.map((v, j) => v - a[j]),
        normal = cross(dx, dy);
      const den = dot(dir, normal);
      if (den <= 1e-9) continue;
      const distance =
        dot(
          a.map((v, j) => v - eye[j]),
          normal,
        ) / den;
      if (distance <= 0 || (hit && distance >= hit.distance)) continue;
      const diff = eye.map((v, j) => v + dir[j] * distance - a[j]),
        u = dot(dx, diff) / dot(dx, dx),
        v = dot(dy, diff) / dot(dy, dy);
      if (u < 0 || v < 0 || u >= 1 || v >= 1) continue;
      const f = layouts[r.kind][r.target][i * 6 + fi];
      hit = {
        part: i,
        fi,
        face: f,
        x: f.x + Math.floor(f.w * u),
        y: f.y + Math.floor(f.h * v),
        distance,
      };
    }
  }
  return hit;
}
function clearRefMark() {
  if (activeRef()) {
    activeRef().mask.fill(0);
    queueRef();
  }
}
function bindRefCanvas(canvas, uv) {
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.onpointerdown = (e) => {
    if (!refShown() || refDrag || floating) return;
    e.preventDefault();
    document.activeElement?.blur();
    refFocus = true;
    const r = activeRef();
    const mark =
      e.button === 0 &&
      !spaceDown &&
      (e.ctrlKey || e.metaKey || tool === "pixels");
    const hit = mark ? pickRef(e.clientX, e.clientY, uv) : null;
    if (mark && !hit)
      return notify("Elige la base o el exterior de la referencia");
    refDrag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      mark,
      pan: uv || e.button === 1 || spaceDown,
    };
    canvas.setPointerCapture(e.pointerId);
    if (mark) {
      r.mask[hit.y * 64 + hit.x] ^= 1;
      queueRef();
    }
  };
  canvas.onpointermove = (e) => {
    const d = refDrag;
    if (!d || e.pointerId !== d.id || !e.buttons) return;
    const r = activeRef(),
      dx = e.clientX - d.x,
      dy = e.clientY - d.y,
      cam = r.cam;
    if (d.mark) {
      if (Math.abs(dx) + Math.abs(dy) < 1) return;
      tracePixels(
        [d.x, d.y],
        [e.clientX, e.clientY],
        (x, y) => pickRef(x, y, uv),
        (i) => (r.mask[i] = 1),
      );
    } else if (uv) {
      r.uvPan[0] += dx;
      r.uvPan[1] += dy;
    } else if (d.pan) {
      const { right, up } = cameraAxes(cam),
        unit = (2 * cam.zoom * Math.tan(Math.PI / 8)) / canvas.clientHeight;
      cam.target = cam.target.map(
        (v, i) => v + unit * (-dx * right[i] + dy * up[i]),
      );
    } else {
      cam.yaw -= dx * 0.012;
      cam.pitch = Math.max(-1.46, Math.min(1.46, cam.pitch + dy * 0.012));
    }
    d.x = e.clientX;
    d.y = e.clientY;
    if (!d.mark) syncToPrimary();
    queueRef();
  };
  canvas.onpointerup =
    canvas.onpointercancel =
    canvas.onlostpointercapture =
      (e) => {
        if (refDrag?.id === e.pointerId) refDrag = null;
      };
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const r = activeRef(),
        cam = r.cam,
        d = wheelDelta(e),
        b = canvas.getBoundingClientRect();
      if (uv) {
        const prev = r.uvZoom;
        r.uvZoom = Math.max(0.4, Math.min(16, prev * Math.exp(-d * 0.0012)));
        r.uvPan[0] +=
          (e.clientX - b.left - b.width / 2) * (1 - r.uvZoom / prev);
        r.uvPan[1] +=
          (e.clientY - b.top - b.height / 2) * (1 - r.uvZoom / prev);
      } else {
        const prev = cam.zoom;
        cam.zoom = Math.max(10, Math.min(250, prev * Math.exp(d * 0.0012)));
        const { dir } = worldRay(cam, b, e.clientX, e.clientY),
          { back } = cameraAxes(cam);
        cam.target = cam.target.map(
          (v, i) => v + (prev - cam.zoom) * (dir[i] + back[i]),
        );
      }
      syncToPrimary();
      queueRef();
    },
    { passive: false },
  );
}
function bindComparison() {
  button("mixOpen", () => openSource("mix"));
  button("refOpen", () =>
    activeRef() ? showRef(!refShown()) : openSource("ref"),
  );
  button("refAdd", () => openSource("ref"));
  button("refHide", () => showRef(false));
  button("refRemove", () => {
    refs.splice(refIndex, 1);
    refIndex = Math.min(refIndex, refs.length - 1);
    showRef(refIndex >= 0);
  });
  $("refList").onchange = (e) => {
    refIndex = +e.target.value;
    showRef(true);
    e.target.blur();
  };
  $("refTarget").onchange = (e) => {
    activeRef().target = e.target.value;
    e.target.blur();
    refFocus = true;
    queueRef();
  };
  button("refCopy", () => {
    copyPixels(false, activeRef());
    refFocus = false;
  });
  button("refClear", clearRefMark);
  button("refEyes", () => {
    $("refOptions").hidden = !$("refOptions").hidden;
  });
  button("refDone", () => ($("refOptions").hidden = true));
  $("refSync").onchange = syncFromPrimary;
  bindRefCanvas($("refCanvas"), false);
  bindRefCanvas($("refUV"), true);
  window.addEventListener("blur", () => (refDrag = null));
  new ResizeObserver(resizeRef).observe($("refSpace"));
  button("sourceBrowse", () => $("sourceFile").click());
  $("sourceFile").onchange = (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (file) readSource(file);
  };
  button("sourceUse", () => readSource(null));
  button("closeSource", () => $("sourceDialog").close());
  for (const b of $("mixQuick").children)
    b.onclick = () => setMixPieces(b.dataset.set);
  button("mixChange", () => openSource("mix"));
  $("convertArms").onchange = refreshMix;
  button("mixReplace", () => {
    mixMode = "replace";
    refreshMix();
  });
  button("mixOverlay", () => {
    mixMode = "overlay";
    refreshMix();
  });
  for (const id of ["cancelMix", "closeMix"])
    button(id, () => $("mixDialog").close());
  $("mixDialog").onclose = () => {
    donor = null;
    mixPlan = null;
  };
  button("applyMix", confirmMix);
  for (const c of document.querySelectorAll(".mixModels canvas")) {
    let grip = null;
    c.onpointerdown = (e) => {
      e.preventDefault();
      grip = [e.clientX, e.clientY];
      c.setPointerCapture(e.pointerId);
    };
    c.onpointermove = (e) => {
      if (grip && e.buttons) {
        mixYaw -= (e.clientX - grip[0]) * 0.012;
        mixPitch = Math.max(
          -1.5,
          Math.min(1.5, mixPitch + (e.clientY - grip[1]) * 0.012),
        );
        grip = [e.clientX, e.clientY];
        queueMix();
      }
    };
    c.onlostpointercapture =
      c.onpointerup =
      c.onpointercancel =
        () => (grip = null);
    c.oncontextmenu = (e) => e.preventDefault();
    c.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        mixDistance = Math.max(
          24,
          Math.min(120, mixDistance * Math.exp(wheelDelta(e) * 0.0012)),
        );
        queueMix();
      },
      { passive: false },
    );
  }
  new ResizeObserver(queueMix).observe($("mixDialog"));
}
