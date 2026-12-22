"use strict";
// Estado del visor. El PNG solo utiliza 'composed'. Las superficies auxiliares son efímeras.
const types11 = ["base", "outer"],
  overlayCanvas = document.createElement("canvas");
overlayCanvas.width = overlayCanvas.height = 64;
const overlayCtx = overlayCanvas.getContext("2d");
let displayRGBA = composed,
  outerParts = Array(6).fill(true);
const prefsKey = "skineditor.viewer.v1";
const prefs = { base: 100, outer: 100, quality: "auto" };
try {
  const data = JSON.parse(localStorage.getItem(prefsKey) || "{}");
  for (const t of types11)
    if (Number.isInteger(data[t]) && data[t] >= 0 && data[t] <= 100)
      prefs[t] = data[t];
  if (["normal", "high"].includes(data.quality)) prefs.quality = data.quality;
} catch {}
function savePrefs() {
  try {
    localStorage.setItem(prefsKey, JSON.stringify(prefs));
  } catch {
    notify("No se pudo guardar la preferencia del visor");
  }
}
function currentTarget() {
  return floating?.target || layers[activeLayer]?.target || "base";
}
function resetAuxiliary() {
  outerParts = Array(6).fill(true);
  resetPixelState();
  clip11 = null;
  clipboard = null;
  refFocus = false;
}
function viewAlpha(t, i) {
  if (t === "outer")
    return outerShown && outerPreview !== "base" && outerParts[i]
      ? (prefs.outer / 100) * (outerPreview === "ghost" ? 0.3 : 1)
      : 0;
  return outerPreview !== "outer" && visibleParts[i] ? prefs.base / 100 : 0;
}
function renderScale() {
  const auto = software ? 1.25 : 1.75;
  return Math.min(
    devicePixelRatio || 1,
    prefs.quality === "normal" ? 1 : prefs.quality === "high" ? 2 : auto,
  );
}
function syncEye() {
  const n = outerParts.filter(Boolean).length;
  const shown =
    outerShown && outerPreview !== "base" && n > 0 && prefs.outer > 0;
  $("outerToggle").setAttribute(
    "aria-pressed",
    shown && n < 6 ? "mixed" : String(shown),
  );
  setIcon($("outerToggle"), shown ? "eye" : "eye-off");
  $("outerToggle").setAttribute(
    "aria-label",
    shown ? "Ocultar exterior" : "Mostrar exterior",
  );
  $("outerToggle").title =
    (shown ? "Ocultar" : "Mostrar") +
    " exterior · " +
    (shown ? n : 0) +
    " de 6 piezas";
}
function partsGrid(el, check, click, boxes = false) {
  el.replaceChildren();
  for (const label of ["Pieza", "Base", "Exterior"]) {
    const h = document.createElement("small");
    h.textContent = label;
    el.append(h);
  }
  PART_NAMES.forEach((name, i) => {
    const label = document.createElement("span");
    label.textContent = name;
    el.append(label);
    for (const t of types11) {
      const on = !!check(t, i),
        b = document.createElement("button");
      b.dataset.part = i;
      b.dataset.type = t;
      b.setAttribute("aria-pressed", String(on));
      b.title = name + " · " + (t === "outer" ? "Exterior" : "Base");
      b.setAttribute("aria-label", b.title);
      if (boxes) {
        b.className = "check";
        b.textContent = on ? "✓" : "";
      } else setIcon(b, on ? "eye" : "eye-off");
      b.onclick = () => {
        click(t, i);
        const next = el.querySelector(`[data-part="${i}"][data-type="${t}"]`);
        next?.focus({ preventScroll: true });
      };
      el.append(b);
    }
  });
}
function syncSliders() {
  for (const t of types11) {
    const el = $(t + "Opacity");
    el.value = prefs[t];
    $(t + "Percent").textContent = prefs[t] + "%";
    el.style.setProperty("--amount", prefs[t] + "%");
  }
}
function renderParts() {
  syncEye();
  syncSliders();
  partsGrid(
    $("partButtons"),
    (t, i) => viewAlpha(t, i) > 0,
    (t, i) => {
      remember();
      const on = !!viewAlpha(t, i);
      const arr = t === "base" ? visibleParts : outerParts;
      if (!on) {
        if (
          outerPreview === (t === "outer" ? "base" : "outer") ||
          (t === "outer" && !outerShown) ||
          prefs[t] === 0
        )
          arr.fill(false);
        if (outerPreview === (t === "outer" ? "base" : "outer"))
          outerPreview = "both";
        if (t === "outer") outerShown = true;
        if (!prefs[t]) {
          prefs[t] = 100;
          savePrefs();
        }
      }
      arr[i] = !on;
      refreshView();
    },
  );
}
function refreshView() {
  hover = null;
  $("layerPreview").value = outerPreview;
  renderParts();
  render2D();
  updateSelectionTexture();
  scheduleRender();
  queueSave();
}
function bindDisplay() {
  for (const t of types11) {
    $(t + "Opacity").oninput = (e) => {
      const prev = prefs[t];
      prefs[t] = +e.target.value;
      syncSliders();
      if (!prev || !prefs[t]) renderParts();
      hover = null;
      updateSelectionTexture();
      render2D();
      savePrefs();
      if (!prefs[t])
        notify("Opacidad al 0 %. Sube el control para volver a pintar.");
    };
  }
  $("quality").value = prefs.quality;
  $("quality").onchange = (e) => {
    prefs.quality = e.target.value;
    savePrefs();
    resizeGL();
    resizeRef();
  };
  for (const [id, mode] of [
    ["showAllParts", "both"],
    ["onlyBase", "base"],
    ["onlyOuter", "outer"],
  ]) {
    button(id, () => {
      remember();
      visibleParts.fill(true);
      outerParts.fill(true);
      outerShown = true;
      outerPreview = mode;
      for (const t of types11) if (!prefs[t]) prefs[t] = 100;
      savePrefs();
      refreshView();
    });
  }
}
function displayMask() {
  const src = floating ? floating.mask : selection;
  if (!src) return null;
  const result = new Uint8Array(PIXELS),
    faces = layouts[model].faces;
  for (let i = 0; i < PIXELS; i++)
    if (src[i] && faces[i] && viewAlpha(faces[i].target, faces[i].part))
      result[i] = 1;
  return result;
}
function mainCamera() {
  return {
    yaw,
    pitch,
    zoom,
    target: [...cameraTarget],
    separated: exploded,
    gap: explodeGap,
  };
}
function cameraAxes(cam) {
  const { yaw: y, pitch: p, zoom: z, target } = cam;
  const back = [
    Math.sin(y) * Math.cos(p),
    Math.sin(p),
    Math.cos(y) * Math.cos(p),
  ];
  const right = [Math.cos(y), 0, -Math.sin(y)];
  return {
    eye: target.map((v, i) => v + z * back[i]),
    back,
    right,
    up: cross(back, right),
  };
}
function worldRay(cam, bounds, cx, cy) {
  const { eye, back, right, up } = cameraAxes(cam);
  const k = (2 * Math.tan(Math.PI / 8)) / bounds.height;
  const u = (cx - bounds.left - bounds.width / 2) * k,
    v = (bounds.top + bounds.height / 2 - cy) * k;
  return { eye, dir: back.map((n, j) => -n + right[j] * u + up[j] * v) };
}
function rayPlaneHit(x, y, hit) {
  const { eye, dir } = worldRay(
    mainCamera(),
    glCanvas.getBoundingClientRect(),
    x,
    y,
  );
  const unit = normalize(dir);
  return eye.map((v, j) => v + unit[j] * hit.depth);
}
// Rasterización de caras planas en centros de píxel. Una sola muestra por cara y píxel,
// acotada a la isla UV. La profundidad inversa permite interpolación en perspectiva.
const frameStores = new WeakMap();
function drawRaster(
  canvas,
  { kind, rgba, cam, alpha = () => 1, guide = null, mask = null, light = 1 },
) {
  const W = canvas.width,
    H = canvas.height,
    ctx = canvas.getContext("2d");
  if (!W || !H) return;
  let cache = frameStores.get(canvas);
  if (!cache || cache.frame.width !== W || cache.frame.height !== H) {
    cache = {
      frame: ctx.createImageData(W, H),
      depth: new Float32Array(W * H),
    };
    frameStores.set(canvas, cache);
  }
  const { frame, depth } = cache,
    d = frame.data;
  d.fill(0);
  depth.fill(0);
  const { eye, back, right, up } = cameraAxes(cam);
  const scale = H / (2 * Math.tan(Math.PI / 8));
  const diff = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const faces = [];
  for (const t of types11)
    for (let i = 0; i < 6; i++) {
      const opacity = alpha(t, i);
      if (!opacity) continue;
      const quads = softwareCorners(
        partState(i, kind),
        t === "outer",
        cam.separated,
        cam.gap,
      );
      for (let j = 0; j < 6; j++) {
        const q = quads[j],
          r = layouts[kind][t][6 * i + j];
        const a = diff(q[0], eye),
          ex = diff(q[1], q[0]),
          ey = diff(q[3], q[0]),
          n = cross(ex, ey);
        if (dot(n, a) <= 0) continue;
        const dist = -dot(back, diff(lerpVertex(q, 0.5, 0.5), eye));
        faces.push({ q, r, opacity, dist, j });
      }
    }
  faces.sort((a, b) => b.dist - a.dist);
  for (const { q, r, opacity, j } of faces) {
    const outer = r.target === "outer",
      show = guide === r.target;
    const brightness = [1, 0.63, 0.77, 0.86, 1.16, 0.53][j] * light;
    const verts = q.map((v, k) => {
      const delta = diff(v, eye),
        z = -dot(delta, back);
      return [
        dot(delta, right),
        dot(delta, up),
        z,
        k === 1 || k === 2 ? r.w : 0,
        k >= 2 ? r.h : 0,
      ];
    });
    const polygon = [];
    for (let k = 0; k < 4; k++) {
      const a = verts[k],
        b = verts[(k + 1) % 4];
      if (a[2] >= 0.1) polygon.push(a);
      if (a[2] >= 0.1 !== b[2] >= 0.1) {
        const f = (0.1 - a[2]) / (b[2] - a[2]);
        polygon.push(a.map((x, l) => x + (b[l] - x) * f));
      }
    }
    if (polygon.length < 3) continue;
    const pts = polygon.map(([x, y, z, u, v]) => [
      W / 2 + (scale * x) / z,
      H / 2 - (scale * y) / z,
      1 / z,
      u / z,
      v / z,
    ]);
    const start = Math.max(
        0,
        Math.ceil(Math.min(...pts.map((a) => a[1])) - 0.5),
      ),
      end = Math.min(H, Math.ceil(Math.max(...pts.map((a) => a[1])) - 0.5));
    const left = [0, 0, 0, 0],
      rightEdge = [0, 0, 0, 0];
    for (let y = start; y < end; y++) {
      let count = 0;
      for (let k = 0; k < pts.length; k++) {
        const a = pts[k],
          b = pts[(k + 1) % pts.length];
        if (a[1] > y + 0.5 === b[1] > y + 0.5) continue;
        const f = (y + 0.5 - a[1]) / (b[1] - a[1]),
          hit = count++ ? rightEdge : left;
        hit[0] = a[0] + (b[0] - a[0]) * f;
        for (let c = 1; c < 4; c++)
          hit[c] = a[c + 1] + (b[c + 1] - a[c + 1]) * f;
      }
      if (count !== 2) continue;
      const l = left[0] < rightEdge[0] ? left : rightEdge,
        h = l === left ? rightEdge : left;
      const x1 = Math.max(0, Math.ceil(l[0] - 0.5)),
        x2 = Math.min(W, Math.ceil(h[0] - 0.5));
      if (x2 <= x1) continue;
      const inv = 1 / (h[0] - l[0]),
        dz = (h[1] - l[1]) * inv,
        du = (h[2] - l[2]) * inv,
        dv = (h[3] - l[3]) * inv;
      let z = l[1] + (x1 + 0.5 - l[0]) * dz,
        u = l[2] + (x1 + 0.5 - l[0]) * du,
        v = l[3] + (x1 + 0.5 - l[0]) * dv;
      for (let x = x1; x < x2; x++, z += dz, u += du, v += dv) {
        const n = y * W + x;
        if (z < depth[n] - 1e-8) continue;
        const fx = u / z,
          fy = v / z,
          ix = Math.min(r.w - 1, Math.max(0, fx | 0)),
          iy = Math.min(r.h - 1, Math.max(0, fy | 0));
        const i = (r.y + iy) * 64 + r.x + ix,
          p = 4 * i,
          selected = mask && mask[i],
          border =
            show &&
            (fx - ix < 0.047 ||
              fx - ix > 0.953 ||
              fy - iy < 0.047 ||
              fy - iy > 0.953);
        let a = (rgba[p + 3] * opacity) / 255,
          red,
          green,
          blue;
        if (!a) {
          if (selected) {
            red = 62;
            green = 207;
            blue = 255;
            a = 0.38;
          } else if (!show || (outer && !border)) continue;
          else if (outer) {
            red = 178;
            green = 166;
            blue = 235;
            a = 0.35 * opacity;
          } else {
            red = border ? 87 : 163 * brightness;
            green = border ? 79 : 156 * brightness;
            blue = border ? 125 : 207 * brightness;
            a = 0.96 * opacity;
          }
        } else {
          const k = brightness * (border ? 0.75 : 1);
          red = rgba[p] * k;
          green = rgba[p + 1] * k;
          blue = rgba[p + 2] * k;
          if (selected) {
            red = red * 0.68 + 20;
            green = green * 0.68 + 66;
            blue = blue * 0.68 + 82;
            a = Math.max(0.36, a);
          }
        }
        depth[n] = z;
        const o = n * 4,
          under = (d[o + 3] * (1 - a)) / 255,
          total = a + under;
        d[o] = (red * a + d[o] * under) / total;
        d[o + 1] = (green * a + d[o + 1] * under) / total;
        d[o + 2] = (blue * a + d[o + 2] * under) / total;
        d[o + 3] = 255 * total;
      }
    }
  }
  ctx.putImageData(frame, 0, 0);
}
