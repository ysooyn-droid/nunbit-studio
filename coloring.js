"use strict";

const $ = (name) => document.getElementById("coloring-" + name);
if (new URLSearchParams(location.search).get("from") === "camera") {
  $("home").href = "./camera-studio/";
  $("back").href = "./camera-studio/#activities";
}
const colors = [
  ["장밋빛", "#db6888"], ["살구", "#eea16e"], ["노랑", "#e5bd43"], ["연두", "#a0bf62"],
  ["민트", "#5fb693"], ["하늘", "#63aec7"], ["푸른 보라", "#858ac6"], ["라일락", "#aa76b8"],
];
const maxBytes = 25 * 1024 * 1024;
const maxSide = 6000;
const maxPixels = 16_000_000;
const previewSide = 1600;

const outline = $("outline");
const sheet = $("sheet");
const paint = $("paint").getContext("2d");
const draft = $("draft").getContext("2d");
let database;
let drawings = [];
let current;
let sourceUrl;
let thumbnailUrls = [];
let busy = false;
let color = colors[0][1];
let strokes = [];
let activeStroke;
let exportedStroke;
let draftFrame;
let statusTimer;
let camera;
let cameraEnabled = false;
let cameraRequest = 0;
const cameraSetup = document.getElementById("camera-gaze-setup");
const cameraSession = {
  el: { surface: sheet },
  running: false,
  cameraPreparing: false,
  resume() {
    this.running = true;
    refreshCameraControls();
  },
  pause() {
    this.running = false;
    camera.lose(false);
    refreshCameraControls();
  },
  leave: finishStroke,
  cameraPoint(clientX, clientY) {
    if (busy || !current) return;
    const [x, y] = position(clientX, clientY, sheet.getBoundingClientRect());
    if (!activeStroke) beginStroke(x, y, null, false);
    else if (!appendPoint(x, y)) return;
    queueDraft();
  },
};

function refreshCameraControls() {
  $("camera").textContent = cameraEnabled ? "카메라 끄기" : "전면 카메라 켜기";
  const showActions = cameraEnabled && camera && !cameraSession.cameraPreparing;
  $("camera-pause").hidden = !showActions;
  $("camera-pause").textContent = cameraSession.running ? "일시정지" : "채색 재개";
  $("camera-recalibrate").hidden = !showActions;
  $("hover").disabled = cameraEnabled;
}

async function startCamera() {
  if (busy || !current || cameraEnabled) return;
  if (location.protocol === "file:" || !window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    showStatus("전면 카메라를 사용하려면 Chrome에서 앱의 HTTPS 주소를 직접 열어 주세요.", true);
    return;
  }
  finishStroke();
  showStatus("");
  cameraEnabled = true;
  const request = ++cameraRequest;
  refreshCameraControls();
  $("camera").closest(".coloring-work-controls").scrollIntoView({ block: "start" });
  try {
    if (!camera) {
      cameraSetup.hidden = false;
      document.getElementById("camera-gaze-status").textContent = "카메라 기능을 불러오는 중이에요.";
      const { StudioCamera } = await import("./camera-studio/gaze-assets/studio-camera.js");
      if (request !== cameraRequest) return;
      camera = new StudioCamera(cameraSession, refreshCameraControls, (message) => showStatus(message, true));
      document.getElementById("camera-gaze-cancel").onclick = stopCamera;
    }
    camera.prepare();
  } catch {
    if (request !== cameraRequest) return;
    stopCamera();
    showStatus("카메라 실행 파일을 불러오지 못했어요. 새로고침한 뒤 다시 시도해 주세요.", true);
  }
}

function stopCamera() {
  if (!cameraEnabled) return;
  cameraRequest++;
  cameraEnabled = false;
  cameraSession.running = false;
  camera?.suspend();
  cameraSetup.hidden = true;
  refreshCameraControls();
}

function openLibrary() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("nunbit-pastel", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("drawings", { keyPath: "id", autoIncrement: true });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function libraryRequest(mode, operation) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("drawings", mode);
    const request = operation(transaction.objectStore("drawings"));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

function refreshControls() {
  const disabled = busy || !database;
  $("first-upload").disabled = disabled;
  $("upload").disabled = disabled;
  $("delete").disabled = disabled;
  $("file").disabled = disabled;
  $("delete").hidden = !current;
  $("upload").hidden = drawings.length === 0;
  $("export").disabled = busy;
  $("camera").disabled = busy;
  $("undo").disabled = busy || !strokes.length;
  $("clear").disabled = busy || !strokes.length;
  for (const button of $("library").querySelectorAll("button")) {
    button.disabled = disabled;
    button.setAttribute("aria-pressed", String(Number(button.dataset.id) === current?.id));
  }
}

function showStatus(message, error = false) {
  const status = $("status");
  clearTimeout(statusTimer);
  status.textContent = message;
  status.dataset.error = String(error);
  if (message && !error) statusTimer = setTimeout(() => showStatus(""), 4500);
}

async function withBusy(fallback, operation) {
  if (busy) return;
  finishStroke();
  busy = true;
  refreshControls();
  showStatus("");
  try {
    await operation();
  } catch (error) {
    showStatus(error?.userMessage || fallback, true);
  } finally {
    busy = false;
    refreshControls();
  }
}

function userError(message) {
  return Object.assign(new Error(message), { userMessage: message });
}

function renderLibrary() {
  const list = $("library");
  list.replaceChildren();
  thumbnailUrls.forEach((url) => URL.revokeObjectURL(url));
  thumbnailUrls = [];
  for (const drawing of drawings) {
    const row = document.createElement("li");
    const button = document.createElement("button");
    const image = new Image();
    const label = document.createElement("span");
    button.type = "button";
    button.dataset.id = drawing.id;
    button.title = drawing.name;
    image.alt = "";
    image.src = URL.createObjectURL(drawing.thumbnail);
    thumbnailUrls.push(image.src);
    label.textContent = drawing.name;
    button.append(image, label);
    button.addEventListener("click", () => {
      if (drawing.id === current?.id || !confirmDiscard()) return;
      withBusy("도안을 열 수 없어요.", () => selectDrawing(drawing));
    });
    row.append(button);
    list.append(row);
  }
}

async function selectDrawing(drawing) {
  const url = drawing ? URL.createObjectURL(drawing.original) : null;
  if (drawing) {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
  }

  stopCamera();
  if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  sourceUrl = url;
  current = drawing;
  strokes = [];
  exportedStroke = undefined;
  $("empty").hidden = Boolean(drawing);
  $("editor").hidden = !drawing;
  $("tools").hidden = !drawing;
  if (!drawing) {
    outline.removeAttribute("src");
    for (const context of [paint, draft]) {
      context.canvas.width = 1;
      context.canvas.height = 1;
    }
    return;
  }

  outline.src = url;
  $("name").textContent = drawing.name;
  $("dimensions").textContent = drawing.width + " × " + drawing.height + " px";
  sheet.style.setProperty("--sheet-ratio", drawing.width / drawing.height);
  const scale = Math.min(1, previewSide / Math.max(drawing.width, drawing.height));
  for (const context of [paint, draft]) {
    context.canvas.width = Math.max(1, Math.round(drawing.width * scale));
    context.canvas.height = Math.max(1, Math.round(drawing.height * scale));
  }
}

function pngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("PNG encoding failed")), "image/png");
  });
}

async function registerDrawing(file) {
  if (file.size > maxBytes) {
    throw userError("25 MB 이하의 JPG 또는 PNG 파일을 선택해 주세요.");
  }
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const isJpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
  const isPng = [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => byte === header[i]);
  if (!isJpeg && !isPng) throw userError("JPG 또는 PNG 도안을 선택해 주세요.");

  // Keep the uploaded bytes. Only the library thumbnail is resampled.
  const original = file.slice(0, file.size, isPng ? "image/png" : "image/jpeg");
  const url = URL.createObjectURL(original);
  const image = new Image();
  image.src = url;
  try {
    try {
      await image.decode();
    } catch {
      throw userError("이미지를 열 수 없어요. 다른 JPG 또는 PNG 파일을 선택해 주세요.");
    }
    const { naturalWidth: width, naturalHeight: height } = image;
    if (Math.max(width, height) > maxSide || width * height > maxPixels) {
      throw userError("원본 크기로 저장할 수 있는 도안은 한 변 6,000px, 총 1,600만 화소 이하예요.");
    }
    const scale = Math.min(1, 120 / Math.max(width, height));
    const thumbnail = document.createElement("canvas");
    thumbnail.width = Math.max(1, Math.round(width * scale));
    thumbnail.height = Math.max(1, Math.round(height * scale));
    thumbnail.getContext("2d").drawImage(image, 0, 0, thumbnail.width, thumbnail.height);
    const drawing = {
      name: file.name.replace(/\.[^.]+$/, "").trim() || "선그림",
      original,
      width,
      height,
      thumbnail: await pngBlob(thumbnail),
    };
    drawing.id = await libraryRequest("readwrite", (store) => store.add(drawing));
    drawings.unshift(drawing);
    renderLibrary();
    await selectDrawing(drawing);
    showStatus("도안을 등록했어요.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function hasUnsavedColor() {
  return Boolean(activeStroke) || (strokes.length > 0 && strokes.at(-1) !== exportedStroke);
}

function confirmDiscard() {
  return !hasUnsavedColor() || window.confirm("PNG로 저장하지 않은 채색이 있어요. 현재 채색을 지울까요?");
}

function drawStroke(context, stroke) {
  context.save();
  context.scale(context.canvas.width / current.width, context.canvas.height / current.height);
  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = stroke.color;
  context.fillStyle = stroke.color;
  // A few translucent bands soften the edge. Each path is painted once per band,
  // so moving the pointer slowly does not pile up color inside a single stroke.
  for (const [width, strength] of [[1, 0.20], [0.86, 0.28], [0.68, 0.66]]) {
    context.globalAlpha = stroke.opacity * strength;
    context.lineWidth = stroke.size * width;
    if (stroke.hasLine) {
      context.stroke(stroke.path);
    } else {
      context.beginPath();
      context.arc(stroke.x, stroke.y, context.lineWidth / 2, 0, Math.PI * 2);
      context.fill();
    }
  }
  context.restore();
}

function clearCanvas(context) {
  context.clearRect(0, 0, context.canvas.width, context.canvas.height);
}

function redrawPainting() {
  clearCanvas(paint);
  for (const stroke of strokes) drawStroke(paint, stroke);
  refreshControls();
}

function queueDraft() {
  if (draftFrame) return;
  draftFrame = requestAnimationFrame(() => {
    draftFrame = undefined;
    clearCanvas(draft);
    if (activeStroke) drawStroke(draft, activeStroke);
  });
}

function position(clientX, clientY, rect) {
  return [
    (clientX - rect.left) * current.width / rect.width,
    (clientY - rect.top) * current.height / rect.height,
  ];
}

function beginStroke(x, y, pointerId, hover) {
  const path = new Path2D();
  path.moveTo(x, y);
  activeStroke = {
    pointerId,
    hover,
    x,
    y,
    lastX: x,
    lastY: y,
    path,
    hasLine: false,
    size: Number($("size").value) * Math.min(current.width, current.height) / 100,
    opacity: Number($("opacity").value) / 100,
    color,
  };
}

function startStroke(event, hover) {
  const point = position(event.clientX, event.clientY, sheet.getBoundingClientRect());
  beginStroke(...point, event.pointerId, hover);
  queueDraft();
}

function appendPoint(x, y) {
  if (x === activeStroke.lastX && y === activeStroke.lastY) return false;
  activeStroke.path.lineTo(x, y);
  activeStroke.hasLine = true;
  activeStroke.lastX = x;
  activeStroke.lastY = y;
  return true;
}

function moveStroke(event) {
  const rect = sheet.getBoundingClientRect();
  const points = event.getCoalescedEvents?.();
  for (const point of points?.length ? points : [event]) {
    appendPoint(...position(point.clientX, point.clientY, rect));
  }
  queueDraft();
}

function finishStroke() {
  if (!activeStroke) return;
  strokes.push(activeStroke);
  drawStroke(paint, activeStroke);
  activeStroke = undefined;
  clearCanvas(draft);
  refreshControls();
}

async function exportDrawing() {
  const canvas = document.createElement("canvas");
  canvas.width = current.width;
  canvas.height = current.height;
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  for (const stroke of strokes) drawStroke(context, stroke);
  context.globalCompositeOperation = "multiply";
  await outline.decode();
  context.drawImage(outline, 0, 0, canvas.width, canvas.height);
  const blob = await pngBlob(canvas);
  const url = URL.createObjectURL(blob);
  const download = document.createElement("a");
  download.href = url;
  download.download = current.name + "-파스텔.png";
  document.body.append(download);
  download.click();
  download.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  exportedStroke = strokes.at(-1);
  showStatus("원본 크기 PNG 다운로드를 시작했어요.");
}

for (const [label, value] of colors) {
  const swatch = document.createElement("button");
  swatch.className = "coloring-swatch";
  swatch.type = "button";
  swatch.title = label;
  swatch.setAttribute("aria-label", label);
  swatch.setAttribute("aria-pressed", String(value === color));
  swatch.style.setProperty("--swatch", value);
  swatch.addEventListener("click", () => {
    finishStroke();
    $("palette").querySelector('[aria-pressed="true"]').setAttribute("aria-pressed", "false");
    color = value;
    swatch.setAttribute("aria-pressed", "true");
  });
  $("palette").append(swatch);
}

for (const field of ["size", "opacity"]) {
  $(field).addEventListener("input", () => {
    finishStroke();
    $(field + "-value").value = $(field).value + "%";
  });
}

$("hover").addEventListener("change", finishStroke);
$("camera").addEventListener("click", () => {
  if (cameraEnabled) stopCamera();
  else startCamera();
});
$("camera-pause").addEventListener("click", () => {
  if (cameraSession.running) cameraSession.pause();
  else if (camera.canResume()) cameraSession.resume();
});
$("camera-recalibrate").addEventListener("click", () => {
  cameraSession.pause();
  camera.prepare();
});
document.getElementById("camera-gaze-cancel").onclick = stopCamera;
sheet.addEventListener("pointerdown", (event) => {
  if (!current || busy || cameraEnabled || activeStroke || !event.isPrimary || event.button !== 0) return;
  startStroke(event, false);
  sheet.setPointerCapture(event.pointerId);
});
sheet.addEventListener("pointermove", (event) => {
  if (!current || busy || cameraEnabled || !event.isPrimary) return;
  if (activeStroke?.pointerId === event.pointerId) {
    moveStroke(event);
  } else if (!activeStroke && $("hover").checked && event.pointerType === "mouse" && event.buttons === 0) {
    startStroke(event, true);
  }
});
for (const eventName of ["pointerup", "pointercancel", "lostpointercapture", "pointerleave"]) {
  sheet.addEventListener(eventName, (event) => {
    if (activeStroke?.pointerId === event.pointerId && (eventName !== "pointerleave" || activeStroke.hover)) {
      finishStroke();
    }
  });
}
window.addEventListener("blur", () => {
  if (cameraSession.running) cameraSession.pause();
  else finishStroke();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopCamera();
});
window.addEventListener("pagehide", stopCamera);
window.addEventListener("beforeunload", (event) => {
  if (hasUnsavedColor()) {
    event.preventDefault();
    event.returnValue = "";
  }
});

for (const button of ["first-upload", "upload"]) {
  $(button).addEventListener("click", () => $("file").click());
}
$("file").addEventListener("change", () => {
  const file = $("file").files[0];
  $("file").value = "";
  if (file && confirmDiscard()) {
    withBusy("도안을 등록할 수 없어요. 브라우저 저장 공간을 확인해 주세요.", () => registerDrawing(file));
  }
});
$("delete").addEventListener("click", () => {
  const warning = hasUnsavedColor() ? "\n저장하지 않은 채색도 지워져요." : "";
  if (!window.confirm("‘" + current.name + "’ 도안을 삭제할까요?" + warning)) return;
  withBusy("도안을 삭제할 수 없어요.", async () => {
    await libraryRequest("readwrite", (store) => store.delete(current.id));
    drawings = drawings.filter((drawing) => drawing.id !== current.id);
    renderLibrary();
    await selectDrawing(undefined);
    if (drawings.length) await selectDrawing(drawings[0]);
    showStatus("도안을 삭제했어요.");
  });
});
$("undo").addEventListener("click", () => {
  if (cameraSession.running) cameraSession.pause();
  finishStroke();
  strokes.pop();
  redrawPainting();
});
$("clear").addEventListener("click", () => {
  if (cameraSession.running) cameraSession.pause();
  if (!window.confirm("이 도안에 칠한 색을 모두 지울까요?")) return;
  finishStroke();
  strokes = [];
  exportedStroke = undefined;
  redrawPainting();
});
$("export").addEventListener("click", () => {
  if (cameraSession.running) cameraSession.pause();
  withBusy("PNG를 저장할 수 없어요.", exportDrawing);
});

withBusy("도안 보관함을 열 수 없어요. 이 사이트의 브라우저 저장 권한을 확인해 주세요.", async () => {
  const connection = await openLibrary();
  database = connection;
  try {
    drawings = (await libraryRequest("readonly", (store) => store.getAll())).reverse();
  } catch (error) {
    connection.close();
    database = undefined;
    throw error;
  }
  renderLibrary();
  if (drawings.length) await selectDrawing(drawings[0]);
});
