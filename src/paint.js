"use strict";
// Pintura, herramientas, selecciones, transformaciones y lienzo UV.
function getPixel(x, y, source = composed) {
  let n = (y * 64 + x) * 4;
  return source.slice(n, n + 4);
}
// A colour picker samples the actual unlit skin colour, not rendered brightness,
// antialiasing, selection outlines or the coordinate of the editable target.
// The two source modes are deliberately independent of the currently painted layer.
function sampleCompositeTexel(hit) {
  return hit ? Array.from(getPixel(hit.x, hit.y)) : null;
}
function sampleActiveTexel(hit) {
  return hit
    ? Array.from(getPixel(hit.x, hit.y, layers[activeLayer].data))
    : null;
}
function sampleVisible2D(hit) {
  if (!hit || !viewAlpha(hit.face.target, hit.part)) return null;
  const rgba = sampleCompositeTexel(hit);
  return rgba && rgba[3] > 0 ? rgba : null;
}
function pickColor2D(event) {
  const box = atlas.getBoundingClientRect();
  const x = Math.floor(((event.clientX - box.left) * 64) / box.width);
  const y = Math.floor(((event.clientY - box.top) * 64) / box.height);
  if (!validPixel(x, y)) return null;
  // The colour picker may sample the *whole* UV atlas even when editing
  // the other layer, unlike the brush which stays on its chosen target.
  const face = findFace(x, y, "base") || findFace(x, y, "outer");
  return face ? { x, y, part: face.part, fi: face.fi, face } : null;
}
function sampleVisible3D(clientX, clientY) {
  // Ray-cast independently against the base and the slightly expanded exterior.
  // Never sample the exterior where its texel is transparent (or globally hidden).
  const base = pickFromClient(clientX, clientY, "base");
  const outside = outerShown ? pickFromClient(clientX, clientY, "outer") : null;
  const bp = base ? sampleCompositeTexel(base) : null,
    op = outside ? sampleCompositeTexel(outside) : null;
  const baseOk = bp && bp[3] > 0,
    outerOk = op && op[3] > 0;
  if (!baseOk && !outerOk) return null;
  // The distances use the same coordinate space per renderer (NDC or ray units).
  // An opaque base part in front of another part's exterior must stay in front.
  const useOuter =
    outerOk && (!baseOk || outside.depth <= base.depth + 0.00001);
  if (!useOuter) return { ...base, color: bp };
  // Apply the exterior over the corresponding base face (UV regions differ),
  // including partially transparent overlay texels and opacity of work layers.
  const face = outside.face,
    outerX = outside.x - face.x,
    outerY = outside.y - face.y;
  const baseFace = rectsFor(partState(outside.part), false)[outside.fi];
  const baseX =
    baseFace.x +
    Math.min(baseFace.w - 1, Math.floor((outerX * baseFace.w) / face.w));
  const baseY =
    baseFace.y +
    Math.min(baseFace.h - 1, Math.floor((outerY * baseFace.h) / face.h));
  let under = viewAlpha("base", outside.part)
    ? Array.from(getPixel(baseX, baseY))
    : [0, 0, 0, 0];
  // The directly hit base pixel is the best sample when both targets match.
  if (base && base.part === outside.part && base.fi === outside.fi) under = bp;
  return { ...outside, color: compositeOver(under, op) };
}
function eyedropAt(event) {
  const active = layers[activeLayer];
  if (!active) return null;
  if (canvasMode(event) === "2d") {
    const p = eyedropSource === "layer" ? pick2D(event) : pickColor2D(event);
    if (!p) return null;
    const rgba =
      eyedropSource === "layer" ? sampleActiveTexel(p) : sampleVisible2D(p);
    return { ...p, color: rgba && rgba[3] > 0 ? rgba : null };
  }
  if (eyedropSource === "visible")
    return sampleVisible3D(event.clientX, event.clientY);
  const p = pickFromClient(event.clientX, event.clientY, active.target);
  if (!p) return null;
  const rgba = sampleActiveTexel(p);
  return { ...p, color: rgba && rgba[3] > 0 ? rgba : null };
}
function applySample(event) {
  const sample = eyedropAt(event);
  if (!sample || !sample.color) {
    notify(
      eyedropSource === "layer"
        ? "Esta capa no tiene color en ese píxel. Prueba «Color visible»."
        : "Píxel transparente: no hay color para copiar.",
    );
    return false;
  }
  fg = hexOf(sample.color);
  $("foreground").value = fg;
  syncColorSwatches();
  recentColor(fg);
  if ($("pickedColor")) {
    $("pickedColor").style.backgroundColor = fg;
    $("pickedHex").textContent = fg.toUpperCase();
  }
  hover = sample;
  lastFace = sample.face;
  $("pixelInfo").textContent =
    `${sample.x}, ${sample.y} · ${PART_NAMES[sample.part]} · ${sample.face.face}`;
  if (canvasMode(event) === "3d") drawCursor();
  else drawHover2D(sample);
  notify(
    `Color copiado: ${fg.toUpperCase()} · ${eyedropSource === "layer" ? "capa actual" : "color visible"}`,
  );
  return true;
}
function similar(a, b) {
  return Math.max(...a.map((x, i) => Math.abs(x - b[i]))) <= tolerance * 2.55;
}
function compositeOver(dst, src) {
  let sa = src[3] / 255,
    da = dst[3] / 255,
    oa = sa + da * (1 - sa);
  if (!oa) return [0, 0, 0, 0];
  return [
    ...[0, 1, 2].map((i) =>
      Math.round((src[i] * sa + dst[i] * da * (1 - sa)) / oa),
    ),
    Math.round(oa * 255),
  ];
}
function patternColor(x, y) {
  const ax = Math.floor(x / patternScale),
    ay = Math.floor(y / patternScale);
  let alt =
    pattern === "checker"
      ? (ax + ay) % 2
      : pattern === "stripes"
        ? ay % 2
        : pattern === "diagonal"
          ? (ax + ay) % 4 < 2
          : pattern === "fabric"
            ? (x % 4 === 0 && y % 4 === 0) || (x + y) % 7 === 0
            : false;
  return alt ? bg : fg;
}
function gradientColors(t) {
  const start = rgba(bg),
    end = rgba(fg);
  if (!gradientMiddle)
    return start.map((v, i) => Math.round(v * (1 - t) + end[i] * t));
  const m = rgba(gradientMid),
    mid = gradientMiddlePos,
    values =
      t <= mid
        ? [start, m, t / Math.max(0.0001, mid)]
        : [m, end, (t - mid) / Math.max(0.0001, 1 - mid)];
  return values[0].map((v, i) =>
    Math.round(v * (1 - values[2]) + values[1][i] * values[2]),
  );
}
function paintAt(
  x,
  y,
  color = null,
  force = false,
  operation = tool,
  face = null,
) {
  x = Math.round(x);
  y = Math.round(y);
  if (!color) color = rgba(patternColor(x, y), Math.round(opacity * 255));
  if (
    !validPixel(x, y) ||
    !layers[activeLayer] ||
    layers[activeLayer].locked ||
    !layers[activeLayer].visible
  )
    return;
  const f = face || findFace(x, y);
  if (
    !f ||
    !viewAlpha(layers[activeLayer].target, f.part) ||
    (face && !faceFilter(x, y, face))
  )
    return;
  if (selection && !selection[y * 64 + x]) return;
  if (
    drag?.strokePixels &&
    ["brush", "erase", "lighten", "darken"].includes(operation)
  ) {
    const key = y * 64 + x;
    if (drag.strokePixels.has(key)) return;
    drag.strokePixels.add(key);
  }
  const layer = layers[activeLayer];
  let i = (y * 64 + x) * 4,
    old = Array.from(layer.data.slice(i, i + 4));
  if (operation === "erase") layer.data.fill(0, i, i + 4);
  else if (operation === "lighten" || operation === "darken") {
    if (old[3] === 0) {
      const beneath = Array.from(composed.slice(i, i + 4));
      if (beneath[3] === 0) return;
      old = beneath;
    }
    let sign = operation === "lighten" ? 1 : -1;
    const v = Math.max(1, Math.round(strength * 70));
    layer.data.set(
      [
        Math.max(0, Math.min(255, old[0] + sign * v)),
        Math.max(0, Math.min(255, old[1] + sign * v)),
        Math.max(0, Math.min(255, old[2] + sign * v)),
        old[3] || 255,
      ],
      i,
    );
  } else layer.data.set(compositeOver(old, color), i);
}
function mirroredTexel(x, y, face) {
  if (!face) return null;
  const other = [0, 1, 3, 2, 5, 4][face.part],
    fi = face.fi === 2 ? 3 : face.fi === 3 ? 2 : face.fi;
  const rect = rectsFor(
    partState(other),
    layers[activeLayer].target === "outer",
  )[fi];
  const rx = x - face.x,
    ry = y - face.y;
  if (rx < 0 || rx >= face.w || ry < 0 || ry >= face.h) return null;
  const px = fi === 2 || fi === 3 ? rx : face.w - 1 - rx;
  return {
    x: rect.x + Math.min(rect.w - 1, px),
    y: rect.y + ry,
    face: { ...rect, part: other, fi, target: layers[activeLayer].target },
  };
}
function paintBrush(x, y, operation = tool, face = null) {
  let r = brushSize;
  for (let dy = 0; dy < r; dy++)
    for (let dx = 0; dx < r; dx++) {
      const px = x + dx - Math.floor((r - 1) / 2),
        py = y + dy - Math.floor((r - 1) / 2);
      paintAt(px, py, undefined, false, operation, face);
      if (symmetry) {
        const origin = face || findFace(px, py),
          m = mirroredTexel(px, py, origin);
        if (m && (m.x !== px || m.y !== py))
          paintAt(m.x, m.y, undefined, false, operation, m.face);
      }
    }
}
function rasterLine(a, b, cb) {
  let x = a.x,
    y = a.y,
    x1 = b.x,
    y1 = b.y,
    dx = Math.abs(x1 - x),
    dy = Math.abs(y1 - y),
    sx = x < x1 ? 1 : -1,
    sy = y < y1 ? 1 : -1,
    err = dx - dy;
  for (let n = 0; n < 140; n++) {
    cb(x, y);
    if (x === x1 && y === y1) break;
    let e = err * 2;
    if (e > -dy) {
      err -= dy;
      x += sx;
    }
    if (e < dx) {
      err += dx;
      y += sy;
    }
  }
}
function rectLoop(a, b, cb, filled) {
  let x0 = Math.min(a.x, b.x),
    x1 = Math.max(a.x, b.x),
    y0 = Math.min(a.y, b.y),
    y1 = Math.max(a.y, b.y);
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++)
      if (filled || x === x0 || x === x1 || y === y0 || y === y1) cb(x, y);
}
function ellipseLoop(a, b, cb, filled) {
  let x0 = Math.min(a.x, b.x),
    x1 = Math.max(a.x, b.x),
    y0 = Math.min(a.y, b.y),
    y1 = Math.max(a.y, b.y),
    cx = (x0 + x1) / 2,
    cy = (y0 + y1) / 2,
    rx = Math.max(0.5, (x1 - x0 + 1) / 2),
    ry = Math.max(0.5, (y1 - y0 + 1) / 2);
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      let v = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
      if (v <= 1.15 && (filled || v >= 0.55)) cb(x, y);
    }
}
function faceFilter(x, y, face) {
  if (!face) return true;
  return (
    x >= face.x && x < face.x + face.w && y >= face.y && y < face.y + face.h
  );
}
function faceDomain(face) {
  const mask = new Uint8Array(PIXELS);
  if (face)
    for (let y = face.y; y < face.y + face.h; y++)
      for (let x = face.x; x < face.x + face.w; x++) mask[y * 64 + x] = 1;
  return mask;
}
function getDomain(face) {
  return selection ? new Uint8Array(selection) : faceDomain(face);
}
function bucketAt(p, mode = "bucket") {
  const layer = layers[activeLayer];
  let domain = getDomain(p.face),
    ref = Array.from(
      layer.data.slice((p.y * 64 + p.x) * 4, (p.y * 64 + p.x) * 4 + 4),
    );
  if (mode === "replace") {
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 64; x++) {
        let idx = y * 64 + x;
        if (
          domain[idx] &&
          similar(Array.from(layer.data.slice(idx * 4, idx * 4 + 4)), ref)
        )
          paintAt(x, y, null, false, "brush");
      }
    return;
  }
  let seen = new Uint8Array(PIXELS),
    stack = [p.y * 64 + p.x],
    done = 0;
  while (stack.length) {
    let idx = stack.pop();
    if (idx < 0 || idx >= PIXELS || seen[idx] || !domain[idx]) continue;
    seen[idx] = 1;
    let here = Array.from(layer.data.slice(idx * 4, idx * 4 + 4));
    if (!similar(here, ref)) continue;
    let x = idx % 64,
      y = (idx / 64) | 0;
    paintAt(x, y, null, false, "brush");
    done++;
    if (x > 0) stack.push(idx - 1);
    if (x < 63) stack.push(idx + 1);
    if (y > 0) stack.push(idx - 64);
    if (y < 63) stack.push(idx + 64);
    if (done > PIXELS) break;
  }
}
function gradientScreenAt(a, b) {
  if (!selection) return;
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    mag = Math.max(1, dx * dx + dy * dy),
    len = Math.max(1, Math.hypot(dx, dy)),
    cm = cameraMatrix(),
    bounds = glCanvas.getBoundingClientRect(),
    from = rgba(bg),
    to = rgba(fg);
  const startHit = pickFromClient(a[0], a[1]),
    endHit = pickFromClient(b[0], b[1]);
  const centerWorld = startHit ? hitWorld(startHit) : null,
    endWorld = endHit ? hitWorld(endHit) : null;
  const worldRadius =
    centerWorld && endWorld
      ? Math.max(
          0.01,
          Math.hypot(...centerWorld.map((v, k) => v - endWorld[k])),
        )
      : null;
  let changed = 0;
  for (let i = 0; i < 6; i++) {
    if (!viewAlpha(layers[activeLayer].target, i)) continue;
    let box = partState(i),
      faces = softwareCorners(box, layers[activeLayer].target === "outer"),
      rects = rectsFor(box, layers[activeLayer].target === "outer");
    for (let fi = 0; fi < 6; fi++) {
      let r = rects[fi],
        corners = faces[fi];
      for (let yy = 0; yy < r.h; yy++)
        for (let xx = 0; xx < r.w; xx++) {
          let x = r.x + xx,
            y = r.y + yy;
          if (!selection[y * 64 + x]) continue;
          const proj = projectVertex(
            lerpVertex(corners, (xx + 0.5) / r.w, (yy + 0.5) / r.h),
            cm,
          );
          if (!proj) continue;
          const px = bounds.left + (proj.x * bounds.width) / glCanvas.width,
            py = bounds.top + (proj.y * bounds.height) / glCanvas.height;
          const amount =
            gradMode === "radial" && centerWorld && worldRadius
              ? Math.hypot(
                  ...lerpVertex(
                    corners,
                    (xx + 0.5) / r.w,
                    (yy + 0.5) / r.h,
                  ).map((v, k) => v - centerWorld[k]),
                ) / worldRadius
              : gradMode === "radial"
                ? Math.hypot(px - a[0], py - a[1]) / len
                : ((px - a[0]) * dx + (py - a[1]) * dy) / mag;
          let t = Math.max(0, Math.min(1, amount));
          if (gradMode === "dither") {
            const bayer =
              [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5][
                (y % 4) * 4 + (x % 4)
              ] / 16;
            t = t >= bayer ? 1 : 0;
          }
          const colour = gradientColors(t);
          colour[3] =
            gradMode === "transparent"
              ? Math.round(255 * (1 - t) * opacity)
              : Math.round(255 * opacity);
          if (gradMode === "transparent") {
            colour[0] = to[0];
            colour[1] = to[1];
            colour[2] = to[2];
            layers[activeLayer].data.set(colour, (y * 64 + x) * 4);
          } else paintAt(x, y, colour, false, "brush");
          changed++;
        }
    }
  }
  return changed;
}
function gradientAt(a, b, face) {
  const domain = getDomain(face),
    dx = b.x - a.x,
    dy = b.y - a.y,
    mag = Math.max(1, dx * dx + dy * dy);
  let from = rgba(bg),
    to = rgba(fg),
    len = Math.max(1, Math.hypot(dx, dy));
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      const surface = findFace(x, y);
      if (
        !surface ||
        !viewAlpha(surface.target, surface.part) ||
        !domain[y * 64 + x]
      )
        continue;
      if (
        gradMode === "radial" &&
        !selection &&
        Math.hypot(x - a.x, y - a.y) > len
      )
        continue;
      let t =
        gradMode === "radial"
          ? Math.hypot(x - a.x, y - a.y) / len
          : ((x - a.x) * dx + (y - a.y) * dy) / mag;
      t = Math.max(0, Math.min(1, t));
      if (gradMode === "dither") {
        let dither =
          [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5][
            (y % 4) * 4 + (x % 4)
          ] / 16;
        t = t >= dither ? 1 : 0;
      }
      let out = gradientColors(t);
      out[3] =
        gradMode === "transparent"
          ? Math.round(255 * (1 - t) * opacity)
          : Math.round(opacity * 255);
      if (gradMode === "transparent") {
        out[0] = to[0];
        out[1] = to[1];
        out[2] = to[2];
        if (face && !faceFilter(x, y, face)) continue;
        layers[activeLayer].data.set(out, (y * 64 + x) * 4);
      } else paintAt(x, y, out, false, "brush", selection ? null : face);
    }
}
// Screen-space selection traverses any visible face, even across seams and body parts.
function insidePolygon2D(x, y, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i],
      b = points[j];
    if (
      a[1] > y !== b[1] > y &&
      x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]
    )
      inside = !inside;
  }
  return inside;
}
function selectScreen(
  points,
  lasso = false,
  add = false,
  subtract = false,
  restrictedPart = null,
) {
  if (!points.length) return;
  remember();
  const mask =
      selection && (add || subtract)
        ? new Uint8Array(selection)
        : new Uint8Array(PIXELS),
    b = glCanvas.getBoundingClientRect();
  const xs = points.map((t) => t[0]),
    ys = points.map((t) => t[1]),
    minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys);
  // In a screen rectangle selection is based on projected texel centers.
  const camera = cameraMatrix();
  for (let i = 0; i < 6; i++) {
    if (
      !viewAlpha(layers[activeLayer].target, i) ||
      (restrictedPart !== null && restrictedPart !== i)
    )
      continue;
    if (!viewAlpha(layers[activeLayer].target, i)) continue;
    let box = partState(i),
      faces = softwareCorners(box, layers[activeLayer].target === "outer"),
      rects = rectsFor(box, layers[activeLayer].target === "outer");
    for (let fi = 0; fi < 6; fi++) {
      let r = rects[fi],
        corners = faces[fi];
      for (let y = 0; y < r.h; y++)
        for (let x = 0; x < r.w; x++) {
          const world = lerpVertex(corners, (x + 0.5) / r.w, (y + 0.5) / r.h),
            point = projectVertex(world, camera);
          if (!point) continue;
          let cx = b.left + (point.x * b.width) / glCanvas.width,
            cy = b.top + (point.y * b.height) / glCanvas.height;
          if (
            cx < minX ||
            cx > maxX ||
            cy < minY ||
            cy > maxY ||
            (lasso && !insidePolygon2D(cx, cy, points))
          )
            continue;
          const hit = pickFromClient(cx, cy);
          if (!hit || hit.part !== i || hit.fi !== fi) continue;
          mask[(r.y + y) * 64 + r.x + x] = subtract ? 0 : 1;
        }
    }
  }
  selection = mask;
  updateSelectionNote();
  render2D();
  queueSave();
}
function copyActiveSelection() {
  if (tool === "pixels" || refFocus) return copyPixels(false);
  clip11 = null;
  if (!selection) return notify("Primero selecciona un área");
  const indexes = [];
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++)
      if (selection[y * 64 + x])
        indexes.push({
          x,
          y,
          pixel: Array.from(
            layers[activeLayer].data.slice(
              (y * 64 + x) * 4,
              (y * 64 + x) * 4 + 4,
            ),
          ),
        });
  if (!indexes.length) return notify("La selección está vacía");
  let x0 = Math.min(...indexes.map((v) => v.x)),
    y0 = Math.min(...indexes.map((v) => v.y)),
    x1 = Math.max(...indexes.map((v) => v.x)),
    y1 = Math.max(...indexes.map((v) => v.y));
  clipboard = {
    width: x1 - x0 + 1,
    height: y1 - y0 + 1,
    pixels: indexes.map((v) => ({ ...v, x: v.x - x0, y: v.y - y0 })),
  };
  stampFlipX = stampFlipY = false;
  stampRotation = 0;
  remember();
  selection = null;
  updateSelectionNote();
  render2D();
  notify(
    `Copiados ${indexes.length} píxeles. Marca el área de destino (opcional) y pulsa Pegar en…`,
  );
}
function stampPixelPosition(v) {
  let x = stampFlipX ? clipboard.width - 1 - v.x : v.x,
    y = stampFlipY ? clipboard.height - 1 - v.y : v.y,
    width = clipboard.width,
    height = clipboard.height;
  for (let n = 0; n < stampRotation; n++) {
    const t = x;
    x = height - 1 - y;
    y = t;
    [width, height] = [height, width];
  }
  return [x, y];
}
function forStampPixels(p, fn) {
  if (!clipboard || !p || !p.face) return;
  for (const v of clipboard.pixels) {
    const [dx, dy] = stampPixelPosition(v),
      px = p.x + dx,
      py = p.y + dy;
    if (
      !validPixel(px, py) ||
      !faceFilter(px, py, p.face) ||
      (selection && !selection[py * 64 + px]) ||
      v.pixel[3] === 0
    )
      continue;
    fn(px, py, v.pixel);
  }
}
function stampAt(p) {
  if (!clipboard) return;
  const dims =
    stampRotation % 2
      ? [clipboard.height, clipboard.width]
      : [clipboard.width, clipboard.height];
  let changes = 0;
  remember();
  const layer = layers[activeLayer],
    face = p.face;
  forStampPixels(p, (px, py, pixel) => {
    layer.data.set(pixel, (py * 64 + px) * 4);
    changes++;
  });
  afterChange();
  notify(`${changes} píxeles pegados (${dims[0]}×${dims[1]})`);
}

function duplicateToOppositeArm() {
  if (!selection || !selection.some(Boolean))
    return notify("Primero selecciona el diseño de un brazo");
  const target = layers[activeLayer].target,
    l = layers[activeLayer];
  if (l.locked || !l.visible) return notify("Capa bloqueada u oculta");
  const map = new Map();
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++)
      if (selection[y * 64 + x]) {
        const face = findFace(x, y, target);
        if (
          !face ||
          !viewAlpha(target, face.part) ||
          (face.part !== 2 && face.part !== 3)
        )
          continue;
        const flipped = mirroredTexel(x, y, face);
        if (
          !flipped ||
          !viewAlpha(target, flipped.face?.part ?? (face.part === 2 ? 3 : 2))
        )
          continue;
        const colour = Array.from(
          l.data.slice((y * 64 + x) * 4, (y * 64 + x) * 4 + 4),
        );
        if (colour[3] === 0) continue;
        map.set(flipped.y * 64 + flipped.x, colour);
      }
  if (!map.size)
    return notify("La selección no contiene píxeles pintados de brazos");
  if (!confirm(`¿Duplicar ${map.size} píxeles al brazo opuesto?`)) return;
  remember();
  for (const [idx, c] of map) l.data.set(c, idx * 4);
  afterChange();
  notify(`Duplicados ${map.size} píxeles al brazo opuesto`);
}
function updatePasteInfo() {
  const label = $("pasteTransformStatus");
  if (label)
    label.textContent = clipboard
      ? `Diseño ${clipboard.width}×${clipboard.height} · giro ${stampRotation * 90}°${stampFlipX ? " · reflejo H" : ""}${stampFlipY ? " · reflejo V" : ""}`
      : "Primero copia una selección";
}
function selectionFromRect(
  a,
  b,
  add = false,
  subtract = false,
  mode = "2d",
  restrictedPart = null,
) {
  const m =
    (add || subtract) && selection
      ? new Uint8Array(selection)
      : new Uint8Array(PIXELS);
  let x0 = Math.min(a.x, b.x),
    x1 = Math.max(a.x, b.x),
    y0 = Math.min(a.y, b.y),
    y1 = Math.max(a.y, b.y);
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++)
      if (
        validPixel(x, y) &&
        findFace(x, y) &&
        (restrictedPart === null || findFace(x, y).part === restrictedPart) &&
        (!a.face || mode === "2d" || faceFilter(x, y, a.face))
      )
        m[y * 64 + x] = subtract ? 0 : 1;
  selection = m;
  updateSelectionNote();
}
function selectionLasso(
  points,
  add = false,
  subtract = false,
  mode = "2d",
  restrictedPart = null,
) {
  if (points.length < 3) return;
  const m =
    (add || subtract) && selection
      ? new Uint8Array(selection)
      : new Uint8Array(PIXELS);
  let xmin = Math.max(0, Math.min(...points.map((p) => p.x))),
    xmax = Math.min(63, Math.max(...points.map((p) => p.x))),
    ymin = Math.max(0, Math.min(...points.map((p) => p.y))),
    ymax = Math.min(63, Math.max(...points.map((p) => p.y)));
  for (let y = ymin; y <= ymax; y++)
    for (let x = xmin; x <= xmax; x++) {
      let inside = false;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        let a = points[i],
          b = points[j];
        if (
          a.y > y !== b.y > y &&
          x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x
        )
          inside = !inside;
      }
      if (
        inside &&
        findFace(x, y) &&
        (restrictedPart === null || findFace(x, y).part === restrictedPart) &&
        (!points[0].face || mode === "2d" || faceFilter(x, y, points[0].face))
      )
        m[y * 64 + x] = subtract ? 0 : 1;
    }
  selection = m;
  updateSelectionNote();
}
function selectWholePart(part) {
  if (!Number.isInteger(part) || part < 0 || part >= PART_NAMES.length)
    return false;
  remember();
  const mask = new Uint8Array(PIXELS),
    target = layers[activeLayer].target;
  for (const r of rectsFor(partState(part), target === "outer"))
    for (let y = r.y; y < r.y + r.h; y++)
      for (let x = r.x; x < r.x + r.w; x++) mask[y * 64 + x] = 1;
  selection = mask;
  // Remember an actual face of this body part, not the last hover position.
  lastFace = {
    ...rectsFor(partState(part), target === "outer")[0],
    part,
    fi: 0,
    target,
  };
  updateSelectionNote();
  render2D();
  queueSave();
  notify("Seleccionadas todas las caras de " + PART_NAMES[part]);
  return true;
}
function updateSelectionNote() {
  if (!selection || tool !== "pixels") pixelOwners.clear();
  updatePixelUI();
  let n = selection ? selection.reduce((a, b) => a + b, 0) : 0;
  $("selectNote").textContent = n
    ? `${n} píxeles seleccionados. Los efectos quedan limitados a esta área.`
    : "Sin selección. Puedes pintar sobre cualquier cara visible.";
  updateSelectionTexture();
}
function drawSelection2D() {
  const selection = displayMask();
  if (!selection) return;
  const ctx = atlasCtx,
    s = atlas.width / 64;
  ctx.fillStyle = "rgba(75,197,255,.24)";
  for (let i = 0; i < PIXELS; i++)
    if (selection[i]) ctx.fillRect((i % 64) * s, Math.floor(i / 64) * s, s, s);
  ctx.strokeStyle = "#8ce6ff";
  ctx.lineWidth = 1.5;
  for (let i = 0; i < PIXELS; i++)
    if (selection[i]) {
      const x = i % 64,
        y = Math.floor(i / 64);
      if (x === 0 || !selection[i - 1]) {
        ctx.beginPath();
        ctx.moveTo(x * s, y * s);
        ctx.lineTo(x * s, (y + 1) * s);
        ctx.stroke();
      }
      if (x === 63 || !selection[i + 1]) {
        ctx.beginPath();
        ctx.moveTo((x + 1) * s, y * s);
        ctx.lineTo((x + 1) * s, (y + 1) * s);
        ctx.stroke();
      }
      if (y === 0 || !selection[i - 64]) {
        ctx.beginPath();
        ctx.moveTo(x * s, y * s);
        ctx.lineTo((x + 1) * s, y * s);
        ctx.stroke();
      }
      if (y === 63 || !selection[i + 64]) {
        ctx.beginPath();
        ctx.moveTo(x * s, (y + 1) * s);
        ctx.lineTo((x + 1) * s, (y + 1) * s);
        ctx.stroke();
      }
    }
}
function render2D() {
  if (view === "3d") return;
  atlasCtx.clearRect(0, 0, atlas.width, atlas.height);
  atlasCtx.imageSmoothingEnabled = false;
  const s = atlas.width / 64;
  for (const t of ["base", "outer"])
    for (const r of allRects(t)) {
      const alpha = viewAlpha(t, r.part);
      if (!alpha) continue;
      atlasCtx.globalAlpha = alpha;
      atlasCtx.drawImage(
        displayRGBA === composed ? sceneTextureCanvas : overlayCanvas,
        r.x,
        r.y,
        r.w,
        r.h,
        r.x * s,
        r.y * s,
        r.w * s,
        r.h * s,
      );
    }
  atlasCtx.globalAlpha = 1;
  atlasCtx.strokeStyle = "rgba(255,255,255,.18)";
  atlasCtx.lineWidth = 2;
  for (const f of allRects(currentTarget()))
    if (viewAlpha(f.target, f.part))
      atlasCtx.strokeRect(
        f.x * s + 0.5,
        f.y * s + 0.5,
        f.w * s - 0.5,
        f.h * s - 0.5,
      );
  if (grid) {
    atlasCtx.lineWidth = 1;
    atlasCtx.strokeStyle = "rgba(217,165,194,.27)";
    for (let i = 0; i <= 64; i++) {
      atlasCtx.beginPath();
      atlasCtx.moveTo(i * s, 0);
      atlasCtx.lineTo(i * s, atlas.height);
      atlasCtx.moveTo(0, i * s);
      atlasCtx.lineTo(atlas.width, i * s);
      atlasCtx.stroke();
    }
  }
  drawSelection2D();
  if (
    drag &&
    (drag.kind === "select" || drag.kind === "lasso") &&
    drag.mode === "2d"
  ) {
    const points =
      drag.kind === "select"
        ? [
            drag.start,
            { x: drag.last.x, y: drag.start.y },
            drag.last,
            { x: drag.start.x, y: drag.last.y },
          ]
        : drag.points;
    if (points.length > 1) {
      atlasCtx.save();
      atlasCtx.beginPath();
      atlasCtx.moveTo(points[0].x * s, points[0].y * s);
      for (const v of points.slice(1)) atlasCtx.lineTo(v.x * s, v.y * s);
      if (drag.kind === "select") atlasCtx.closePath();
      atlasCtx.setLineDash([6, 4]);
      atlasCtx.strokeStyle = "#89e5ff";
      atlasCtx.fillStyle = "rgba(58,181,241,.12)";
      atlasCtx.lineWidth = 3;
      atlasCtx.stroke();
      if (drag.kind === "select") atlasCtx.fill();
      atlasCtx.restore();
    }
  }
}
