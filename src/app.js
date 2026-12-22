"use strict";
// Enlaces de interfaz, atajos, capas e inicio.
function button(id, handler) {
  $(id).addEventListener("click", handler);
}
function setupCanvasEvents(c) {
  c.addEventListener("pointerdown", startPointer);
  c.addEventListener("pointermove", movePointer);
  c.addEventListener("pointerleave", () => {
    if (!drag) {
      hover = null;
      $("pixelInfo").textContent = "—";
      drawCursor();
      if (c === atlas) render2D();
    }
  });
  c.addEventListener("pointerup", endPointer);
  for (const event of ["pointercancel", "lostpointercapture"])
    c.addEventListener(event, (e) => {
      if (drag && drag.pointer === e.pointerId && drag.surface === c)
        cancelGesture();
    });
  c.addEventListener("contextmenu", (e) => e.preventDefault());
  c.addEventListener("wheel", wheelZoom, { passive: false });
}
function bind() {
  setupFxColor();
  button("stageHelpToggle", () => {
    const opened = $("stage").classList.toggle("help-open");
    $("stageHelpToggle").setAttribute("aria-expanded", String(opened));
  });
  document.querySelectorAll("[data-tool]").forEach(
    (b) =>
      (b.onclick = () => {
        updateTool(b.dataset.tool);
        $("shapeMenu").hidden = true;
        $("shapeMenuToggle").setAttribute("aria-expanded", "false");
      }),
  );
  button("shapeMenuToggle", () => {
    const m = $("shapeMenu");
    m.hidden = !m.hidden;
    if (!m.hidden) placeShapes();
    $("shapeMenuToggle").setAttribute("aria-expanded", String(!m.hidden));
  });
  $("eyedropSource").onchange = (e) => {
    eyedropSource = e.target.value;
    notify(
      eyedropSource === "visible"
        ? "Cuentagotas: color visible de la skin"
        : "Cuentagotas: capa de trabajo seleccionada",
    );
  };
  for (const c of [glCanvas, atlas]) setupCanvasEvents(c);
  $("mainView").addEventListener(
    "wheel",
    (e) => {
      if (e.target !== $("mainView") || view === "3d") return;
      e.preventDefault();
      zoomUVAt({
        deltaY: wheelDelta(e),
        clientX: e.clientX,
        clientY: e.clientY,
        preventDefault() {},
      });
      syncFromPrimary();
    },
    { passive: false },
  );
  $("gridToggle").classList.toggle("toggled", grid);
  button("view3d", () => setView("3d"));
  button("view2d", () => setView("2d"));
  button("viewSplit", () => setView("split"));
  button("undo", doUndo);
  button("redo", doRedo);
  button("explode", () => {
    remember();
    exploded = !exploded;
    updateToggles();
    rebuildModel();
    queueSave();
  });
  button("outerToggle", () => {
    remember();
    outerShown =
      !outerShown ||
      outerPreview === "base" ||
      !outerParts.some(Boolean) ||
      prefs.outer === 0;
    if (outerShown) {
      if (outerPreview === "base") outerPreview = "both";
      if (!outerParts.some(Boolean)) outerParts.fill(true);
      if (prefs.outer === 0) {
        prefs.outer = 100;
        savePrefs();
      }
    } else if (outerPreview === "outer") outerPreview = "both";
    refreshView();
    if (outerShown && countExteriorPixels() === 0)
      notify(
        "La segunda capa está vacía. Pulsa «Pintar exterior» y dibuja encima del personaje.",
      );
  });
  button("resetCamera", () => {
    cancelGesture();
    yaw = -0.32;
    pitch = 0.14;
    zoom = 60;
    cameraTarget = [0, 16, 0];
    uvZoom = 1;
    uvPan = [0, 0];
    updateAtlasTransform();
    scheduleRender();
  });
  button("fullscreen", () => {
    const action = document.fullscreenElement
      ? document.exitFullscreen?.()
      : $("stage").requestFullscreen?.();
    action?.catch(() => notify("Pantalla completa no disponible"));
  });
  $("symmetryToggle").onchange = (e) => {
    symmetry = e.target.checked;
    notify(symmetry ? "Simetría activada" : "Simetría desactivada");
  };
  $("layerPreview").onchange = (e) => {
    remember();
    outerPreview = e.target.value;
    outerShown = true;
    refreshView();
  };
  button("paintBase", () => setPaintTarget("base"));
  button("paintOuter", () => setPaintTarget("outer"));
  button("railCopySelection", () => {
    copyActiveSelection();
    updatePasteInfo();
  });
  button("railPasteSelection", () => {
    if (clip11) return beginPaste();
    if (!clipboard) return notify("Primero copia una selección");
    updateTool("stamp");
    notify(
      "Haz clic en el destino para pegar. Mayús+R / Mayús+H para girar o reflejar",
    );
  });
  button("gridToggle", () => {
    grid = !grid;
    $("gridToggle").classList.toggle("toggled", grid);
    render2D();
    scheduleRender();
  });
  document.querySelectorAll("[data-camera]").forEach(
    (b) =>
      (b.onclick = () => {
        const dirs = {
          front: [0, 0],
          back: [Math.PI, 0],
          left: [Math.PI / 2, 0],
          right: [-Math.PI / 2, 0],
          top: [0, 1.45],
        };
        [yaw, pitch] = dirs[b.dataset.camera];
        scheduleRender();
      }),
  );
  button("newSkin", () => {
    if (
      confirm(
        "¿Crear una skin nueva? Guarda el proyecto actual si quieres conservarlo.",
      )
    ) {
      initNew();
      queueSave();
    }
  });
  button("searchMinecraftSkin", importSkinByName);
  $("minecraftName").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      importSkinByName();
    }
  });
  $("importSkin").onchange = (e) => {
    importPNG(e.target.files[0]);
    e.target.value = "";
  };
  button("exportSkin", exportPNG);
  button("saveProject", projectExport);
  button("openProject", () => $("projectFile").click());
  $("projectFile").onchange = async (e) => {
    let f = e.target.files[0];
    if (!f) return;
    try {
      if (!confirm("¿Abrir este proyecto y reemplazar el actual?")) return;
      if (f.size > 2 * 1024 * 1024) throw Error("El archivo excede los 2 MiB");
      loadData(JSON.parse(await f.text()));
      queueSave();
      notify("Proyecto cargado correctamente");
    } catch (err) {
      notify("No se pudo abrir el proyecto: " + err.message);
    } finally {
      e.target.value = "";
    }
  };
  button("exportPreview", () => {
    if (!gpu && !software) {
      notify("La vista 3D no está disponible");
      return;
    }
    if (view === "2d") setView("3d");
    const pending = floating,
      previousSelection = selection;
    floating = null;
    selection = null;
    uploadView(composed);
    updateSelectionTexture();
    drawGL();
    glCanvas.toBlob((blob) => {
      if (blob) download(blob, fileSafe() + "-vista-3d.png");
    }, "image/png");
    floating = pending;
    selection = previousSelection;
    uploadView(pending?.rgba || composed);
    updateSelectionTexture();
  });
  $("foreground").oninput = (e) => {
    fg = e.target.value;
    syncColorSwatches();
  };
  $("foreground").onchange = () => recentColor(fg);
  $("backgroundColor").oninput = (e) => {
    bg = e.target.value;
    syncColorSwatches();
  };
  button("swapColors", () => {
    [fg, bg] = [bg, fg];
    $("foreground").value = fg;
    $("backgroundColor").value = bg;
    syncColorSwatches();
  });
  button("railSwapColors", () => {
    [fg, bg] = [bg, fg];
    $("foreground").value = fg;
    $("backgroundColor").value = bg;
    syncColorSwatches();
  });
  $("hexColor").onchange = (e) => {
    if (/^#[0-9a-f]{6}$/i.test(e.target.value)) {
      fg = e.target.value.toLowerCase();
      $("foreground").value = fg;
      syncColorSwatches();
      recentColor(fg);
    } else e.target.value = fg.toUpperCase();
  };
  const slider = (id, out, cb, fmt = (x) => x) => {
    $(id).oninput = (e) => {
      cb(+e.target.value);
      $(out).textContent = fmt(e.target.value);
    };
  };
  slider(
    "opacity",
    "opacityVal",
    (v) => (opacity = v / 100),
    (v) => `${v}%`,
  );
  slider(
    "brushSize",
    "brushSizeVal",
    (v) => (brushSize = v),
    (v) => `${v} px`,
  );
  slider(
    "strength",
    "strengthVal",
    (v) => (strength = v / 100),
    (v) => `${v}%`,
  );
  slider("tolerance", "toleranceVal", (v) => (tolerance = v));
  slider("explodeDistance", "explodeVal", (v) => {
    explodeGap = v;
    rebuildModel();
    queueSave();
  });
  slider(
    "viewBrightness",
    "brightnessVal",
    (v) => {
      viewLight = v / 100;
      scheduleRender();
      queueSave();
    },
    (v) => `${v}%`,
  );
  $("gradientType").onchange = (e) => (gradMode = e.target.value);
  $("patternType").onchange = (e) => {
    pattern = e.target.value;
    notify("Patrón de pintura: " + e.target.selectedOptions[0].text);
  };
  $("patternScale").oninput = (e) => {
    patternScale = +e.target.value;
    $("patternScaleVal").textContent = e.target.value + " px";
  };
  $("gradientMiddle").onchange = (e) => {
    gradientMiddle = e.target.checked;
    $("gradientMiddleSettings").hidden = !gradientMiddle;
  };
  $("gradientMid").oninput = (e) => {
    gradientMid = e.target.value;
    $("gradientMidSwatch").style.background = gradientMid;
  };
  $("gradientMidPosition").oninput = (e) => {
    gradientMiddlePos = +e.target.value / 100;
    $("gradientMidPositionVal").textContent = e.target.value + "%";
  };
  $("shapeFill").onchange = (e) => (shapeFill = e.target.value);
  $("modelType").onchange = (e) => {
    remember();
    selection = null;
    pixelOwners.clear();
    lastFace = null;
    model = e.target.value;
    rebuildModel();
    updateAll();
    notify(
      "Modelo " + (model === "slim" ? "Slim" : "Classic") + " seleccionado",
    );
  };
  button("clearSelection", () => {
    remember();
    selection = null;
    updateSelectionNote();
    render2D();
    queueSave();
  });
  button("selectPart", () => {
    if (!lastFace) {
      notify(
        "Haz clic primero sobre la pieza que quieres seleccionar (con Selección, Ctrl + clic también funciona)",
      );
      return;
    }
    selectWholePart(lastFace.part);
  });
  button("selectAllTarget", () => {
    remember();
    selection = new Uint8Array(PIXELS);
    for (const r of allRects(layers[activeLayer].target))
      for (let y = r.y; y < r.y + r.h; y++)
        for (let x = r.x; x < r.x + r.w; x++) selection[y * 64 + x] = 1;
    updateSelectionNote();
    render2D();
    queueSave();
    notify("Seleccionado todo el cuerpo · " + layers[activeLayer].target);
  });
  button("fillSelection", () => {
    if (!selection || !selection.some(Boolean))
      return notify("Primero selecciona una zona");
    if (!writable(layers[activeLayer]))
      return notify("Capa bloqueada u oculta");
    remember();
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 64; x++)
        if (selection[y * 64 + x])
          paintAt(x, y, rgba(fg, Math.round(opacity * 255)), false, "brush");
    afterChange();
    notify("Área seleccionada rellenada");
  });
  button("selectFace", () => {
    if (!lastFace) {
      notify("Haz clic primero en una cara del personaje");
      return;
    }
    remember();
    selection = faceDomain(lastFace);
    updateSelectionNote();
    render2D();
  });
  button("invertSelection", () => {
    remember();
    const valid = new Uint8Array(PIXELS);
    for (const r of allRects(layers[activeLayer].target))
      for (let y = r.y; y < r.y + r.h; y++)
        for (let x = r.x; x < r.x + r.w; x++) valid[y * 64 + x] = 1;
    const old = selection || new Uint8Array(PIXELS);
    selection = valid.map((v, i) => (v && !old[i] ? 1 : 0));
    updateSelectionNote();
    render2D();
  });
  button("copySelection", () => {
    copyActiveSelection();
    updatePasteInfo();
  });
  button("pasteSelection", () => {
    if (clip11) return beginPaste();
    if (!clipboard) return notify("Primero copia una selección");
    updateTool("stamp");
    notify(
      "Haz clic en el destino para pegar. Mayús+R / Mayús+H para girar o reflejar",
    );
  });
  button("mirrorToOtherArm", duplicateToOppositeArm);
  button("rotatePaste", () => {
    stampRotation = (stampRotation + 1) % 4;
    updatePasteInfo();
  });
  button("flipPasteX", () => {
    stampFlipX = !stampFlipX;
    updatePasteInfo();
  });
  button("flipPasteY", () => {
    stampFlipY = !stampFlipY;
    updatePasteInfo();
  });
  button("addBaseLayer", () => addLayer("base"));
  button("addOuterLayer", () => addLayer("outer"));
  button("duplicateLayer", () => {
    if (layers.length >= 24) return notify("Límite de 24 capas alcanzado");
    remember();
    let l = layers[activeLayer];
    layers.splice(activeLayer + 1, 0, {
      ...l,
      data: new Uint8ClampedArray(l.data),
      name: l.name + " copia",
    });
    activeLayer++;
    updateAll();
  });
  button("layerUp", () => moveLayer(1));
  button("layerDown", () => moveLayer(-1));
  button("removeLayer", () => {
    if (layers.length < 2) return notify("Debe quedar al menos una capa");
    if (!confirm("¿Eliminar la capa seleccionada?")) return;
    remember();
    layers.splice(activeLayer, 1);
    activeLayer = Math.min(activeLayer, layers.length - 1);
    updateAll();
  });
  button("mergeLayer", mergeLayer);
  button("saveLocal", () => saveLocal(false));
  button("saveLibrary", () => saveInLibrary(false));
  button("saveLibraryCopy", () => saveInLibrary(true));
  button("loadLibrary", openSavedProject);
  button("deleteLibrary", deleteSavedProject);
  button("recoverLocal", () => {
    try {
      const raw = localStorage.getItem(STORE);
      if (!raw) return notify("No hay un proyecto guardado");
      if (confirm("¿Recuperar el último guardado local?")) {
        loadData(JSON.parse(raw));
        notify("Proyecto recuperado");
      }
    } catch (e) {
      notify("No fue posible recuperar el proyecto");
    }
  });
  button("clearLocal", () => {
    if (storageSuspended) return;
    if (confirm("¿Eliminar solo el guardado local de Skin Editor?")) {
      clearTimeout(saveTimer);
      dirty = false;
      localStorage.removeItem(STORE);
      notify("Guardado local eliminado");
    }
  });
  $("projectName").addEventListener("input", queueSave);
  document.addEventListener("keyup", (e) => {
    if (e.code === "Space") spaceDown = false;
  });
  window.addEventListener("blur", cancelGesture);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) cancelGesture();
  });
  document.addEventListener("keydown", (e) => {
    if (document.querySelector("dialog[open]") || e.defaultPrevented) return;
    if (
      e.code === "Space" &&
      !e.target.closest("input,textarea,select,[contenteditable]")
    ) {
      spaceDown = true;
      if (!e.target.closest("button")) e.preventDefault();
      return;
    }
    const editing = e.target.closest("input,textarea,select,[contenteditable]");
    if (
      editing &&
      !e.target.matches("input[type=range],input[type=checkbox],#pixelLayer")
    )
      return;
    if (pixelKey(e)) return;
    let c = e.ctrlKey || e.metaKey;
    if (e.key === "Escape" && $("stage").classList.contains("help-open")) {
      $("stage").classList.remove("help-open");
      $("stageHelpToggle").setAttribute("aria-expanded", "false");
      return;
    }
    if (e.key === "Escape" && selection) {
      e.preventDefault();
      remember();
      selection = null;
      updateSelectionNote();
      render2D();
      queueSave();
      return;
    }
    if (e.shiftKey && e.key.toLowerCase() === "r" && clipboard) {
      e.preventDefault();
      stampRotation = (stampRotation + 1) % 4;
      updatePasteInfo();
      return;
    }
    if (e.shiftKey && e.key.toLowerCase() === "h" && clipboard) {
      e.preventDefault();
      stampFlipX = !stampFlipX;
      updatePasteInfo();
      return;
    }
    if (c && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) doRedo();
      else doUndo();
    } else if (c && e.key.toLowerCase() === "y") {
      e.preventDefault();
      doRedo();
    } else if (c && e.key.toLowerCase() === "s") {
      e.preventDefault();
      projectExport();
    } else if (!c) {
      const map = {
        b: "brush",
        e: "erase",
        i: "eyedrop",
        g: "bucket",
        l: "line",
        r: "rectangle",
        o: "ellipse",
        m: "select",
        d: "gradient",
      };
      let t = map[e.key.toLowerCase()];
      if (t) updateTool(t);
    }
  });
  window.addEventListener("resize", resizeGL);
  resizeObserver = new ResizeObserver(resizeGL);
  resizeObserver.observe($("stage"));
  resizeObserver.observe($("mainView"));
  window.addEventListener("beforeunload", () => {
    if (dirty) saveLocal(true);
  });
}
function addLayer(target) {
  if (layers.length >= 24) return notify("Límite de 24 capas alcanzado");
  remember();
  layers.splice(
    activeLayer + 1,
    0,
    newLayer(
      target === "outer" ? "Nueva capa exterior" : "Nueva capa base",
      target,
    ),
  );
  activeLayer++;
  updateAll();
}
function moveLayer(dir) {
  let j = activeLayer + dir;
  if (j < 0 || j >= layers.length) return;
  remember();
  [layers[activeLayer], layers[j]] = [layers[j], layers[activeLayer]];
  activeLayer = j;
  updateAll();
}
function mergeLayer() {
  let i = activeLayer,
    j = i - 1;
  if (j < 0) return notify("No hay una capa inferior");
  let top = layers[i],
    bot = layers[j];
  if (top.locked || bot.locked || !top.visible || !bot.visible)
    return notify("Activa y desbloquea ambas capas");
  if (top.target !== bot.target)
    return notify("Solo se combinan capas del mismo tipo (Base / Exterior)");
  remember();
  for (let p = 0; p < PIXELS; p++) {
    let a = layerPixel(bot, p),
      b = layerPixel(top, p);
    a[3] = Math.round(a[3] * bot.opacity);
    b[3] = Math.round(b[3] * top.opacity);
    let mix = compositeOver(a, b);
    bot.data.set(mix, p * 4);
  }
  bot.opacity = 1;
  layers.splice(i, 1);
  activeLayer = j;
  updateAll();
  notify("Capas combinadas");
}

function start() {
  bind();
  bindDisplay();
  bindPixels();
  bindComparison();
  initGL();
  document.body.dataset.renderer = software ? "cpu" : "webgl";
  bindWorkspace();
  initImports();
  initBackups();
  updateToggles();
  syncColorSwatches();
  recentColor();
  renderSavedProjects();
  try {
    const raw = localStorage.getItem(STORE);
    if (raw) {
      loadData(JSON.parse(raw));
      $("statusText").textContent = "Proyecto recuperado";
      return;
    }
  } catch (e) {
    suspendStorage();
  }
  initNew();
  if (storageSuspended)
    notify(
      "Guardado local protegido. Descarga un .fxskin para conservar tus cambios.",
    );
}
start();
