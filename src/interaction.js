"use strict";
// Ratón, lápiz, cámara, gestos y sincronización entre vistas.
function hoverPointer(e) {
  if (floating) return;
  if (drag?.kind === "orbit") return;
  const p = tool === "eyedrop" ? eyedropAt(e) : point(e);
  hover = p;
  if (p && p.face) {
    $("pixelInfo").textContent =
      `${p.x}, ${p.y} · ${PART_NAMES[p.part]} · ${p.face.face}`;
  } else $("pixelInfo").textContent = "—";
  if (canvasMode(e) === "3d") drawCursor();
  else drawHover2D(p);
}
function drawHover2D(p) {
  if (view === "3d") return;
  render2D();
  if (!p) return;
  if (!p.face) return;
  const ctx = atlasCtx,
    scale = atlas.width / 64,
    span = tool === "pixels" ? 1 : brushSize,
    half = Math.floor((span - 1) / 2);
  if (tool === "stamp" && clipboard) {
    let w = stampRotation % 2 ? clipboard.height : clipboard.width,
      h = stampRotation % 2 ? clipboard.width : clipboard.height;
    ctx.save();
    forStampPixels(p, (px, py, pixel) => {
      ctx.fillStyle = `rgba(${pixel[0]},${pixel[1]},${pixel[2]},${Math.min(0.6, (pixel[3] / 255) * 0.55)})`;
      ctx.fillRect(px * scale, py * scale, scale, scale);
    });
    ctx.strokeStyle = "#ffe38c";
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 3]);
    ctx.strokeRect(p.x * scale, p.y * scale, w * scale, h * scale);
    ctx.restore();
    return;
  }
  for (let y = 0; y < span; y++)
    for (let x = 0; x < span; x++) {
      const px = p.x + x - half,
        py = p.y + y - half;
      if (
        !faceFilter(px, py, p.face) ||
        (tool !== "pixels" && selection && !selection[py * 64 + px])
      )
        continue;
      ctx.fillStyle = "rgba(255,219,110,.23)";
      ctx.fillRect(px * scale, py * scale, scale, scale);
      ctx.strokeStyle = "#ffe08a";
      ctx.lineWidth = 2;
      ctx.strokeRect(px * scale + 1, py * scale + 1, scale - 2, scale - 2);
    }
}
function requestComposite() {
  if (frameCompose) return;
  frameCompose = true;
  requestAnimationFrame(() => {
    frameCompose = false;
    composite();
  });
}
function pick2D(event) {
  const box = atlas.getBoundingClientRect(),
    x = Math.floor(((event.clientX - box.left) * 64) / box.width),
    y = Math.floor(((event.clientY - box.top) * 64) / box.height);
  if (!validPixel(x, y)) return null;
  const face = findFace(x, y, currentTarget());
  if (face && !viewAlpha(face.target, face.part)) return null;
  if (!face)
    return tool === "select" || tool === "lasso"
      ? { x, y, part: null, face: null }
      : null;
  return { x, y, part: face.part, fi: face.fi, face };
}
function canvasMode(event) {
  return view === "split"
    ? event.currentTarget === atlas || event.target === atlas
      ? "2d"
      : "3d"
    : view;
}
function point(event) {
  return canvasMode(event) === "3d" ? pick3D(event) : pick2D(event);
}
function afterChange() {
  composite();
  queueSave();
}
function startPointer(e) {
  if (drag && drag.pointer !== e.pointerId) return;
  refFocus = false;
  if (document.activeElement?.matches("button,input,select"))
    document.activeElement.blur();
  try {
    beginPointer(e);
  } finally {
    if (drag) {
      drag.pointer = e.pointerId;
      drag.surface = e.currentTarget;
      drag.buttons = e.buttons;
    }
  }
}
function beginPointer(e) {
  const mode = canvasMode(e);
  if (e.button === 2 || e.button === 1 || (e.button === 0 && spaceDown)) {
    hover = null;
    drawCursor();
    drag = {
      kind: e.button === 1 || spaceDown || mode === "2d" ? "pan" : "orbit",
      mode,
      x: e.clientX,
      y: e.clientY,
    };
    e.preventDefault();
    e.target.setPointerCapture(e.pointerId);
    return;
  }
  if (e.button !== 0) return;
  if (floating) {
    e.preventDefault();
    const hit = point(e);
    if (hit?.face) {
      placePixels(hit);
      drag = { kind: "place", mode };
      e.target.setPointerCapture(e.pointerId);
    }
    return;
  }
  if (tool === "pixels") {
    e.preventDefault();
    const hit = point(e);
    if (!hit?.face) return notify("Elige una cara visible del tipo activo");
    lastFace = hit.face;
    beginMark(e, hit, mode);
    e.target.setPointerCapture(e.pointerId);
    return;
  }
  if (
    e.button === 0 &&
    (tool === "eyedrop" || (e.altKey && tool !== "select" && tool !== "lasso"))
  ) {
    e.preventDefault();
    applySample(e);
    return;
  }
  if (
    layers[activeLayer]?.target === "outer" &&
    !outerShown &&
    e.button === 0
  ) {
    notify("Activa «Capa exterior» para pintar sus detalles");
    return;
  }
  if (!PART_NAMES.some((_, i) => viewAlpha(currentTarget(), i)))
    return notify("Muestra el tipo activo en Modelo para editarlo");
  const p = point(e);
  if (!p && (tool === "select" || tool === "lasso")) {
    e.preventDefault();
    e.target.setPointerCapture(e.pointerId);
    const phantom = { x: 0, y: 0, part: null, face: null };
    drag = {
      kind: tool,
      mode,
      start: phantom,
      last: phantom,
      points: [],
      screenStart: [e.clientX, e.clientY],
      screenPoints: [[e.clientX, e.clientY]],
      screenLast: [e.clientX, e.clientY],
      add: e.shiftKey,
      subtract: e.ctrlKey || e.metaKey,
      startedOutside: true,
      restrictedPart: null,
    };
    return;
  }
  if (!p) {
    if (mode === "3d") {
      drag = { kind: "orbit", mode, x: e.clientX, y: e.clientY };
      e.target.setPointerCapture(e.pointerId);
    }
    return;
  }
  if (p.face) lastFace = p.face;
  hover = p.face ? p : null;
  drawCursor();
  $("pixelInfo").textContent = p.face
    ? `${p.x}, ${p.y} · ${PART_NAMES[p.part]} · ${p.face.face}`
    : "Espacio libre · arrastra para seleccionar";
  e.preventDefault();
  e.target.setPointerCapture(e.pointerId);
  if (tool === "stamp") {
    if (!clipboard) return notify("Primero copia una selección");
    if (layers[activeLayer].locked || !layers[activeLayer].visible)
      return notify("La capa está bloqueada u oculta");
    stampAt(p);
    return;
  }

  if (tool === "select" || tool === "lasso") {
    drag = {
      kind: tool,
      mode,
      start: p,
      last: p,
      points: [p],
      screenStart: [e.clientX, e.clientY],
      screenPoints: [[e.clientX, e.clientY]],
      screenLast: [e.clientX, e.clientY],
      add: e.shiftKey,
      subtract: e.ctrlKey || e.metaKey,
      startedOutside: !p.face,
      restrictedPart: $("limitSelectionPart").checked ? p.part : null,
    };
    return;
  }
  if (layers[activeLayer].locked || !layers[activeLayer].visible) {
    notify("La capa está bloqueada u oculta");
    return;
  }
  remember();
  drag = {
    kind: "paint",
    mode,
    start: p,
    last: p,
    before: new Uint8ClampedArray(layers[activeLayer].data),
    strokePixels: new Set(),
    screenStart: [e.clientX, e.clientY],
    screenEnd: [e.clientX, e.clientY],
    client: { x: e.clientX, y: e.clientY },
  };
  if (selection && !selection[p.y * 64 + p.x])
    notify(
      "Hay una selección activa: solo se pinta dentro de ella (Esc para quitarla)",
    );
  if (tool === "bucket" || tool === "replace") {
    bucketAt(p, tool);
    drag = null;
    afterChange();
    return;
  }
  if (["brush", "erase", "lighten", "darken"].includes(tool)) {
    paintBrush(p.x, p.y, tool, p.face);
    requestComposite();
    queueSave();
  }
}
function movePointer(e) {
  const mode = canvasMode(e);
  if (!drag) {
    hoverPointer(e);
    return;
  }
  if (drag.pointer != null && e.pointerId !== drag.pointer) return;
  if (e.buttons === 0 && e.type === "pointermove") {
    cancelGesture();
    return;
  }
  if (drag.kind === "mark") {
    moveMark(e);
    return;
  }
  if (drag.kind === "place") {
    const hit = point(e);
    if (hit?.face) placePixels(hit);
    return;
  }
  if (drag.kind === "pan") {
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    if (drag.mode === "2d") panUV(dx, dy);
    else panCamera(dx, dy);
    drag.x = e.clientX;
    drag.y = e.clientY;
    return;
  }
  if (drag.kind === "orbit") {
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    yaw -= dx * 0.012;
    pitch = Math.max(-1.46, Math.min(1.46, pitch + dy * 0.012));
    drag.x = e.clientX;
    drag.y = e.clientY;
    scheduleRender();
    return;
  }
  if (
    drag.kind === "paint" &&
    drag.mode === "3d" &&
    tool === "gradient" &&
    selection
  ) {
    layers[activeLayer].data.set(drag.before);
    drag.strokePixels.clear();
    drag.screenEnd = [e.clientX, e.clientY];
    gradientScreenAt(drag.screenStart, drag.screenEnd);
    requestComposite();
    queueSave();
    return;
  }
  if ((drag.kind === "select" || drag.kind === "lasso") && drag.mode === "3d") {
    drag.screenLast = [e.clientX, e.clientY];
    if (drag.kind === "lasso") drag.screenPoints.push([e.clientX, e.clientY]);
    hover = point(e);
    drawCursor();
    return;
  }
  const p = point(e);
  if (!p) {
    hover = null;
    drawCursor();
    return;
  }
  hover = p;
  drawCursor();
  if (p.face)
    $("pixelInfo").textContent =
      `${p.x}, ${p.y} · ${PART_NAMES[p.part]} · ${p.face.face}`;
  if (drag.kind === "select" || drag.kind === "lasso") {
    if (
      mode === "3d" &&
      drag.start.face &&
      p.face &&
      (p.face.part !== drag.start.face.part || p.face.fi !== drag.start.face.fi)
    )
      return;
    drag.last = p;
    if (
      drag.kind === "lasso" &&
      (!drag.points.length ||
        p.x !== drag.points.at(-1).x ||
        p.y !== drag.points.at(-1).y)
    )
      drag.points.push(p);
    if (mode === "2d") render2D();
    return;
  }
  if (drag.kind !== "paint") return;
  const a = drag.start,
    b = p;
  if (["brush", "erase", "lighten", "darken"].includes(tool)) {
    if (mode === "3d") {
      const dist = Math.hypot(
          e.clientX - drag.client.x,
          e.clientY - drag.client.y,
        ),
        steps = Math.min(100, Math.max(1, Math.ceil(dist / 3)));
      for (let j = 1; j <= steps; j++) {
        const t = j / steps,
          hit = pickFromClient(
            drag.client.x + (e.clientX - drag.client.x) * t,
            drag.client.y + (e.clientY - drag.client.y) * t,
          );
        if (hit) paintBrush(hit.x, hit.y, tool, hit.face);
      }
    } else if (
      drag.last.face.part === p.face.part &&
      drag.last.face.fi === p.face.fi
    ) {
      rasterLine(drag.last, p, (x, y) => paintBrush(x, y, tool, p.face));
    } else paintBrush(p.x, p.y, tool, p.face);
    drag.last = p;
    drag.client = { x: e.clientX, y: e.clientY };
    requestComposite();
    queueSave();
    return;
  }
  // Shape preview stays on the face where the drag began; no jumps to other UV islands.
  if (mode === "3d" && (p.face.part !== a.face.part || p.face.fi !== a.face.fi))
    return;
  layers[activeLayer].data.set(drag.before);
  drag.strokePixels.clear();
  if (tool === "line")
    rasterLine(a, b, (x, y) => paintBrush(x, y, "brush", a.face));
  else if (tool === "rectangle")
    rectLoop(
      a,
      b,
      (x, y) => paintAt(x, y, undefined, false, "brush", a.face),
      shapeFill === "fill",
    );
  else if (tool === "ellipse")
    ellipseLoop(
      a,
      b,
      (x, y) => paintAt(x, y, undefined, false, "brush", a.face),
      shapeFill === "fill",
    );
  else if (tool === "gradient") gradientAt(a, b, a.face);
  drag.last = p;
  requestComposite();
  queueSave();
}
function cancelGesture() {
  const d = drag;
  drag = null;
  hover = null;
  spaceDown = false;
  if (d?.surface?.hasPointerCapture(d.pointer))
    d.surface.releasePointerCapture(d.pointer);
  if (d?.kind === "paint") afterChange();
  if (d?.kind === "mark") {
    selection = d.initial;
    pixelOwners = d.origOwners;
    updateSelectionNote();
  }
  if (d) {
    render2D();
    drawCursor();
  }
}
function endPointer(e) {
  if (!drag || (drag.pointer != null && drag.pointer !== e.pointerId)) return;
  if (drag.kind === "mark") {
    endMark(e);
    drag = null;
    return;
  }
  if (drag.kind === "place") {
    drag = null;
    if (floating?.frame) {
      cancelAnimationFrame(floating.frame);
      floating.frame = 0;
      previewPixels();
    }
    return;
  }
  if (
    drag.kind === "select" &&
    drag.subtract &&
    drag.start?.face &&
    Math.hypot(
      e.clientX - drag.screenStart[0],
      e.clientY - drag.screenStart[1],
    ) < 4
  ) {
    const part = drag.start.part;
    drag = null;
    selectWholePart(part);
    return;
  }
  if (drag.kind === "orbit" || drag.kind === "pan") {
    movePointer(e);
    drag = null;
    return;
  }

  if (
    (drag.kind === "select" || drag.kind === "lasso") &&
    Math.hypot(
      e.clientX - drag.screenStart[0],
      e.clientY - drag.screenStart[1],
    ) < 4 &&
    !drag.add &&
    !drag.subtract &&
    (drag.startedOutside ||
      (drag.start && selection && selection[drag.start.y * 64 + drag.start.x]))
  ) {
    remember();
    selection = null;
    updateSelectionNote();
    render2D();
    queueSave();
  } else if (drag.kind === "select") {
    if (drag.mode === "3d") {
      const [x0, y0] = drag.screenStart,
        [x1, y1] = drag.screenLast;
      selectScreen(
        [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ],
        false,
        drag.add,
        drag.subtract,
        drag.restrictedPart,
      );
    } else {
      remember();
      selectionFromRect(
        drag.start,
        drag.last,
        drag.add,
        drag.subtract,
        "2d",
        drag.restrictedPart,
      );
      render2D();
      queueSave();
    }
  } else if (drag.kind === "lasso") {
    if (drag.mode === "3d")
      selectScreen(
        drag.screenPoints,
        true,
        drag.add,
        drag.subtract,
        drag.restrictedPart,
      );
    else {
      remember();
      selectionLasso(
        drag.points,
        drag.add,
        drag.subtract,
        "2d",
        drag.restrictedPart,
      );
      render2D();
      queueSave();
    }
  } else if (drag.kind === "paint") {
    if (
      ["line", "rectangle", "ellipse", "gradient"].includes(tool) &&
      drag.last.x === drag.start.x &&
      drag.last.y === drag.start.y
    ) {
      if (tool === "gradient")
        gradientAt(
          drag.start,
          { x: drag.start.x + 1, y: drag.start.y },
          drag.start.face,
        );
      else paintBrush(drag.start.x, drag.start.y, "brush", drag.start.face);
    }
    afterChange();
  }
  drag = null;
  if (e?.clientX !== undefined) hoverPointer(e);
}
function wheelDelta(e) {
  const unit = e.deltaMode;
  const d =
    e.deltaY *
    (unit === 1
      ? 32
      : unit === 2
        ? Math.max(100, glCanvas.clientHeight * 0.55)
        : 1);
  return Number.isFinite(d) ? Math.max(-480, Math.min(480, d)) : 0;
}
function wheelZoom(e) {
  e.preventDefault();
  const d = wheelDelta(e);
  if (!d) return;
  hover = null;
  if (canvasMode(e) === "2d")
    zoomUVAt({
      clientX: e.clientX,
      clientY: e.clientY,
      deltaY: d,
      preventDefault() {},
    });
  else zoomCameraAt(e.clientX, e.clientY, d);
  syncFromPrimary();
}
function setView(next) {
  cancelGesture();
  view = next;
  $("stage").dataset.view = next;
  glCanvas.hidden = next === "2d";
  atlas.hidden = next === "3d";
  $("stage").classList.toggle("split", next === "split");
  $("view3d").classList.toggle("selected", next === "3d");
  $("view2d").classList.toggle("selected", next === "2d");
  $("viewSplit").classList.toggle("selected", next === "split");
  $("stageTag").textContent =
    next === "3d" ? "Vista 3D" : next === "2d" ? "Mapa UV" : "Vista 3D + UV";
  $("cameraShortcuts").hidden = next === "2d";
  $("stageHint").textContent =
    tool === "pixels"
      ? "Ctrl + clic para alternar · Arrastra para agregar · Ctrl + C / X / V · Enter o Esc"
      : "Rueda: zoom donde apuntas · Rueda pulsada / Espacio + arrastrar: mover · Clic derecho: girar 3D";
  hover = null;
  drawCursor();
  resizeGL();
  render2D();
  resizeRef();
  scheduleRender();
}
