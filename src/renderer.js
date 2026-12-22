"use strict";
// Visores WebGL y CPU, cámara y detección de píxeles.
// CPU canvas fallback for systems that disable WebGL. Keeps all painting and picking functional.
function initSoftware() {
  software = { ctx: glCanvas.getContext("2d", { alpha: true }) };
  resizeGL();
  notify("Vista 3D con renderizado compatible activada");
}
function softwareCorners(box, outer, separated = exploded, gap = explodeGap) {
  let [cx, cy, cz] = box.pos,
    dist = separated ? gap : 0;
  if (separated) {
    if (box.index === 0) cy += dist;
    if (box.index === 2) cx -= dist;
    if (box.index === 3) cx += dist;
    if (box.index === 4) {
      cx -= dist * 0.45;
      cy -= dist * 0.65;
    }
    if (box.index === 5) {
      cx += dist * 0.45;
      cy -= dist * 0.65;
    }
  }
  let grow = outer ? (box.index === 0 ? 0.47 : 0.26) : 0,
    x = box.w / 2 + grow,
    y = box.h / 2 + grow,
    z = box.d / 2 + grow;
  const P = (xx, yy, zz) => [cx + xx, cy + yy, cz + zz];
  return [
    [P(-x, y, z), P(x, y, z), P(x, -y, z), P(-x, -y, z)],
    [P(x, y, -z), P(-x, y, -z), P(-x, -y, -z), P(x, -y, -z)],
    [P(-x, y, -z), P(-x, y, z), P(-x, -y, z), P(-x, -y, -z)],
    [P(x, y, z), P(x, y, -z), P(x, -y, -z), P(x, -y, z)],
    [P(-x, y, -z), P(x, y, -z), P(x, y, z), P(-x, y, z)],
    [P(-x, -y, z), P(x, -y, z), P(x, -y, -z), P(-x, -y, -z)],
  ];
}
function projectVertex(p, m) {
  let w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
  if (w <= 0.001) return null;
  return {
    x:
      ((1 + (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w) *
        glCanvas.width) /
      2,
    y:
      ((1 - (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w) *
        glCanvas.height) /
      2,
    z: (m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]) / w,
  };
}
function lerpVertex(corners, u, v) {
  let a = corners[0],
    b = corners[1],
    c = corners[2],
    d = corners[3];
  return [0, 1, 2].map(
    (k) =>
      a[k] * (1 - u) * (1 - v) +
      b[k] * u * (1 - v) +
      c[k] * u * v +
      d[k] * (1 - u) * v,
  );
}
// El visor CPU comparte el muestreo por centro de píxel con las vistas auxiliares.
function drawSoftware() {
  if (!software) return;
  drawRaster(glCanvas, {
    kind: model,
    rgba: displayRGBA,
    cam: mainCamera(),
    alpha: viewAlpha,
    guide: grid ? layers[activeLayer]?.target : null,
    mask: displayMask(),
    light: viewLight,
  });
  drawCursor();
}
// Geometry / WebGL (all rendering and picking is local).
const vertexShader = `
attribute vec3 p;
attribute vec2 uv;
attribute float lit;
attribute vec4 bounds;
uniform mat4 vp;
varying vec2 vUV;
varying vec4 vBounds;
varying float vLight;
void main(){vUV=uv*64.;vBounds=bounds;vLight=lit;gl_Position=vp*vec4(p,1.);}`;
// Un fragmento de borde nunca lee un texel de otra isla UV.
const fragmentShader = `precision highp float;
varying vec2 vUV;
varying vec4 vBounds;
varying float vLight;
uniform sampler2D tex,sel;
uniform float brightness,showGrid,layerAlpha,outerGuide;
void main(){
 vec2 texel=clamp(floor(vUV),vBounds.xy,vBounds.zw);
 vec2 uv=(texel+.5)/64.;
 vec4 c=texture2D(tex,uv);
 float marked=texture2D(sel,uv).r;
 vec2 t=fract(vUV);
 vec2 edge=min(t,1.-t);
 float border=1.-step(.047,min(edge.x,edge.y));
 if(c.a==0.){
  if(marked>.5){gl_FragColor=vec4(.24,.81,1.,.38);return;}
  if(showGrid<.5)discard;
  if(outerGuide>.5){
   if(border<.5) discard;
   gl_FragColor=vec4(.70,.65,.92,.35*layerAlpha);return;
  }
  gl_FragColor=border>.5?vec4(.34,.31,.49,.96*layerAlpha):vec4(vec3(.64,.61,.81)*vLight,.96*layerAlpha);
  return;
 }
 c.rgb*=vLight*brightness*(1.-showGrid*border*.25);
 c.rgb=mix(c.rgb,vec3(.24,.81,1.),marked*.32);
 c.a=max(c.a*layerAlpha,marked*.36);
 gl_FragColor=c;
}`;
function compileShader(type, src) {
  let s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
    throw Error(gl.getShaderInfoLog(s));
  return s;
}
function shaderProgram(fs) {
  let p = gl.createProgram();
  gl.attachShader(p, compileShader(gl.VERTEX_SHADER, vertexShader));
  gl.attachShader(p, compileShader(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(p));
  return {
    program: p,
    p: gl.getAttribLocation(p, "p"),
    uv: gl.getAttribLocation(p, "uv"),
    lit: gl.getAttribLocation(p, "lit"),
    bounds: gl.getAttribLocation(p, "bounds"),
    outerGuide: gl.getUniformLocation(p, "outerGuide"),
    vp: gl.getUniformLocation(p, "vp"),
    tex: gl.getUniformLocation(p, "tex"),
    sel: gl.getUniformLocation(p, "sel"),
    brightness: gl.getUniformLocation(p, "brightness"),
    showGrid: gl.getUniformLocation(p, "showGrid"),
    layerAlpha: gl.getUniformLocation(p, "layerAlpha"),
  };
}
function initGL() {
  if (new URLSearchParams(location.search).get("renderer") === "cpu") {
    initSoftware();
    return;
  }
  try {
    gl = glCanvas.getContext("webgl", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      preserveDrawingBuffer: true,
    });
    if (!gl) {
      initSoftware();
      return;
    }
    gpu = {
      normal: shaderProgram(fragmentShader),
      buffer: gl.createBuffer(),
      texture: gl.createTexture(),
      selection: gl.createTexture(),
      groups: [],
    };
    for (const tex of [gpu.texture, gpu.selection]) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    rebuildModel();
    updateSelectionTexture();
    composite();
    resizeGL();
  } catch (e) {
    console.warn("WebGL no disponible, se activa Canvas 2D:", e);
    gpu = null;
    gl = null;
    const previous = glCanvas,
      other = document.createElement("canvas");
    other.id = "glCanvas";
    other.setAttribute("aria-label", "Personaje Minecraft en 3D");
    previous.parentNode.replaceChild(other, previous);
    glCanvas = other;
    setupCanvasEvents(glCanvas);
    initSoftware();
  }
}
function pushFace(dst, corners, rc, luminance, part) {
  const rect = rc,
    uv = [
      [rect.x / 64, rect.y / 64],
      [(rect.x + rect.w) / 64, rect.y / 64],
      [(rect.x + rect.w) / 64, (rect.y + rect.h) / 64],
      [rect.x / 64, (rect.y + rect.h) / 64],
    ];
  for (const j of [0, 2, 1, 0, 3, 2])
    dst.push(
      ...corners[j],
      ...uv[j],
      luminance,
      rc.x,
      rc.y,
      rc.x + rc.w - 1,
      rc.y + rc.h - 1,
    );
}
function meshCube(dst, box, outer = false) {
  const polys = softwareCorners(box, outer);
  const light = [1, 0.63, 0.77, 0.86, 1.16, 0.53],
    rects = rectsFor(box, outer);
  for (let j = 0; j < 6; j++)
    pushFace(dst, polys[j], rects[j], light[j], box.index);
}
function rebuildModel() {
  if (software) {
    scheduleRender();
    return;
  }
  if (!gpu) return;
  gpu.groups = [];
  let offset = 0,
    flat = [];
  for (const target of ["base", "outer"]) {
    for (let i = 0; i < 6; i++) {
      const sub = [];
      meshCube(sub, partState(i), target === "outer");
      flat.push(...sub);
      gpu.groups.push({ target, part: i, offset, count: sub.length / 10 });
      offset += sub.length / 10;
    }
  }
  gpu.vertexCount = offset;
  gl.bindBuffer(gl.ARRAY_BUFFER, gpu.buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(flat), gl.STATIC_DRAW);
  scheduleRender();
}
function updateSelectionTexture() {
  if (software) {
    scheduleRender();
    return;
  }
  if (!gpu) return;
  const arr = (gpu.maskBytes ||= new Uint8Array(PIXELS * 4));
  arr.fill(0);
  const mask = displayMask();
  if (mask)
    for (let i = 0; i < PIXELS; i++)
      if (mask[i]) arr.set([255, 255, 255, 255], i * 4);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, gpu.selection);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    64,
    64,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    arr,
  );
  scheduleRender();
}
function normalize(v) {
  let s = Math.hypot(...v) || 1;
  return v.map((x) => x / s);
}
function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function dot(a, b) {
  return a.reduce((v, x, i) => v + x * b[i], 0);
}
function lookAt(eye, target, up) {
  let z = normalize(eye.map((v, i) => v - target[i])),
    x = normalize(cross(up, z)),
    y = cross(z, x);
  return [
    x[0],
    y[0],
    z[0],
    0,
    x[1],
    y[1],
    z[1],
    0,
    x[2],
    y[2],
    z[2],
    0,
    -dot(x, eye),
    -dot(y, eye),
    -dot(z, eye),
    1,
  ];
}
function persp(fov, aspect, near, far) {
  let f = 1 / Math.tan(fov / 2),
    nf = 1 / (near - far);
  return [
    f / aspect,
    0,
    0,
    0,
    0,
    f,
    0,
    0,
    0,
    0,
    (far + near) * nf,
    -1,
    0,
    0,
    2 * far * near * nf,
    0,
  ];
}
function mul(a, b) {
  let r = new Array(16).fill(0);
  for (let c = 0; c < 4; c++)
    for (let row = 0; row < 4; row++)
      for (let k = 0; k < 4; k++)
        r[c * 4 + row] += a[k * 4 + row] * b[c * 4 + k];
  return r;
}
function cameraMatrix() {
  return new Float32Array(
    mul(
      persp(
        Math.PI / 4,
        glCanvas.width / Math.max(1, glCanvas.height),
        0.1,
        500,
      ),
      lookAt(cameraEye(), cameraTarget, [0, 1, 0]),
    ),
  );
}
function enableProgram(p) {
  gl.useProgram(p.program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gpu.buffer);
  for (const [loc, size, offset] of [
    [p.p, 3, 0],
    [p.uv, 2, 12],
    [p.lit, 1, 20],
    [p.bounds, 4, 24],
  ])
    if (loc >= 0) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 40, offset);
    }
  gl.uniformMatrix4fv(p.vp, false, cameraMatrix());
}
function drawGroups() {
  const p = gpu.normal;
  enableProgram(p);
  {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, gpu.texture);
    gl.uniform1i(p.tex, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, gpu.selection);
    gl.uniform1i(p.sel, 1);
    gl.uniform1f(p.brightness, viewLight);
  }
  for (const g of gpu.groups) {
    const alpha = viewAlpha(g.target, g.part);
    if (!alpha) continue;
    gl.uniform1f(p.outerGuide, g.target === "outer" ? 1 : 0);
    gl.uniform1f(
      p.showGrid,
      grid && g.target === layers[activeLayer]?.target ? 1 : 0,
    );
    gl.uniform1f(p.layerAlpha, alpha);
    gl.drawArrays(gl.TRIANGLES, g.offset, g.count);
  }
}
function drawGL() {
  if (software) {
    drawSoftware();
    return;
  }
  if (!gpu) return;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, glCanvas.width, glCanvas.height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(
    gl.SRC_ALPHA,
    gl.ONE_MINUS_SRC_ALPHA,
    gl.ONE,
    gl.ONE_MINUS_SRC_ALPHA,
  );
  drawGroups();
  gl.disable(gl.BLEND);
  drawCursor();
}
function scheduleRender() {
  if (!renderQueued) {
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      if (view !== "2d") drawGL();
      syncFromPrimary();
    });
  }
}
function resizeGL() {
  const w = Math.max(1, Math.round(glCanvas.clientWidth * renderScale())),
    h = Math.max(1, Math.round(glCanvas.clientHeight * renderScale()));
  if (cursorCanvas.width !== w || cursorCanvas.height !== h) {
    cursorCanvas.width = w;
    cursorCanvas.height = h;
  }
  updateAtlasTransform();
  drawCursor();
  if (software) {
    if (glCanvas.width !== w || glCanvas.height !== h) {
      glCanvas.width = w;
      glCanvas.height = h;
    }
    scheduleRender();
    return;
  }
  if (!gpu) return;
  if (glCanvas.width === w && glCanvas.height === h) return;
  glCanvas.width = w;
  glCanvas.height = h;
  scheduleRender();
}
// Exact ray/face intersection: cursor and brush address the very same UV texel.
// This avoids readPixels latency, colour quantisation and antialiasing errors.
function cameraEye() {
  return [
    cameraTarget[0] + Math.sin(yaw) * Math.cos(pitch) * zoom,
    cameraTarget[1] + Math.sin(pitch) * zoom,
    cameraTarget[2] + Math.cos(yaw) * Math.cos(pitch) * zoom,
  ];
}
function cameraBasis() {
  const eye = cameraEye(),
    front = normalize(cameraTarget.map((v, k) => v - eye[k])),
    right = normalize(cross(front, [0, 1, 0]));
  return { eye, front, right, up: cross(right, front) };
}
function screenPlanePoint(clientX, clientY, planePoint = cameraTarget) {
  const bounds = glCanvas.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return null;
  const nx = ((clientX - bounds.left) / bounds.width) * 2 - 1,
    ny = 1 - ((clientY - bounds.top) / bounds.height) * 2,
    aspect = bounds.width / bounds.height;
  const { eye, front, right, up } = cameraBasis(),
    scale = Math.tan(Math.PI / 8);
  const ray = normalize(
    front.map(
      (v, i) => v + right[i] * nx * aspect * scale + up[i] * ny * scale,
    ),
  );
  const denom = dot(ray, front);
  if (Math.abs(denom) < 1e-6) return null;
  const dist =
    dot(
      planePoint.map((v, i) => v - eye[i]),
      front,
    ) / denom;
  return eye.map((v, i) => v + ray[i] * dist);
}
function hitWorld(hit) {
  if (!hit) return cameraTarget;
  const box = partState(hit.part),
    corners = softwareCorners(box, hit.face.target === "outer")[hit.fi],
    r = hit.face;
  return lerpVertex(
    corners,
    (hit.x - r.x + 0.5) / r.w,
    (hit.y - r.y + 0.5) / r.h,
  );
}
function panCamera(dx, dy) {
  const { right, up } = cameraBasis(),
    unit =
      (2 * zoom * Math.tan(Math.PI / 8)) / Math.max(1, glCanvas.clientHeight);
  cameraTarget = cameraTarget.map(
    (v, i) => v + unit * (-dx * right[i] + dy * up[i]),
  );
  scheduleRender();
}
function zoomCameraAt(clientX, clientY, delta) {
  if (!Number.isFinite(delta)) return;
  const next = Math.max(10, Math.min(250, zoom * Math.exp(delta * 0.0012)));
  if (next === zoom) return;
  const hit = pickFromClient(clientX, clientY),
    plane = hit ? rayPlaneHit(clientX, clientY, hit) : cameraTarget,
    before = screenPlanePoint(clientX, clientY, plane);
  zoom = next;
  const after = screenPlanePoint(clientX, clientY, plane);
  if (before && after)
    cameraTarget = cameraTarget.map((v, i) => v + before[i] - after[i]);
  scheduleRender();
}
function updateAtlasTransform() {
  const stage = $("mainView"),
    half = view === "split";
  const stacked = half && refShown();
  const base = Math.max(
    60,
    Math.min(
      (half && !stacked ? stage.clientWidth / 2 : stage.clientWidth) - 26,
      stacked ? stage.clientHeight / 2 - 14 : stage.clientHeight - 85,
    ),
  );
  const dimension = base * uvZoom;
  // El atlas ampliado solo debe responder dentro de su mitad del visor.
  const inset = Math.max(0, dimension / 2 - stage.clientWidth / 4 - uvPan[0]);
  atlas.style.clipPath = stacked
    ? "inset(" +
      Math.max(0, dimension / 2 - stage.clientHeight / 4 - uvPan[1]) +
      "px 0 0 0)"
    : half && inset
      ? "inset(0 0 0 " + inset + "px)"
      : "none";
  atlas.style.width = atlas.style.height = dimension + "px";
  atlas.style.left = half && !stacked ? "75%" : "50%";
  atlas.style.top = stacked ? "75%" : "50%";
  atlas.style.transform = `translate(calc(-50% + ${uvPan[0]}px),calc(-50% + ${uvPan[1]}px))`;
}
function zoomUVAt(e) {
  e.preventDefault();
  const rect = atlas.getBoundingClientRect();
  if (!rect.width) return;
  const prev = uvZoom,
    next = Math.max(0.4, Math.min(16, prev * Math.exp(-e.deltaY * 0.0012)));
  if (prev === next) return;
  const cx = rect.left + rect.width / 2,
    cy = rect.top + rect.height / 2;
  uvPan[0] += (e.clientX - cx) * (1 - next / prev);
  uvPan[1] += (e.clientY - cy) * (1 - next / prev);
  uvZoom = next;
  updateAtlasTransform();
}
function panUV(dx, dy) {
  uvPan[0] += dx;
  uvPan[1] += dy;
  updateAtlasTransform();
  syncFromPrimary();
}
function pickFromClient(clientX, clientY, target = currentTarget()) {
  const bounds = glCanvas.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return null;
  const mx = (clientX - bounds.left) / bounds.width,
    my = (clientY - bounds.top) / bounds.height;
  if (mx < 0 || mx > 1 || my < 0 || my > 1) return null;
  const { eye: origin, front, right, up } = cameraBasis();
  const aspect = glCanvas.width / Math.max(1, glCanvas.height),
    scale = Math.tan(Math.PI / 8);
  const xx = (mx * 2 - 1) * aspect * scale,
    yy = (1 - my * 2) * scale;
  const direction = normalize(
    front.map((v, k) => v + right[k] * xx + up[k] * yy),
  );
  const isOuter = target === "outer";
  let best = null,
    bestDist = Infinity;
  for (let i = 0; i < 6; i++) {
    // Si aún se ve la otra capa de la pieza oculta, impide pintar a través de ella.
    const hidden = !viewAlpha(target, i);
    if (hidden && !viewAlpha(isOuter ? "base" : "outer", i)) continue;
    const b = partState(i),
      quad = softwareCorners(b, hidden ? !isOuter : isOuter),
      rects = rectsFor(b, isOuter);
    for (let fi = 0; fi < 6; fi++) {
      const corners = quad[fi],
        a = corners[0],
        ab = corners[1].map((v, k) => v - a[k]),
        ad = corners[3].map((v, k) => v - a[k]);
      const normal = cross(ab, ad),
        denom = dot(normal, direction);
      if (denom <= 1e-8) continue; // the stored polygon normals point inward
      const t =
        dot(
          normal,
          a.map((v, k) => v - origin[k]),
        ) / denom;
      if (t <= 0 || t >= bestDist) continue;
      const hit = origin.map((v, k) => v + direction[k] * t),
        delta = hit.map((v, k) => v - a[k]);
      const u = dot(delta, ab) / dot(ab, ab),
        v = dot(delta, ad) / dot(ad, ad);
      if (u < -0.00001 || v < -0.00001 || u > 1.00001 || v > 1.00001) continue;
      const r = rects[fi],
        px =
          r.x +
          Math.min(
            r.w - 1,
            Math.max(0, Math.floor(Math.max(0, u - 0.00000001) * r.w)),
          ),
        py =
          r.y +
          Math.min(
            r.h - 1,
            Math.max(0, Math.floor(Math.max(0, v - 0.00000001) * r.h)),
          );
      best = hidden
        ? null
        : {
            x: px,
            y: py,
            part: i,
            face: { ...r, part: i, fi, target },
            fi,
            depth: t,
          };
      bestDist = t;
    }
  }
  return best;
}
function pick3D(event) {
  return pickFromClient(event.clientX, event.clientY);
}
function drawCursor() {
  if (!cursorCtx || !cursorCanvas) return;
  const ctx = cursorCtx;
  ctx.clearRect(0, 0, cursorCanvas.width, cursorCanvas.height);
  if (
    drag &&
    (drag.kind === "select" || drag.kind === "lasso") &&
    drag.mode === "3d"
  ) {
    const bounds = glCanvas.getBoundingClientRect(),
      place = (p) => [
        ((p[0] - bounds.left) * cursorCanvas.width) / Math.max(1, bounds.width),
        ((p[1] - bounds.top) * cursorCanvas.height) /
          Math.max(1, bounds.height),
      ];
    const pts = (
      drag.kind === "select"
        ? [
            [drag.screenStart[0], drag.screenStart[1]],
            [drag.screenLast[0], drag.screenStart[1]],
            drag.screenLast,
            [drag.screenStart[0], drag.screenLast[1]],
          ]
        : drag.screenPoints
    ).map(place);
    if (pts.length > 1) {
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#9aeaff";
      ctx.fillStyle = "rgba(55,170,245,.11)";
      ctx.beginPath();
      ctx.moveTo(...pts[0]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(...pts[i]);
      if (drag.kind === "select") ctx.closePath();
      ctx.stroke();
      if (drag.kind === "select") ctx.fill();
      ctx.restore();
    }
  }
  if (
    floating ||
    view === "2d" ||
    !hover ||
    !hover.face ||
    !viewAlpha(hover.face.target, hover.part)
  )
    return;
  const b = partState(hover.part),
    corners = softwareCorners(b, hover.face.target === "outer")[
      hover.fi ?? hover.face.fi
    ];
  if (!corners) return;
  const r = hover.face,
    m = cameraMatrix(),
    span = tool === "pixels" ? 1 : brushSize;
  if (tool === "stamp" && clipboard) {
    const colors = [];
    forStampPixels(hover, (px, py, pixel) => {
      const u0 = (px - r.x) / r.w,
        v0 = (py - r.y) / r.h,
        u1 = (px - r.x + 1) / r.w,
        v1 = (py - r.y + 1) / r.h;
      const pts = [
        [u0, v0],
        [u1, v0],
        [u1, v1],
        [u0, v1],
      ].map(([u, v]) => projectVertex(lerpVertex(corners, u, v), m));
      if (pts.some((v) => !v)) return;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (const pt of pts.slice(1)) ctx.lineTo(pt.x, pt.y);
      ctx.closePath();
      ctx.fillStyle = `rgba(${pixel[0]},${pixel[1]},${pixel[2]},${Math.min(0.6, (pixel[3] / 255) * 0.55)})`;
      ctx.fill();
      ctx.strokeStyle = "#ffe08a";
      ctx.lineWidth = 1;
      ctx.stroke();
    });
    return;
  }
  const radius = Math.floor((span - 1) / 2);
  for (let oy = 0; oy < span; oy++)
    for (let ox = 0; ox < span; ox++) {
      const px = hover.x + ox - radius,
        py = hover.y + oy - radius;
      if (
        !faceFilter(px, py, r) ||
        (tool !== "pixels" && selection && !selection[py * 64 + px])
      )
        continue;
      const u0 = (px - r.x) / r.w,
        v0 = (py - r.y) / r.h,
        u1 = (px - r.x + 1) / r.w,
        v1 = (py - r.y + 1) / r.h;
      const points = [
        [u0, v0],
        [u1, v0],
        [u1, v1],
        [u0, v1],
      ].map(([u, v]) => projectVertex(lerpVertex(corners, u, v), m));
      if (points.some((p) => !p)) continue;
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (const p of points.slice(1)) ctx.lineTo(p.x, p.y);
      ctx.closePath();
      ctx.fillStyle = "rgba(255,224,121,.23)";
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, Math.min(3, cursorCanvas.width / 400));
      ctx.strokeStyle = "#161923";
      ctx.stroke();
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = "#ffe08a";
      ctx.stroke();
    }
}
