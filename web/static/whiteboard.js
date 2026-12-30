/* ============================================================
   智慧分身 · 白板
   无限画布 · 手绘风 · 悬浮工具栏 · 本地持久化
   ============================================================ */

const Whiteboard = {
  canvas: null,
  ctx: null,
  overlay: null,
  stage: null,
  toolbar: null,
  zoomEl: null,
  width: 0,
  height: 0,
  dpr: 1,
  _raf: 0,
  _saveTimer: null,

  state: {
    tool: "select",
    color: "ink",
    camera: { x: 0, y: 0, zoom: 1 },
    shapes: {},
    order: [],
    selectedIds: new Set(),
    drag: null,
    isSpacePressed: false,
    editingId: null,
  },

  STORAGE_KEY: "smart-avatar-whiteboard-v1",

  init() {
    this.canvas = document.querySelector("#whiteboard-canvas");
    this.overlay = document.querySelector("#whiteboard-overlay");
    this.stage = document.querySelector(".whiteboard-stage");
    this.toolbar = document.querySelector(".whiteboard-toolbar");
    this.zoomEl = document.querySelector("#wb-zoom-level");
    if (!this.canvas || !this.overlay) return;

    this.ctx = this.canvas.getContext("2d");
    this.load();
    this.bindEvents();
    this.resize();
    this.updateToolbar();
    this.updateZoomLabel();
    this.render();
  },

  onEnter() {
    this.resize();
    this.updateOverlay();
    this.render();
  },

  onLeave() {
    this.stopTextEdit();
    this.save();
  },

  isActive() {
    return document.querySelector("#tab-whiteboard")?.classList.contains("is-active");
  },

  /* ===== 尺寸 ===== */
  resize() {
    if (!this.stage || !this.canvas) return;
    const rect = this.stage.getBoundingClientRect();
    this.width = rect.width;
    this.height = rect.height;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(this.width * this.dpr));
    this.canvas.height = Math.max(1, Math.floor(this.height * this.dpr));
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.render();
  },

  /* ===== 坐标变换 ===== */
  toWorld(sx, sy) {
    const z = this.state.camera.zoom;
    return {
      x: this.state.camera.x + sx / z,
      y: this.state.camera.y + sy / z,
    };
  },

  toScreen(wx, wy) {
    const z = this.state.camera.zoom;
    return {
      x: (wx - this.state.camera.x) * z,
      y: (wy - this.state.camera.y) * z,
    };
  },

  /* ===== 事件绑定 ===== */
  bindEvents() {
    /* 工具 */
    this.toolbar?.querySelectorAll("[data-wb-tool]").forEach((btn) => {
      btn.addEventListener("click", () => this.setTool(btn.dataset.wbTool));
    });
    this.toolbar?.querySelectorAll("[data-wb-color]").forEach((btn) => {
      btn.addEventListener("click", () => this.setColor(btn.dataset.wbColor));
    });

    /* 缩放 */
    document.querySelector("#wb-zoom-in")?.addEventListener("click", () => this.zoomBy(1.15));
    document.querySelector("#wb-zoom-out")?.addEventListener("click", () => this.zoomBy(0.87));
    document.querySelector("#wb-zoom-fit")?.addEventListener("click", () => this.fitToContent());
    document.querySelector("#wb-clear")?.addEventListener("click", () => this.clearCanvas());

    /* 画布交互 */
    this.canvas.addEventListener("pointerdown", (e) => this.onPointerDown(e));
    window.addEventListener("pointermove", (e) => this.onPointerMove(e));
    window.addEventListener("pointerup", (e) => this.onPointerUp(e));
    this.canvas.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
    this.canvas.addEventListener("dblclick", (e) => this.onDoubleClick(e));

    /* 键盘 */
    window.addEventListener("keydown", (e) => this.onKeyDown(e));
    window.addEventListener("keyup", (e) => {
      if (e.code === "Space") {
        this.state.isSpacePressed = false;
        this.updateCursor();
      }
    });

    /* 窗口 */
    window.addEventListener("resize", () => this.resize());
  },

  /* ===== 工具 / 颜色切换 ===== */
  setTool(tool) {
    this.state.tool = tool;
    this.stopTextEdit();
    this.updateToolbar();
    this.updateCursor();
  },

  setColor(color) {
    this.state.color = color;
    this.updateToolbar();
  },

  updateToolbar() {
    if (!this.toolbar) return;
    this.toolbar.querySelectorAll("[data-wb-tool]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.wbTool === this.state.tool);
    });
    this.toolbar.querySelectorAll("[data-wb-color]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.wbColor === this.state.color);
    });
  },

  updateCursor() {
    if (!this.canvas) return;
    if (this.state.isSpacePressed) {
      this.canvas.style.cursor = "grab";
      return;
    }
    const map = {
      select: "default",
      rectangle: "crosshair",
      ellipse: "crosshair",
      diamond: "crosshair",
      line: "crosshair",
      arrow: "crosshair",
      pencil: "crosshair",
      text: "text",
      note: "crosshair",
      eraser: "none",
    };
    this.canvas.style.cursor = map[this.state.tool] || "default";
  },

  /* ===== 指针事件 ===== */
  onPointerDown(e) {
    if (!this.isActive()) return;
    if (e.button !== 0 && e.button !== 1) return;

    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const world = this.toWorld(sx, sy);

    /* 中键或 Space 按住 → 平移 */
    if (e.button === 1 || this.state.isSpacePressed) {
      this.state.drag = {
        mode: "pan",
        startScreen: { x: sx, y: sy },
        startCamera: { ...this.state.camera },
      };
      this.canvas.setPointerCapture(e.pointerId);
      this.canvas.style.cursor = "grabbing";
      return;
    }

    this.stopTextEdit();

    if (this.state.tool === "select") {
      const handle = this.hitHandle(world.x, world.y);
      if (handle) {
        this.state.drag = {
          mode: "resize",
          handle,
          startWorld: { ...world },
          startShape: { ...this.state.shapes[handle.id] },
        };
        this.canvas.setPointerCapture(e.pointerId);
        return;
      }

      const shape = this.hitTest(world.x, world.y);
      if (shape) {
        if (!e.shiftKey) this.state.selectedIds = new Set([shape.id]);
        else if (this.state.selectedIds.has(shape.id)) this.state.selectedIds.delete(shape.id);
        else this.state.selectedIds.add(shape.id);
        this.state.drag = {
          mode: "move",
          startWorld: { ...world },
          startPositions: this.getSelectedPositions(),
        };
        this.canvas.setPointerCapture(e.pointerId);
      } else {
        if (!e.shiftKey) this.state.selectedIds.clear();
        this.state.drag = {
          mode: "selectBox",
          startWorld: { ...world },
          currentWorld: { ...world },
        };
        this.canvas.setPointerCapture(e.pointerId);
      }
    } else if (["rectangle", "ellipse", "diamond", "line", "arrow", "pencil"].includes(this.state.tool)) {
      const shape = this.createShape(this.state.tool, world.x, world.y);
      this.state.selectedIds = new Set([shape.id]);
      this.state.drag = {
        mode: "create",
        shapeId: shape.id,
        startWorld: { ...world },
      };
      this.canvas.setPointerCapture(e.pointerId);
    } else if (this.state.tool === "text") {
      const shape = this.createShape("text", world.x, world.y);
      this.state.selectedIds = new Set([shape.id]);
      this.render();
      this.startTextEdit(shape);
    } else if (this.state.tool === "note") {
      const shape = this.createShape("note", world.x, world.y);
      this.state.selectedIds = new Set([shape.id]);
      this.render();
      this.startNoteEdit(shape);
    } else if (this.state.tool === "eraser") {
      this.state.drag = { mode: "erase" };
      this.eraseAt(world.x, world.y);
      this.canvas.setPointerCapture(e.pointerId);
    }

    this.render();
  },

  onPointerMove(e) {
    if (!this.isActive()) return;

    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const world = this.toWorld(sx, sy);

    if (!this.state.drag) {
      this.updateHoverCursor(world.x, world.y);
      return;
    }

    const drag = this.state.drag;
    switch (drag.mode) {
      case "pan": {
        const dx = (sx - drag.startScreen.x) / this.state.camera.zoom;
        const dy = (sy - drag.startScreen.y) / this.state.camera.zoom;
        this.state.camera.x = drag.startCamera.x - dx;
        this.state.camera.y = drag.startCamera.y - dy;
        break;
      }
      case "create": {
        const shape = this.state.shapes[drag.shapeId];
        if (!shape) break;
        if (["rectangle", "ellipse", "diamond"].includes(shape.type)) {
          shape.x = Math.min(drag.startWorld.x, world.x);
          shape.y = Math.min(drag.startWorld.y, world.y);
          shape.w = Math.abs(world.x - drag.startWorld.x);
          shape.h = Math.abs(world.y - drag.startWorld.y);
        } else if (["line", "arrow"].includes(shape.type)) {
          shape.points = [drag.startWorld, { x: world.x, y: world.y }];
        } else if (shape.type === "pencil") {
          const last = shape.points[shape.points.length - 1];
          const threshold = 2 / this.state.camera.zoom;
          if (!last || Math.hypot(world.x - last.x, world.y - last.y) > threshold) {
            shape.points.push({ x: world.x, y: world.y });
          }
        }
        break;
      }
      case "move": {
        const dx = world.x - drag.startWorld.x;
        const dy = world.y - drag.startWorld.y;
        for (const id of this.state.selectedIds) {
          const pos = drag.startPositions[id];
          const shape = this.state.shapes[id];
          if (!shape || !pos) continue;
          if (["pencil", "line", "arrow"].includes(shape.type)) {
            shape.points = pos.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
          } else {
            shape.x = pos.x + dx;
            shape.y = pos.y + dy;
          }
        }
        break;
      }
      case "resize": {
        this.resizeShape(drag.handle, drag.startShape, drag.startWorld, world);
        break;
      }
      case "selectBox": {
        drag.currentWorld = { ...world };
        break;
      }
      case "erase": {
        this.eraseAt(world.x, world.y);
        break;
      }
    }

    this.render();
  },

  onPointerUp(e) {
    if (!this.isActive()) return;
    if (!this.state.drag) return;

    const drag = this.state.drag;
    if (drag.mode === "create") {
      const shape = this.state.shapes[drag.shapeId];
      if (shape) {
        let remove = false;
        if (["rectangle", "ellipse", "diamond"].includes(shape.type)) {
          remove = shape.w < 5 && shape.h < 5;
        } else if (["line", "arrow"].includes(shape.type)) {
          const p = shape.points;
          remove = Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y) < 5;
        } else if (shape.type === "pencil") {
          remove = shape.points.length < 2;
        }
        if (remove) {
          this.deleteShape(shape.id);
          this.state.selectedIds.clear();
        }
      }
    } else if (drag.mode === "selectBox") {
      const x = Math.min(drag.startWorld.x, drag.currentWorld.x);
      const y = Math.min(drag.startWorld.y, drag.currentWorld.y);
      const w = Math.abs(drag.currentWorld.x - drag.startWorld.x);
      const h = Math.abs(drag.currentWorld.y - drag.startWorld.y);
      for (const id of this.state.order) {
        const bounds = this.getBounds(this.state.shapes[id]);
        if (this.rectsIntersect({ x, y, w, h }, bounds)) {
          this.state.selectedIds.add(id);
        }
      }
    }

    this.state.drag = null;
    this.updateCursor();
    this.save();
    this.render();
  },

  onWheel(e) {
    if (!this.isActive()) return;
    e.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const before = this.toWorld(sx, sy);
    const factor = e.deltaY < 0 ? 1.1 : 0.91;
    this.state.camera.zoom = Math.min(5, Math.max(0.1, this.state.camera.zoom * factor));
    const after = this.toWorld(sx, sy);
    this.state.camera.x += before.x - after.x;
    this.state.camera.y += before.y - after.y;
    this.updateZoomLabel();
    this.render();
  },

  onDoubleClick(e) {
    if (!this.isActive()) return;
    if (this.state.tool !== "select") return;
    const rect = this.canvas.getBoundingClientRect();
    const world = this.toWorld(e.clientX - rect.left, e.clientY - rect.top);
    const shape = this.hitTest(world.x, world.y);
    if (shape && shape.type === "text") {
      this.state.selectedIds = new Set([shape.id]);
      this.startTextEdit(shape);
    } else if (shape && shape.type === "note") {
      this.state.selectedIds = new Set([shape.id]);
      this.startNoteEdit(shape);
    }
  },

  updateHoverCursor(wx, wy) {
    if (!this.canvas) return;
    if (this.state.tool === "select") {
      if (this.hitHandle(wx, wy)) {
        this.canvas.style.cursor = "nwse-resize";
        return;
      }
      if (this.hitTest(wx, wy)) this.canvas.style.cursor = "move";
      else this.canvas.style.cursor = "default";
    }
  },

  /* ===== 键盘 ===== */
  onKeyDown(e) {
    if (!this.isActive()) return;
    if (isTyping(e)) return;

    const key = e.key.toLowerCase();
    const shift = e.shiftKey;

    if (key === "v") this.setTool("select");
    else if (key === "r") this.setTool("rectangle");
    else if (key === "e") this.setTool(shift ? "eraser" : "ellipse");
    else if (key === "d") this.setTool("diamond");
    else if (key === "l") this.setTool("line");
    else if (key === "a") this.setTool("arrow");
    else if (key === "p") this.setTool("pencil");
    else if (key === "t") this.setTool("text");
    else if (key === "n") this.setTool("note");
    else if (key === "+" || key === "=") { e.preventDefault(); this.zoomBy(1.15); }
    else if (key === "-" || key === "_") { e.preventDefault(); this.zoomBy(0.87); }
    else if (key === "0") { e.preventDefault(); this.resetZoom(); }
    else if (key === "delete" || key === "backspace") this.deleteSelected();
    else if ((e.ctrlKey || e.metaKey) && key === "a") { e.preventDefault(); this.selectAll(); }
    else if (key === "escape") this.stopTextEdit();
    else if (e.code === "Space" && !isTyping(e)) {
      e.preventDefault();
      this.state.isSpacePressed = true;
      this.updateCursor();
    }
  },

  /* ===== 形状操作 ===== */
  createShape(type, x, y) {
    const id = `wb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const shape = {
      id,
      type,
      x,
      y,
      w: 0,
      h: 0,
      strokeColor: this.state.color,
      fillColor: ["rectangle", "ellipse", "diamond"].includes(type) ? this.state.color : null,
      strokeWidth: 2,
      seed: Math.floor(Math.random() * 1e9),
    };

    if (["line", "arrow"].includes(type)) shape.points = [{ x, y }, { x, y }];
    if (type === "pencil") shape.points = [{ x, y }];
    if (type === "text") {
      shape.text = "";
      shape.fontSize = 20;
      shape.w = 120;
      shape.h = 30;
    }
    if (type === "note") {
      shape.text = "";
      shape.w = 180;
      shape.h = 160;
      shape.noteColor = this.state.color === "sage" ? "sage-soft" : "accent-soft";
    }

    this.state.shapes[id] = shape;
    this.state.order.push(id);
    return shape;
  },

  deleteShape(id) {
    delete this.state.shapes[id];
    this.state.order = this.state.order.filter((x) => x !== id);
    this.state.selectedIds.delete(id);
    if (this.state.editingId === id) this.state.editingId = null;
    this.overlay?.querySelector(`[data-wb-id="${id}"]`)?.remove();
  },

  deleteSelected() {
    const ids = Array.from(this.state.selectedIds);
    if (!ids.length) return;
    ids.forEach((id) => this.deleteShape(id));
    this.save();
    this.render();
  },

  selectAll() {
    this.state.selectedIds = new Set(this.state.order);
    this.render();
  },

  clearCanvas() {
    if (!confirm("确认清空白板？所有图形将被删除。")) return;
    this.state.shapes = {};
    this.state.order = [];
    this.state.selectedIds.clear();
    this.state.editingId = null;
    if (this.overlay) this.overlay.innerHTML = "";
    this.save();
    this.render();
  },

  getSelectedPositions() {
    const positions = {};
    for (const id of this.state.selectedIds) {
      const shape = this.state.shapes[id];
      if (!shape) continue;
      if (["pencil", "line", "arrow"].includes(shape.type)) {
        positions[id] = { points: shape.points.map((p) => ({ ...p })) };
      } else {
        positions[id] = { x: shape.x, y: shape.y };
      }
    }
    return positions;
  },

  getBounds(shape) {
    if (!shape) return { x: 0, y: 0, w: 0, h: 0 };
    if (["pencil", "line", "arrow"].includes(shape.type)) {
      const pts = shape.points || [];
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;
      for (const p of pts) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
      if (!pts.length) return { x: shape.x, y: shape.y, w: 0, h: 0 };
      return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
    }
    return { x: shape.x, y: shape.y, w: shape.w, h: shape.h };
  },

  rectsIntersect(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  },

  isVisible(shape) {
    const b = this.getBounds(shape);
    const z = this.state.camera.zoom;
    const sx = (b.x - this.state.camera.x) * z;
    const sy = (b.y - this.state.camera.y) * z;
    const sw = b.w * z;
    const sh = b.h * z;
    return sx < this.width && sx + sw > 0 && sy < this.height && sy + sh > 0;
  },

  /* ===== 命中测试 ===== */
  hitTest(wx, wy) {
    for (let i = this.state.order.length - 1; i >= 0; i--) {
      const shape = this.state.shapes[this.state.order[i]];
      if (this.pointInShape(wx, wy, shape)) return shape;
    }
    return null;
  },

  pointInShape(x, y, shape) {
    if (!shape) return false;
    const threshold = 6 / this.state.camera.zoom;
    switch (shape.type) {
      case "rectangle":
        return x >= shape.x && x <= shape.x + shape.w && y >= shape.y && y <= shape.y + shape.h;
      case "ellipse": {
        const cx = shape.x + shape.w / 2;
        const cy = shape.y + shape.h / 2;
        const rx = Math.abs(shape.w / 2);
        const ry = Math.abs(shape.h / 2);
        return ((x - cx) ** 2) / (rx ** 2 + 0.001) + ((y - cy) ** 2) / (ry ** 2 + 0.001) <= 1;
      }
      case "diamond": {
        const cx = shape.x + shape.w / 2;
        const cy = shape.y + shape.h / 2;
        const dx = Math.abs(x - cx) / (Math.abs(shape.w / 2) + 0.001);
        const dy = Math.abs(y - cy) / (Math.abs(shape.h / 2) + 0.001);
        return dx + dy <= 1;
      }
      case "line":
      case "arrow":
        return this.pointNearPolyline(x, y, shape.points, threshold);
      case "pencil":
        return this.pointNearPolyline(x, y, shape.points, threshold * 1.5);
      case "text":
      case "note":
        return x >= shape.x && x <= shape.x + shape.w && y >= shape.y && y <= shape.y + shape.h;
      default:
        return false;
    }
  },

  pointNearPolyline(px, py, points, threshold) {
    for (let i = 0; i < (points || []).length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      const dist = this.pointToSegmentDistance(px, py, a.x, a.y, b.x, b.y);
      if (dist < threshold) return true;
    }
    return false;
  },

  pointToSegmentDistance(px, py, x1, y1, x2, y2) {
    const l2 = (x2 - x1) ** 2 + (y2 - y1) ** 2;
    if (l2 === 0) return Math.hypot(px - x1, py - y1);
    let t = ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (x1 + t * (x2 - x1)), py - (y1 + t * (y2 - y1)));
  },

  /* ===== 手柄 / 调整大小 ===== */
  getHandles(shape) {
    const b = this.getBounds(shape);
    const x = b.x,
      y = b.y,
      w = b.w,
      h = b.h;
    return [
      { name: "nw", x, y },
      { name: "n", x: x + w / 2, y },
      { name: "ne", x: x + w, y },
      { name: "e", x: x + w, y: y + h / 2 },
      { name: "se", x: x + w, y: y + h },
      { name: "s", x: x + w / 2, y: y + h },
      { name: "sw", x, y: y + h },
      { name: "w", x, y: y + h / 2 },
    ];
  },

  hitHandle(wx, wy) {
    if (this.state.selectedIds.size !== 1) return null;
    const id = Array.from(this.state.selectedIds)[0];
    const shape = this.state.shapes[id];
    if (!shape || ["pencil", "line", "arrow"].includes(shape.type)) return null;
    const threshold = 6 / this.state.camera.zoom;
    for (const h of this.getHandles(shape)) {
      if (Math.hypot(h.x - wx, h.y - wy) < threshold) return { ...h, id };
    }
    return null;
  },

  resizeShape(handle, startShape, startWorld, currentWorld) {
    const shape = this.state.shapes[handle.id];
    if (!shape) return;
    const dx = currentWorld.x - startWorld.x;
    const dy = currentWorld.y - startWorld.y;
    const min = 12;
    let x = startShape.x,
      y = startShape.y,
      w = startShape.w,
      h = startShape.h;

    switch (handle.name) {
      case "se":
        w = Math.max(min, startShape.w + dx);
        h = Math.max(min, startShape.h + dy);
        break;
      case "sw":
        x = startShape.x + Math.min(dx, startShape.w - min);
        w = Math.max(min, startShape.w - dx);
        h = Math.max(min, startShape.h + dy);
        break;
      case "ne":
        w = Math.max(min, startShape.w + dx);
        y = startShape.y + Math.min(dy, startShape.h - min);
        h = Math.max(min, startShape.h - dy);
        break;
      case "nw":
        x = startShape.x + Math.min(dx, startShape.w - min);
        y = startShape.y + Math.min(dy, startShape.h - min);
        w = Math.max(min, startShape.w - dx);
        h = Math.max(min, startShape.h - dy);
        break;
      case "n":
        y = startShape.y + Math.min(dy, startShape.h - min);
        h = Math.max(min, startShape.h - dy);
        break;
      case "s":
        h = Math.max(min, startShape.h + dy);
        break;
      case "e":
        w = Math.max(min, startShape.w + dx);
        break;
      case "w":
        x = startShape.x + Math.min(dx, startShape.w - min);
        w = Math.max(min, startShape.w - dx);
        break;
    }

    shape.x = x;
    shape.y = y;
    shape.w = w;
    shape.h = h;
    if (shape.type === "text") shape.fontSize = Math.max(12, h * 0.55);
  },

  /* ===== 橡皮擦 ===== */
  eraseAt(wx, wy) {
    const radius = 14 / this.state.camera.zoom;
    const toRemove = [];
    for (const id of this.state.order) {
      const shape = this.state.shapes[id];
      if (!shape) continue;
      if (shape.type === "pencil" || shape.type === "line" || shape.type === "arrow") {
        if (this.pointNearPolyline(wx, wy, shape.points, radius)) toRemove.push(id);
      } else {
        const b = this.getBounds(shape);
        const cx = b.x + b.w / 2;
        const cy = b.y + b.h / 2;
        if (Math.hypot(wx - cx, wy - cy) < Math.hypot(b.w, b.h) / 2 + radius) toRemove.push(id);
      }
    }
    if (toRemove.length) {
      toRemove.forEach((id) => this.deleteShape(id));
      this.save();
      this.render();
    }
  },

  /* ===== 缩放 ===== */
  zoomBy(factor) {
    const cx = this.width / 2;
    const cy = this.height / 2;
    const before = this.toWorld(cx, cy);
    this.state.camera.zoom = Math.min(5, Math.max(0.1, this.state.camera.zoom * factor));
    const after = this.toWorld(cx, cy);
    this.state.camera.x += before.x - after.x;
    this.state.camera.y += before.y - after.y;
    this.updateZoomLabel();
    this.render();
  },

  resetZoom() {
    this.state.camera = { x: 0, y: 0, zoom: 1 };
    this.updateZoomLabel();
    this.render();
  },

  fitToContent() {
    if (!this.state.order.length) {
      this.resetZoom();
      return;
    }
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const id of this.state.order) {
      const b = this.getBounds(this.state.shapes[id]);
      minX = Math.min(minX, b.x);
      minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.w);
      maxY = Math.max(maxY, b.y + b.h);
    }
    const padding = 80;
    const contentW = maxX - minX + padding * 2;
    const contentH = maxY - minY + padding * 2;
    const zoom = Math.min(this.width / contentW, this.height / contentH, 1.5);
    this.state.camera.zoom = zoom;
    this.state.camera.x = minX - padding;
    this.state.camera.y = minY - padding;
    this.updateZoomLabel();
    this.render();
  },

  updateZoomLabel() {
    if (this.zoomEl) this.zoomEl.textContent = `${Math.round(this.state.camera.zoom * 100)}%`;
  },

  /* ===== 文本 / 便签编辑 ===== */
  startTextEdit(shape) {
    this.state.editingId = shape.id;
    this.stopNoteEdit();
    let el = this.overlay.querySelector(".whiteboard-text-edit");
    if (!el) {
      el = document.createElement("textarea");
      el.className = "whiteboard-text-edit";
      el.spellcheck = false;
      el.addEventListener("blur", () => this.finishTextEdit());
      el.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          this.finishTextEdit();
        }
      });
      this.overlay.appendChild(el);
    }
    el.value = shape.text || "";
    el.style.left = `${shape.x}px`;
    el.style.top = `${shape.y}px`;
    el.style.fontSize = `${shape.fontSize || 20}px`;
    el.style.color = getTokenColor(shape.strokeColor);
    el.style.width = `${Math.max(80, shape.w)}px`;
    el.style.height = `${Math.max(30, shape.h)}px`;
    el.focus();
  },

  finishTextEdit() {
    const el = this.overlay?.querySelector(".whiteboard-text-edit");
    if (!el) return;
    const id = this.state.editingId;
    if (id) {
      const shape = this.state.shapes[id];
      if (shape) {
        shape.text = el.value.trim();
        if (!shape.text) this.deleteShape(id);
      }
    }
    this.state.editingId = null;
    el.remove();
    this.save();
    this.render();
  },

  startNoteEdit(shape) {
    this.state.editingId = shape.id;
    this.stopTextEdit();
    let el = this.overlay.querySelector(`[data-wb-id="${shape.id}"]`);
    if (!el) {
      el = document.createElement("div");
      el.className = "whiteboard-note";
      el.dataset.wbId = shape.id;
      el.contentEditable = "true";
      el.addEventListener("blur", () => this.finishNoteEdit(shape.id));
      el.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          this.finishNoteEdit(shape.id);
        }
      });
      this.overlay.appendChild(el);
    }
    el.innerText = shape.text || "";
    el.style.left = `${shape.x}px`;
    el.style.top = `${shape.y}px`;
    el.style.width = `${shape.w}px`;
    el.style.height = `${shape.h}px`;
    el.style.backgroundColor = colorWithAlpha(getTokenColor(shape.noteColor || "accent-soft"), 0.95);
    el.focus();
  },

  finishNoteEdit(id) {
    const el = this.overlay?.querySelector(`[data-wb-id="${id}"]`);
    if (!el) return;
    const shape = this.state.shapes[id];
    if (shape) {
      shape.text = el.innerText.trim();
      if (!shape.text) {
        this.deleteShape(id);
      } else {
        /* 根据内容自动增高 */
        shape.h = Math.max(shape.h, el.scrollHeight + 16);
      }
    }
    if (this.state.editingId === id) this.state.editingId = null;
    this.save();
    this.render();
  },

  stopTextEdit() {
    this.finishTextEdit();
  },

  stopNoteEdit() {
    const active = this.overlay?.querySelector(".whiteboard-note:focus");
    if (active) active.blur();
  },

  /* ===== 渲染 ===== */
  render() {
    if (!this.canvas) return;
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      this._render();
    });
  },

  _render() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    ctx.clearRect(0, 0, w, h);
    this.drawGrid(ctx, w, h);

    ctx.save();
    ctx.translate(-this.state.camera.x * this.state.camera.zoom, -this.state.camera.y * this.state.camera.zoom);
    ctx.scale(this.state.camera.zoom, this.state.camera.zoom);

    for (const id of this.state.order) {
      const shape = this.state.shapes[id];
      if (shape && this.isVisible(shape)) this.drawShape(ctx, shape);
    }

    this.drawSelection(ctx);
    this.drawRubberBand(ctx);

    ctx.restore();
    this.updateOverlay();
  },

  drawGrid(ctx, w, h) {
    const z = this.state.camera.zoom;
    const grid = 40 * z;
    const offsetX = ((-this.state.camera.x * z) % grid + grid) % grid;
    const offsetY = ((-this.state.camera.y * z) % grid + grid) % grid;
    ctx.save();
    ctx.strokeStyle = getTokenColor("line");
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    for (let x = offsetX; x < w; x += grid) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = offsetY; y < h; y += grid) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();
    ctx.restore();
  },

  drawShape(ctx, shape) {
    const strokeColor = getTokenColor(shape.strokeColor);
    const fillColor = shape.fillColor ? colorWithAlpha(getTokenColor(shape.fillColor), 0.12) : null;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    switch (shape.type) {
      case "rectangle": {
        const path = Sketchy.rectanglePath(shape.x, shape.y, shape.w, shape.h, shape.seed, 1.8);
        if (fillColor) {
          ctx.fillStyle = fillColor;
          ctx.fill(path);
        }
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = shape.strokeWidth;
        ctx.stroke(path);
        break;
      }
      case "ellipse": {
        const path = Sketchy.ellipsePath(shape.x, shape.y, shape.w, shape.h, shape.seed, 1.8);
        if (fillColor) {
          ctx.fillStyle = fillColor;
          ctx.fill(path);
        }
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = shape.strokeWidth;
        ctx.stroke(path);
        break;
      }
      case "diamond": {
        const path = Sketchy.diamondPath(shape.x, shape.y, shape.w, shape.h, shape.seed, 1.8);
        if (fillColor) {
          ctx.fillStyle = fillColor;
          ctx.fill(path);
        }
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = shape.strokeWidth;
        ctx.stroke(path);
        break;
      }
      case "line":
      case "arrow": {
        const pts = shape.points || [];
        if (pts.length < 2) break;
        const path =
          shape.type === "arrow"
            ? Sketchy.arrowPath(pts[0].x, pts[0].y, pts[1].x, pts[1].y, shape.seed, 1.6)
            : Sketchy.linePath(pts[0].x, pts[0].y, pts[1].x, pts[1].y, shape.seed, 1.6);
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = shape.strokeWidth;
        ctx.stroke(path);
        break;
      }
      case "pencil": {
        const path = Sketchy.pencilPath(shape.points, shape.seed, 1.2);
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = shape.strokeWidth;
        ctx.stroke(path);
        break;
      }
      case "text": {
        if (shape.id === this.state.editingId) break;
        ctx.fillStyle = strokeColor;
        ctx.font = `${shape.fontSize || 20}px var(--f-sans, Manrope, system-ui)`;
        ctx.textBaseline = "top";
        const lines = (shape.text || "").split("\n");
        let y = shape.y;
        for (const line of lines) {
          ctx.fillText(line, shape.x, y);
          y += (shape.fontSize || 20) * 1.3;
        }
        break;
      }
      case "note":
        /* 便签由 HTML overlay 渲染 */
        break;
    }
  },

  drawSelection(ctx) {
    for (const id of this.state.selectedIds) {
      const shape = this.state.shapes[id];
      if (!shape) continue;
      const b = this.getBounds(shape);
      const pad = 6 / this.state.camera.zoom;
      ctx.save();
      ctx.strokeStyle = getTokenColor("accent");
      ctx.lineWidth = 1.5 / this.state.camera.zoom;
      ctx.setLineDash([5 / this.state.camera.zoom, 4 / this.state.camera.zoom]);
      ctx.strokeRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
      ctx.restore();

      if (this.state.selectedIds.size === 1 && !["pencil", "line", "arrow"].includes(shape.type)) {
        ctx.fillStyle = getTokenColor("accent");
        for (const h of this.getHandles(shape)) {
          ctx.beginPath();
          ctx.arc(h.x, h.y, 4 / this.state.camera.zoom, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  },

  drawRubberBand(ctx) {
    if (!this.state.drag || this.state.drag.mode !== "selectBox") return;
    const d = this.state.drag;
    const x = Math.min(d.startWorld.x, d.currentWorld.x);
    const y = Math.min(d.startWorld.y, d.currentWorld.y);
    const w = Math.abs(d.currentWorld.x - d.startWorld.x);
    const h = Math.abs(d.currentWorld.y - d.startWorld.y);
    ctx.save();
    ctx.fillStyle = colorWithAlpha(getTokenColor("accent"), 0.08);
    ctx.strokeStyle = getTokenColor("accent");
    ctx.lineWidth = 1 / this.state.camera.zoom;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  },

  /* ===== Overlay 同步 ===== */
  updateOverlay() {
    if (!this.overlay) return;
    const z = this.state.camera.zoom;
    const cam = this.state.camera;
    this.overlay.style.transform = `translate(${-cam.x * z}px, ${-cam.y * z}px) scale(${z})`;

    const existing = new Set();
    for (const id of this.state.order) {
      const shape = this.state.shapes[id];
      if (shape?.type !== "note") continue;
      existing.add(id);
      let el = this.overlay.querySelector(`[data-wb-id="${id}"]`);
      const isEditing = this.state.editingId === id;
      if (!el) {
        el = document.createElement("div");
        el.className = "whiteboard-note";
        el.dataset.wbId = id;
        el.contentEditable = "true";
        el.addEventListener("blur", () => this.finishNoteEdit(id));
        el.addEventListener("keydown", (e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            this.finishNoteEdit(id);
          }
        });
        this.overlay.appendChild(el);
      }
      if (!isEditing) el.innerText = shape.text || "";
      el.style.left = `${shape.x}px`;
      el.style.top = `${shape.y}px`;
      el.style.width = `${shape.w}px`;
      el.style.height = `${shape.h}px`;
      el.style.backgroundColor = colorWithAlpha(getTokenColor(shape.noteColor || "accent-soft"), 0.95);
      el.style.borderColor = this.state.selectedIds.has(id) ? getTokenColor("accent") : "transparent";
    }

    this.overlay.querySelectorAll("[data-wb-id]").forEach((el) => {
      if (!existing.has(el.dataset.wbId)) el.remove();
    });
  },

  /* ===== 持久化 ===== */
  save() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this._doSave(), 400);
  },

  _doSave() {
    try {
      const data = {
        version: 1,
        camera: this.state.camera,
        shapes: this.state.shapes,
        order: this.state.order,
      };
      localStorage.setItem(this.STORAGE_KEY, JSON.stringify(data));
    } catch (e) {
      /* localStorage 可能不可用或超限 */
    }
  },

  load() {
    try {
      const raw = localStorage.getItem(this.STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data.version !== 1) return;
      this.state.shapes = data.shapes || {};
      this.state.order = data.order || [];
      this.state.camera = data.camera || { x: 0, y: 0, zoom: 1 };
    } catch (e) {
      this.state.shapes = {};
      this.state.order = [];
    }
  },
};

/* ============================================================
   手绘风渲染器 · seeded jitter
   ============================================================ */
const Sketchy = {
  rng(seed) {
    return function () {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  },

  jitterLine(rng, x1, y1, x2, y2, roughness) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const segments = Math.max(2, Math.floor(len / 18));
    const perpX = (-dy / len) * roughness;
    const perpY = (dx / len) * roughness;
    const pts = [{ x: x1, y: y1 }];
    for (let i = 1; i < segments; i++) {
      const t = i / segments;
      const jitter = (rng() - 0.5) * 2;
      pts.push({
        x: x1 + dx * t + perpX * jitter,
        y: y1 + dy * t + perpY * jitter,
      });
    }
    pts.push({ x: x2, y: y2 });
    return pts;
  },

  strokePoints(path, pts) {
    if (!pts.length) return;
    path.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) path.lineTo(pts[i].x, pts[i].y);
  },

  rectanglePath(x, y, w, h, seed, roughness) {
    const rng = this.rng(seed);
    const path = new Path2D();
    this.strokePoints(path, this.jitterLine(rng, x, y, x + w, y, roughness));
    this.strokePoints(path, this.jitterLine(rng, x + w, y, x + w, y + h, roughness));
    this.strokePoints(path, this.jitterLine(rng, x + w, y + h, x, y + h, roughness));
    this.strokePoints(path, this.jitterLine(rng, x, y + h, x, y, roughness));
    return path;
  },

  ellipsePath(x, y, w, h, seed, roughness) {
    const rng = this.rng(seed);
    const cx = x + w / 2;
    const cy = y + h / 2;
    const rx = Math.max(1, Math.abs(w / 2));
    const ry = Math.max(1, Math.abs(h / 2));
    const segments = Math.max(16, Math.floor(Math.PI * Math.max(rx, ry) / 10));
    const pts = [];
    for (let i = 0; i <= segments; i++) {
      const t = (i / segments) * Math.PI * 2;
      const jitter = (rng() - 0.5) * roughness;
      pts.push({
        x: cx + Math.cos(t) * (rx + jitter),
        y: cy + Math.sin(t) * (ry + jitter),
      });
    }
    const path = new Path2D();
    this.strokePoints(path, pts);
    return path;
  },

  diamondPath(x, y, w, h, seed, roughness) {
    const rng = this.rng(seed);
    const cx = x + w / 2;
    const cy = y + h / 2;
    const path = new Path2D();
    this.strokePoints(path, this.jitterLine(rng, cx, y, x + w, cy, roughness));
    this.strokePoints(path, this.jitterLine(rng, x + w, cy, cx, y + h, roughness));
    this.strokePoints(path, this.jitterLine(rng, cx, y + h, x, cy, roughness));
    this.strokePoints(path, this.jitterLine(rng, x, cy, cx, y, roughness));
    return path;
  },

  linePath(x1, y1, x2, y2, seed, roughness) {
    const rng = this.rng(seed);
    const path = new Path2D();
    this.strokePoints(path, this.jitterLine(rng, x1, y1, x2, y2, roughness));
    return path;
  },

  arrowPath(x1, y1, x2, y2, seed, roughness) {
    const rng = this.rng(seed);
    const path = new Path2D();
    this.strokePoints(path, this.jitterLine(rng, x1, y1, x2, y2, roughness));

    const angle = Math.atan2(y2 - y1, x2 - x1);
    const headLen = Math.min(18, Math.hypot(x2 - x1, y2 - y1) * 0.3);
    if (headLen < 4) return path;

    const a1 = angle + Math.PI / 6;
    const a2 = angle - Math.PI / 6;
    const wing1 = this.jitterLine(
      rng,
      x2,
      y2,
      x2 - headLen * Math.cos(a1),
      y2 - headLen * Math.sin(a1),
      roughness
    );
    const wing2 = this.jitterLine(
      rng,
      x2,
      y2,
      x2 - headLen * Math.cos(a2),
      y2 - headLen * Math.sin(a2),
      roughness
    );
    this.strokePoints(path, wing1);
    this.strokePoints(path, wing2);
    return path;
  },

  pencilPath(points, seed, roughness) {
    if (!points || points.length < 2) return new Path2D();
    const rng = this.rng(seed);
    const path = new Path2D();
    path.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
      const p = points[i];
      if (roughness > 0) {
        const jitter = (rng() - 0.5) * roughness;
        path.lineTo(p.x + jitter, p.y + jitter);
      } else {
        path.lineTo(p.x, p.y);
      }
    }
    return path;
  },
};

/* ============================================================
   小工具
   ============================================================ */
function getTokenColor(name) {
  const map = {
    ink: "--ink",
    accent: "--accent",
    sage: "--sage",
    muted: "--muted",
    "accent-soft": "--accent-soft",
    "sage-soft": "--sage-soft",
  };
  const token = map[name] || "--ink";
  return getComputedStyle(document.documentElement).getPropertyValue(token).trim() || "#4a3d31";
}

function colorWithAlpha(hex, alpha) {
  let c = hex.replace("#", "");
  if (c.length === 3) c = c.split("").map((ch) => ch + ch).join("");
  if (c.length !== 6) return hex;
  const r = parseInt(c.slice(0, 2), 16);
  const g = parseInt(c.slice(2, 4), 16);
  const b = parseInt(c.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
