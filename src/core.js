"use strict";
// Skin Editor 1.0 · estado compartido, geometría UV, composición e historial. Base 6D.
const $ = (id) => document.getElementById(id),
  SIZE = 64,
  PIXELS = SIZE * SIZE,
  STORE = "skineditor.project.v1",
  LIBRARY = "skineditor.library.v1";
const PART_NAMES = [
  "Cabeza",
  "Torso",
  "Brazo der.",
  "Brazo izq.",
  "Pierna der.",
  "Pierna izq.",
];
const FACES = ["frente", "espalda", "derecha", "izquierda", "arriba", "abajo"];
const TOOL_NAMES = {
  stamp: "Pegar diseño",
  brush: "Pincel",
  erase: "Borrador",
  eyedrop: "Cuentagotas",
  bucket: "Relleno",
  line: "Línea",
  rectangle: "Rectángulo",
  ellipse: "Elipse",
  select: "Selección",
  lasso: "Lazo",
  gradient: "Degradado",
  lighten: "Aclarar",
  darken: "Oscurecer",
  replace: "Cambiar color",
};
const SKIN_BOXES = [
  {
    name: "Cabeza",
    pos: [0, 28, 0],
    w: 8,
    h: 8,
    d: 8,
    base: [0, 0],
    outer: [32, 0],
  },
  {
    name: "Torso",
    pos: [0, 18, 0],
    w: 8,
    h: 12,
    d: 4,
    base: [16, 16],
    outer: [16, 32],
  },
  {
    name: "Brazo der.",
    pos: [-6, 18, 0],
    w: 4,
    h: 12,
    d: 4,
    base: [40, 16],
    outer: [40, 32],
    slim: true,
  },
  {
    name: "Brazo izq.",
    pos: [6, 18, 0],
    w: 4,
    h: 12,
    d: 4,
    base: [32, 48],
    outer: [48, 48],
    slim: true,
  },
  {
    name: "Pierna der.",
    pos: [-2, 6, 0],
    w: 4,
    h: 12,
    d: 4,
    base: [0, 16],
    outer: [0, 32],
  },
  {
    name: "Pierna izq.",
    pos: [2, 6, 0],
    w: 4,
    h: 12,
    d: 4,
    base: [16, 48],
    outer: [0, 48],
  },
];
let layers = [],
  activeLayer = 0,
  tool = "brush",
  model = "classic",
  outerShown = true,
  exploded = false,
  explodeGap = 5,
  visibleParts = [true, true, true, true, true, true];
let fg = "#976bff",
  bg = "#202432",
  pattern = "solid",
  patternScale = 2,
  gradientMiddle = false,
  gradientMid = "#5973d5",
  gradientMiddlePos = 0.5,
  eyedropSource = "visible",
  opacity = 1,
  brushSize = 1,
  strength = 0.35,
  tolerance = 0,
  shapeFill = "outline",
  gradMode = "linear",
  grid = true;
let selection = null,
  drag = null,
  clipboard = null,
  stampRotation = 0,
  stampFlipX = false,
  stampFlipY = false,
  lastFace = null,
  undoStack = [],
  redoStack = [],
  view = "3d",
  dirty = false,
  saveTimer = 0;
let savedProjectId = null,
  hover = null,
  cursorCanvas = $("cursorCanvas"),
  cursorCtx = cursorCanvas.getContext("2d");
let frameCompose = false,
  drawingPaused = false;
let yaw = -0.32,
  pitch = 0.14,
  zoom = 60,
  cameraTarget = [0, 16, 0],
  uvZoom = 1,
  uvPan = [0, 0],
  spaceDown = false,
  symmetry = false,
  outerPreview = "both",
  viewLight = 1,
  renderQueued = false,
  resizeObserver = null;
let gl,
  glCanvas = $("glCanvas"),
  atlas = $("atlasCanvas"),
  atlasCtx = atlas.getContext("2d", { willReadFrequently: true });
let faceTextureCache = new Map(),
  gpu = null,
  software = null,
  sceneTextureCanvas = document.createElement("canvas"),
  sceneCtx = sceneTextureCanvas.getContext("2d", { willReadFrequently: true });
sceneTextureCanvas.width = sceneTextureCanvas.height = 64;
let composed = new Uint8ClampedArray(PIXELS * 4),
  canvasImage = sceneCtx.createImageData(64, 64);
const partState = (i) =>
  SKIN_BOXES.map((b, j) => ({
    ...b,
    index: j,
    w: b.slim && model === "slim" ? 3 : b.w,
    pos: [
      b.pos[0] +
        (b.slim && model === "slim" ? (j === 2 ? 0.5 : j === 3 ? -0.5 : 0) : 0),
      ...b.pos.slice(1),
    ],
  }))[i];
function rectsFor(box, outer = false) {
  const [x, y] = outer ? box.outer : box.base,
    w = box.w,
    h = box.h,
    d = box.d;
  return [
    { face: "frente", x: x + d, y: y + d, w, h },
    { face: "espalda", x: x + 2 * d + w, y: y + d, w, h },
    { face: "derecha", x, y: y + d, w: d, h },
    { face: "izquierda", x: x + d + w, y: y + d, w: d, h },
    { face: "arriba", x: x + d, y, w, h: d },
    { face: "abajo", x: x + d + w, y, w, h: d },
  ];
}
function allRects(target) {
  return SKIN_BOXES.map((_, i) => {
    const b = partState(i);
    return rectsFor(b, target === "outer").map((r, fi) => ({
      ...r,
      part: i,
      fi,
      target,
    }));
  }).flat();
}
function findFace(x, y, target = layers[activeLayer]?.target || "base") {
  return (
    allRects(target).find(
      (f) => x >= f.x && y >= f.y && x < f.x + f.w && y < f.y + f.h,
    ) || null
  );
}
function validPixel(x, y) {
  return x >= 0 && x < 64 && y >= 0 && y < 64;
}
function rgba(hex, a = 255) {
  hex = hex.replace("#", "");
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16),
    a,
  ];
}
function hexOf(p) {
  return (
    "#" +
    p
      .slice(0, 3)
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("")
  );
}
function newLayer(name, target = "base", data) {
  return {
    name,
    target,
    visible: true,
    locked: false,
    opacity: 1,
    data: data
      ? new Uint8ClampedArray(data)
      : new Uint8ClampedArray(PIXELS * 4),
  };
}
function initNew() {
  clearTimeout(saveTimer);
  dirty = false;
  lastFace = null;
  hover = null;
  exploded = false;
  clipboard = null;
  updatePasteInfo();
  savedProjectId = null;
  model = "classic";
  outerPreview = "both";
  $("layerPreview").value = outerPreview;
  // Both 64x64 textures start transparent. The 3D grid comes from the shader,
  // not from painted pixels, so the skin can be edited from an empty layer.
  layers = [
    newLayer("Skin base", "base"),
    newLayer("Detalles exteriores", "outer"),
  ];
  activeLayer = 0;
  outerShown = true;
  selection = null;
  undoStack = [];
  redoStack = [];
  $("projectName").value = "Mi skin";
  $("modelType").value = "classic";
  visibleParts = Array(6).fill(true);
  updateToggles();
  rebuildModel();
  updateAll(true);
  $("statusText").textContent = "Skin vacía";
}
function snapshot() {
  return {
    layers: layers.map((l) => ({ ...l, data: new Uint8ClampedArray(l.data) })),
    activeLayer,
    selection: selection ? new Uint8Array(selection) : null,
    model,
    outerShown,
    outerPreview,
    visibleParts: [...visibleParts],
    exploded,
    explodeGap,
  };
}
function restore(s) {
  layers = s.layers.map((l) => ({ ...l, data: new Uint8ClampedArray(l.data) }));
  activeLayer = Math.min(s.activeLayer, layers.length - 1);
  selection = s.selection ? new Uint8Array(s.selection) : null;
  model = s.model || model;
  outerShown = s.outerShown;
  outerPreview = s.outerPreview || "both";
  visibleParts = s.visibleParts || Array(6).fill(true);
  exploded = !!s.exploded;
  explodeGap = s.explodeGap || 5;
  $("modelType").value = model;
  $("explodeDistance").value = explodeGap;
  $("explodeVal").textContent = explodeGap;
  $("layerPreview").value = outerPreview;
  updateToggles();
  rebuildModel();
  updateAll();
}
function remember() {
  undoStack.push(snapshot());
  if (undoStack.length > 35) undoStack.shift();
  redoStack = [];
  updateUndoButtons();
}
function doUndo() {
  if (!undoStack.length) return;
  redoStack.push(snapshot());
  restore(undoStack.pop());
  notify("Acción deshecha");
}
function doRedo() {
  if (!redoStack.length) return;
  undoStack.push(snapshot());
  restore(redoStack.pop());
  notify("Acción recuperada");
}
function updateUndoButtons() {
  $("undo").disabled = !undoStack.length;
  $("redo").disabled = !redoStack.length;
}
function layerPixel(l, n) {
  let p = n * 4;
  return [l.data[p], l.data[p + 1], l.data[p + 2], l.data[p + 3]];
}
function composite() {
  faceTextureCache.clear();
  composed.fill(0);
  for (const l of layers) {
    if (!l.visible) continue;
    for (let i = 0; i < PIXELS; i++) {
      let n = i * 4,
        sa = (l.data[n + 3] / 255) * l.opacity;
      if (sa <= 0) continue;
      let da = composed[n + 3] / 255,
        oa = sa + da * (1 - sa);
      for (let j = 0; j < 3; j++)
        composed[n + j] = Math.round(
          (l.data[n + j] * sa + composed[n + j] * da * (1 - sa)) / oa,
        );
      composed[n + 3] = Math.round(oa * 255);
    }
  }
  canvasImage.data.set(composed);
  sceneCtx.putImageData(canvasImage, 0, 0);
  if (gpu) {
    gl.bindTexture(gl.TEXTURE_2D, gpu.texture);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      64,
      64,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      composed,
    );
  }
  render2D();
  scheduleRender();
}
function updateAll(noAutosave = false) {
  composite();
  renderLayers();
  renderParts();
  updateSelectionNote();
  updateUndoButtons();
  $("targetName").textContent =
    layers[activeLayer]?.target === "outer" ? "Exterior" : "Base";
  updatePaintControls();
  $("stageIndicator").textContent =
    `64 × 64 · ${model === "slim" ? "Slim" : "Classic"}`;
  if (!noAutosave) queueSave();
}
