"use strict";
const colors = [
  "#faf9ff",
  "#c9c9d6",
  "#7a7e8f",
  "#353440",
  "#13131e",
  "#f24b77",
  "#ff7847",
  "#ffcb58",
  "#9ad855",
  "#36b99b",
  "#31ceed",
  "#4590ff",
  "#6553e8",
  "#976bff",
  "#cf64ec",
  "#f98bbb",
];
function setIcon(button, name) {
  const icon = document.createElement("i");
  icon.className = "i-" + name;
  icon.setAttribute("aria-hidden", "true");
  button.replaceChildren(icon);
}
function selectPane(id) {
  document
    .querySelectorAll(".sheets button")
    .forEach((btn) =>
      btn.setAttribute(
        "aria-pressed",
        String(btn.getAttribute("aria-controls") === id),
      ),
    );
  document
    .querySelectorAll(".pane")
    .forEach((pane) => (pane.hidden = pane.id !== id));
  document.querySelector(".inspector .scroll").scrollTop = 0;
}
function focusTool(name) {
  const shape = ["rectangle", "line", "ellipse"].includes(name);
  $("shapeMenuToggle").classList.toggle("active", shape);
  $("shapeMenuToggle").querySelector("small").textContent = shape
    ? TOOL_NAMES[name]
    : "Figuras";
  $("railPasteSelection").classList.toggle("active", name === "stamp");
  const details = $("options");
  const options = {
    gradient: "gradientType",
    eyedrop: "eyedropSource",
    select: "selectFace",
    lasso: "selectFace",
    stamp: "pasteTransformStatus",
    rectangle: "shapeFill",
    ellipse: "shapeFill",
    line: "shapeFill",
    bucket: "patternType",
    replace: "tolerance",
  };
  selectPane("paintPanel");
  const target = options[name];
  if (target) {
    details.open = true;
    if (matchMedia("(min-width: 901px)").matches) {
      const scroll = document.querySelector(".inspector .scroll");
      requestAnimationFrame(() => {
        scroll.scrollTop +=
          $(target).getBoundingClientRect().top -
          scroll.getBoundingClientRect().top -
          58;
      });
    }
  }
}
function placeShapes() {
  const rect = $("shapeMenuToggle").getBoundingClientRect();
  const m = $("shapeMenu");
  m.style.left =
    Math.max(
      6,
      Math.min(
        innerWidth - m.offsetWidth - 8,
        innerWidth > 900 ? rect.right + 9 : rect.left - 15,
      ),
    ) + "px";
  m.style.top =
    Math.max(
      6,
      Math.min(
        innerHeight - m.offsetHeight - 8,
        innerWidth > 900 ? rect.top : rect.bottom + 5,
      ),
    ) + "px";
}
function hideShapes() {
  $("shapeMenu").hidden = true;
  $("shapeMenuToggle").setAttribute("aria-expanded", "false");
}
function bindWorkspace() {
  for (const c of colors) {
    const b = document.createElement("button");
    b.style.background = c;
    b.title = c;
    b.setAttribute("aria-label", "Usar " + c);
    b.onclick = () => {
      fg = c;
      $("foreground").value = c;
      syncColorSwatches();
      recentColor(c);
    };
    $("palette").append(b);
  }
  for (const b of document.querySelectorAll(".sheets button"))
    b.onclick = () => selectPane(b.getAttribute("aria-controls"));
  document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest("#shapeMenu,#shapeMenuToggle")) hideShapes();
  });
  document.addEventListener(
    "keydown",
    (e) => {
      if (
        e.key === "Escape" &&
        (!$("shapeMenu").hidden || !$("fxColorPicker").hidden)
      ) {
        e.preventDefault();
        hideShapes();
        closeFxColor(false);
      }
    },
    true,
  );
  window.addEventListener("resize", hideShapes);
  document.querySelector(".tool-rail").addEventListener("scroll", hideShapes);
  for (const s of document.querySelectorAll("input[type=range]")) {
    const sync = () =>
      s.style.setProperty(
        "--amount",
        ((s.value - s.min) / (s.max - s.min)) * 100 + "%",
      );
    s.addEventListener("input", sync);
    sync();
  }
  for (const b of document.querySelectorAll("button[data-color-for]"))
    b.setAttribute("aria-label", b.title || "Elegir color");
  $("gridToggle").setAttribute("aria-pressed", "true");
  $("gridToggle").addEventListener("click", () =>
    $("gridToggle").setAttribute("aria-pressed", String(grid)),
  );
  $("railPasteSelection").addEventListener("click", () => {
    if (clipboard && !clip11) focusTool("stamp");
  });
  $("importDialog").addEventListener("click", (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (
      e.target === e.currentTarget &&
      (e.clientX < box.left ||
        e.clientX > box.right ||
        e.clientY < box.top ||
        e.clientY > box.bottom)
    )
      e.currentTarget.close();
  });
}
