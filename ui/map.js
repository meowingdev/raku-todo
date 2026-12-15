"use strict";

// Map view: lists as hubs, tasks around them (distance = urgency, size/colour = priority),
// notes linked to tasks via [[Title]]. Pure layout first (testable with node), canvas view below.

var MAP_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
var MAP_COLORS = ["#a8a8b2", "#73737e", "#e7b24a", "#f2562f"]; // by priority 0..3
var MAP_RADIUS = [5, 7, 10, 14]; // by priority 0..3
var MAP_DONE_R = 4;
var MAP_HUB_R = 8;
var MAP_NOTE_R = 4;
var MAP_NOTE_COLOR = "#8ea3cf";
var MAP_HUB_COLOR = "#eeebe4";
// Base distance from the hub per urgency band, as a fraction of the (clamped) smaller canvas side:
// 0 overdue/today, 1 in 1-3 days, 2 in 4-7, 3 in 8-30, 4 in >30, 5 no due date, 6 done.
var MAP_BANDS = [0.06, 0.09, 0.12, 0.15, 0.18, 0.22, 0.25];
var MAP_MIN_SIDE = 300;
var MAP_GOLD = 0.6180339887498949;

// Link helpers from notes.js: globals in the browser, require() under node.
var mapLinks = (function () {
  if (typeof extractLinks === "function" && typeof buildLinkIndex === "function") {
    return { extract: extractLinks, index: buildLinkIndex, lookup: lookupLink };
  }
  if (typeof require === "function") {
    try {
      var n = require("./notes.js");
      return { extract: n.extractLinks, index: n.buildLinkIndex, lookup: n.lookupLink };
    } catch (x) { /* no notes helpers: notes are simply not drawn */ }
  }
  return null;
})();

// "YYYY-MM-DD" -> whole days since 1970-01-01 (UTC), or null for missing/invalid/impossible dates.
function mapDayNum(s) {
  if (typeof s !== "string" || !MAP_DATE_RE.test(s)) return null;
  var ms = Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  if (isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== s) return null;
  return Math.round(ms / 86400000);
}

function mapPrio(t) {
  var p = t && t.priority;
  return typeof p === "number" && p >= 0 && p <= 3 ? Math.floor(p) : 0;
}

function mapBand(done, dueN, todayN) {
  if (done) return 6;
  if (dueN === null || todayN === null) return 5;
  var diff = dueN - todayN;
  if (diff <= 0) return 0;
  if (diff <= 3) return 1;
  if (diff <= 7) return 2;
  if (diff <= 30) return 3;
  return 4;
}

function mapSize(v) { return typeof v === "number" && isFinite(v) && v > 0 ? v : 0; }

function mapFrac(x) { return x - Math.floor(x); }

// Pure: no DOM, no globals besides the constants above and the notes.js link helpers.
// -> { nodes, edges }. Node: { kind: "hub"|"task"|"note", x, y, r, color, ... }. Edge: { a, b, kind: "spoke" (hub -> task) | "note" (note -> task) }
// with a/b indices into nodes.
function layoutMap(tasks, notes, today, width, height) {
  tasks = Array.isArray(tasks) ? tasks : [];
  notes = Array.isArray(notes) ? notes : [];
  var w = mapSize(width), h = mapSize(height);
  var cx = w / 2, cy = h / 2;
  var S = Math.max(Math.min(w, h), MAP_MIN_SIDE);
  var todayN = mapDayNum(today);
  var nodes = [], edges = [];

  // hubs: one per distinct list, sorted by name
  var names = [], hubOf = {}, i, j;
  for (i = 0; i < tasks.length; i++) {
    var ln = String(tasks[i] && tasks[i].list != null ? tasks[i].list : "");
    if (!hubOf["k" + ln]) { hubOf["k" + ln] = 1; names.push(ln); }
  }
  names.sort(function (a, b) { return a.localeCompare(b, "en") || (a < b ? -1 : a > b ? 1 : 0); });
  var n = names.length, ringR = 0.28 * S;
  // one list: the hub sits in the middle and its tasks use (almost) the full circle
  var sector = n === 1 ? Math.PI * 2 * 0.94 : (Math.PI * 2 / Math.max(n, 1)) * 0.86;
  var groups = [];
  for (i = 0; i < n; i++) {
    var ang = -Math.PI / 2 + i * (Math.PI * 2 / n);
    var hx = n === 1 ? cx : cx + Math.cos(ang) * ringR;
    var hy = n === 1 ? cy : cy + Math.sin(ang) * ringR;
    hubOf["k" + names[i]] = i;
    nodes.push({ kind: "hub", name: names[i], angle: ang, x: hx, y: hy, r: MAP_HUB_R, color: MAP_HUB_COLOR, open: 0, total: 0 });
    groups.push([]);
  }

  // task items grouped by hub
  for (i = 0; i < tasks.length; i++) {
    var t = tasks[i] || {};
    var hi = hubOf["k" + String(t.list != null ? t.list : "")];
    var p = mapPrio(t), done = !!t.done, dueN = mapDayNum(t.due);
    var due = dueN === null ? null : t.due;
    nodes[hi].total++;
    if (!done) nodes[hi].open++;
    groups[hi].push({
      t: t, idx: i, prio: p, done: done, dueN: dueN, due: due,
      band: mapBand(done, dueN, todayN), r: done ? MAP_DONE_R : MAP_RADIUS[p],
    });
  }

  var taskNodeOf = {};
  function cmp(a, b) {
    if (a.band !== b.band) return a.band - b.band;
    if (a.prio !== b.prio) return b.prio - a.prio;
    if (a.dueN !== b.dueN) {
      if (a.dueN === null) return 1;
      if (b.dueN === null) return -1;
      return a.dueN - b.dueN;
    }
    var ai = typeof a.t.id === "number" ? a.t.id : 0, bi = typeof b.t.id === "number" ? b.t.id : 0;
    return ai - bi || a.idx - b.idx;
  }

  for (var g = 0; g < n; g++) {
    var hub = nodes[g], items = groups[g];
    items.sort(cmp);
    // Fill rows (arcs around the hub) in order; a new urgency band always starts a new row,
    // farther out than the previous one, so bands never overlap and positions never coincide.
    var rowD = -1, row = [], arc = 0, rowMaxR = 0, rowNo = 0, band = -1;
    var flush = function () {
      if (!row.length) return;
      var free = Math.max(0, sector - arc / rowD);
      var center = hub.angle + (mapFrac(rowNo * MAP_GOLD + 0.5) - 0.5) * free * 0.8;
      for (var k = 0; k < row.length; k++) {
        var it = row[k];
        var th = center + (it.s - arc / 2) / rowD;
        var tk = it.t;
        var node = {
          kind: "task", id: tk.id, x: hub.x + Math.cos(th) * rowD, y: hub.y + Math.sin(th) * rowD,
          r: it.r, color: MAP_COLORS[it.prio], title: String(tk.title != null ? tk.title : ""),
          list: hub.name, priority: it.prio, due: it.due, done: it.done,
          overdue: !it.done && it.dueN !== null && todayN !== null &&
            (it.dueN < todayN || (it.dueN === todayN && typeof taskOverdue === "function" && taskOverdue(tk))),
          dueTime: tk.due_time || null,
          pending: !(tk.id >= 0), band: it.band,
        };
        taskNodeOf["k" + tk.id] = nodes.length;
        edges.push({ a: g, b: nodes.length, kind: "spoke" });
        nodes.push(node);
      }
      rowNo++;
      row = [];
    };
    for (j = 0; j < items.length; j++) {
      var item = items[j];
      var sp = row.length ? row[row.length - 1].r + item.r + 3 : 0;
      if (row.length && item.band === band && arc + sp <= sector * rowD) {
        arc += sp; item.s = arc; row.push(item);
        continue;
      }
      flush();
      var minD = rowD < 0 ? MAP_HUB_R + item.r + 8 : rowD + rowMaxR + item.r + 3;
      rowD = item.band !== band ? Math.max(MAP_BANDS[item.band] * S, minD) : minD;
      band = item.band; arc = 0; item.s = 0; rowMaxR = item.r; row = [item];
    }
    flush();
  }

  // notes: next to the tasks they link to; notes without a resolvable task link are left out
  if (mapLinks) {
    var placed = 0, linkIdx = mapLinks.index(tasks, notes); // one index for the whole layout
    for (i = 0; i < notes.length; i++) {
      var note = notes[i];
      if (!note || note.body == null) continue;
      var linkNames;
      try { linkNames = mapLinks.extract(note.body); } catch (x) { continue; }
      var targets = [], seenT = {};
      for (j = 0; j < linkNames.length; j++) {
        var res = mapLinks.lookup(linkIdx, linkNames[j]);
        if (!res || res.type !== "task") continue;
        var ni = taskNodeOf["k" + res.id];
        if (ni === undefined || seenT[ni]) continue;
        seenT[ni] = 1; targets.push(ni);
      }
      if (!targets.length) continue;
      var sx = 0, sy = 0;
      for (j = 0; j < targets.length; j++) { sx += nodes[targets[j]].x; sy += nodes[targets[j]].y; }
      sx /= targets.length; sy /= targets.length;
      var dx = sx - cx, dy = sy - cy;
      var base = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
      var phi = base + ((placed % 5) - 2) * 0.45;
      var dist = 30 + 10 * Math.floor(placed / 5);
      var first = String(note.body).replace(/^\s+/, "").split(/\r\n|\r|\n/)[0].trim();
      var noteIdx = nodes.length;
      nodes.push({
        kind: "note", id: note.id, x: sx + Math.cos(phi) * dist, y: sy + Math.sin(phi) * dist,
        r: MAP_NOTE_R, color: MAP_NOTE_COLOR, title: first, links: targets.length,
      });
      for (j = 0; j < targets.length; j++) edges.push({ a: noteIdx, b: targets[j], kind: "note" });
      placed++;
    }
  }
  return { nodes: nodes, edges: edges };
}

// --- view ---
if (typeof registerView === "function") (function () {
  var PRIO_TEXT = ["No priority", "Low priority", "Medium priority", "High priority"];
  var ZMIN = 0.4, ZMAX = 3;
  var v = {};
  var cam = { k: 1, tx: 0, ty: 0, user: false }; // user: zoomed/panned by hand, no auto-fit
  var cache = { sig: null, layout: { nodes: [], edges: [] }, order: [] };
  var dirty = true, raf = 0, hover = -1;
  var size = { w: 0, h: 0, dpr: 1 };
  var drag = null;

  function mount(root) {
    var head = el("div", "map-head");
    head.appendChild(el("div", "head"));
    head.appendChild(el("h1", "title", "Map"));
    v.sub = el("p", "sub");
    head.appendChild(v.sub);
    v.canvas = el("canvas", "map-canvas");
    v.canvas.setAttribute("aria-label", "Map of tasks");
    v.ctx = v.canvas.getContext("2d");
    v.tip = el("div", "map-tip");
    v.tip.hidden = true;
    v.empty = el("div", "map-empty", "No tasks for the map yet");
    v.empty.hidden = true;
    v.legend = buildLegend();
    root.appendChild(v.canvas);
    root.appendChild(head);
    root.appendChild(v.legend);
    root.appendChild(v.empty);
    root.appendChild(v.tip);
    v.root = root;

    if (typeof ResizeObserver === "function") {
      new ResizeObserver(function () { dirty = true; schedule(); }).observe(root);
    }
    window.addEventListener("resize", function () { dirty = true; schedule(); });
    v.canvas.addEventListener("wheel", onWheel, { passive: false });
    v.canvas.addEventListener("pointerdown", onDown);
    v.canvas.addEventListener("pointermove", onMove);
    v.canvas.addEventListener("pointerup", onUp);
    v.canvas.addEventListener("pointercancel", function () { drag = null; v.canvas.classList.remove("grabbing"); });
    v.canvas.addEventListener("pointerleave", function () { if (!drag) setHover(-1, 0, 0); });
    v.canvas.addEventListener("dblclick", function () { cam.user = false; fitCam(); schedule(); });
    return { update: update };
  }

  function buildLegend() {
    var lg = el("div", "map-legend");
    function line(swatches, text) {
      var r = el("div", "map-lg-row");
      var sw = el("span", "map-lg-sw");
      swatches.forEach(function (s) {
        var d = el("span", "map-dot" + (s.cls ? " " + s.cls : ""));
        d.style.width = d.style.height = s.d + "px";
        if (s.c) d.style.background = s.c;
        sw.appendChild(d);
      });
      r.appendChild(sw);
      r.appendChild(el("span", "", text));
      lg.appendChild(r);
    }
    line([{ d: 6, c: MAP_COLORS[0] }, { d: 8, c: MAP_COLORS[1] }, { d: 11, c: MAP_COLORS[2] }, { d: 14, c: MAP_COLORS[3] }],
      "Size / color = importance");
    line([{ d: 8, cls: "hub" }], "Distance from list = urgency");
    line([{ d: 10, cls: "ring" }], "Ring = overdue");
    line([{ d: 7, c: MAP_NOTE_COLOR }], "Note");
    return lg;
  }

  // Synchronous, never calls invoke: mark dirty and draw in the next frame.
  function update() {
    var showEmpty = ready && !initError && state.tasks.length === 0;
    v.empty.hidden = !showEmpty;
    var nt = state.tasks.length, nl = listNames().length;
    v.sub.textContent = ready ? nt + (nt === 1 ? " task · " : " tasks · ") + nl + (nl === 1 ? " list" : " lists") : "";
    dirty = true;
    schedule();
  }

  function schedule() {
    if (raf) return;
    raf = requestAnimationFrame(frame);
  }

  function signature(w, h, today) {
    var parts = [w, h, today, nowStamp(), state.tasks.length, state.notes.length], i, t, nn;
    for (i = 0; i < state.tasks.length; i++) {
      t = state.tasks[i];
      parts.push(t.id, t.title, t.list, t.priority, t.due, t.due_time, t.done ? 1 : 0);
    }
    for (i = 0; i < state.notes.length; i++) { nn = state.notes[i]; parts.push(nn.id, nn.body); }
    return parts.join("\u0001");
  }

  function fit() {
    var w = v.root.clientWidth, h = v.root.clientHeight;
    var dpr = window.devicePixelRatio || 1;
    if (w !== size.w || h !== size.h || dpr !== size.dpr) {
      size.w = w; size.h = h; size.dpr = dpr;
      v.canvas.width = Math.max(1, Math.round(w * dpr));
      v.canvas.height = Math.max(1, Math.round(h * dpr));
      v.canvas.style.width = w + "px";
      v.canvas.style.height = h + "px";
    }
  }

  function frame() {
    raf = 0;
    if (!v.root || v.root.hidden) return; // drawn again when shown (ResizeObserver / update)
    var t0 = performance.now();
    fit();
    if (!size.w || !size.h) return;
    if (dirty) {
      dirty = false;
      var today = todayStr();
      var sig = signature(size.w, size.h, today);
      if (sig !== cache.sig) {
        cache.sig = sig;
        cache.layout = layoutMap(state.tasks, state.notes, today, size.w, size.h);
        // draw order: tasks, notes, hubs (hubs on top)
        var order = [], ns = cache.layout.nodes, i;
        for (i = 0; i < ns.length; i++) if (ns[i].kind === "task") order.push(i);
        for (i = 0; i < ns.length; i++) if (ns[i].kind === "note") order.push(i);
        for (i = 0; i < ns.length; i++) if (ns[i].kind === "hub") order.push(i);
        cache.order = order;
        hover = -1; v.tip.hidden = true;
        if (!cam.user) fitCam();
      }
    }
    draw();
    v.lastFrameMs = performance.now() - t0;
  }

  // Fit the whole layout into the free area (below the title, clear of the edges), never enlarge.
  function fitCam() {
    var ns = cache.layout.nodes, i, nd;
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (i = 0; i < ns.length; i++) {
      nd = ns[i];
      x0 = Math.min(x0, nd.x - nd.r); x1 = Math.max(x1, nd.x + nd.r);
      y0 = Math.min(y0, nd.y - nd.r); y1 = Math.max(y1, nd.y + nd.r + (nd.kind === "hub" ? 22 : 0));
    }
    if (!ns.length || !size.w || !size.h) { cam.k = 1; cam.tx = 0; cam.ty = 0; return; }
    var L = 24, R = 24, T = 110, B = (v.legend.offsetHeight || 0) + 36; // keep clear of the legend
    var aw = Math.max(40, size.w - L - R), ah = Math.max(40, size.h - T - B);
    var k = Math.min(1, aw / Math.max(1, x1 - x0), ah / Math.max(1, y1 - y0));
    k = Math.max(ZMIN, k);
    cam.k = k;
    cam.tx = L + aw / 2 - ((x0 + x1) / 2) * k;
    cam.ty = T + ah / 2 - ((y0 + y1) / 2) * k;
  }

  function draw() {
    var ctx = v.ctx, dpr = size.dpr, k = cam.k;
    var ns = cache.layout.nodes, es = cache.layout.edges, order = cache.order, i, nd;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, v.canvas.width, v.canvas.height);
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * cam.tx, dpr * cam.ty);

    // edges first (note links), then spokes on top of them, both below the nodes; batched paths
    ctx.lineWidth = 1 / k;
    ctx.strokeStyle = "rgba(142,163,207,0.35)";
    ctx.beginPath();
    for (i = 0; i < es.length; i++) {
      if (es[i].kind !== "note") continue;
      ctx.moveTo(ns[es[i].a].x, ns[es[i].a].y); ctx.lineTo(ns[es[i].b].x, ns[es[i].b].y);
    }
    ctx.stroke();

    // spokes hub -> task: open tasks, done tasks (dimmer), pending tasks (dashed)
    var pass, e, tn;
    ctx.lineWidth = 1.25 / k;
    for (pass = 0; pass < 3; pass++) {
      ctx.strokeStyle = pass === 1 ? "rgba(238,235,228,0.12)" : "rgba(238,235,228,0.26)";
      if (pass === 2) ctx.setLineDash([4 / k, 4 / k]);
      ctx.beginPath();
      for (i = 0; i < es.length; i++) {
        e = es[i];
        if (e.kind !== "spoke") continue;
        tn = ns[e.b];
        if ((tn.pending ? 2 : tn.done ? 1 : 0) !== pass) continue;
        ctx.moveTo(ns[e.a].x, ns[e.a].y); ctx.lineTo(tn.x, tn.y);
      }
      ctx.stroke();
      if (pass === 2) ctx.setLineDash([]);
    }

    for (i = 0; i < order.length; i++) {
      nd = ns[order[i]];
      if (nd.kind === "hub") {
        ctx.globalAlpha = 1;
        ctx.fillStyle = nd.color;
        ctx.beginPath();
        ctx.moveTo(nd.x, nd.y - nd.r); ctx.lineTo(nd.x + nd.r, nd.y);
        ctx.lineTo(nd.x, nd.y + nd.r); ctx.lineTo(nd.x - nd.r, nd.y);
        ctx.closePath();
        ctx.fill();
        continue;
      }
      ctx.globalAlpha = nd.kind === "task" && (nd.done || nd.pending) ? 0.3 : 1;
      ctx.fillStyle = nd.color;
      ctx.beginPath();
      ctx.arc(nd.x, nd.y, nd.r, 0, Math.PI * 2);
      ctx.fill();
      if (nd.overdue) {
        ctx.globalAlpha = nd.pending ? 0.3 : 1;
        ctx.strokeStyle = "#e7b24a";
        ctx.lineWidth = 1.5 / k;
        ctx.beginPath();
        ctx.arc(nd.x, nd.y, nd.r + 3, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    // hover outline
    if (hover >= 0 && ns[hover]) {
      nd = ns[hover];
      ctx.strokeStyle = "#eeebe4";
      ctx.lineWidth = 1.5 / k;
      ctx.beginPath();
      ctx.arc(nd.x, nd.y, nd.r + (nd.overdue ? 6 : 4), 0, Math.PI * 2);
      ctx.stroke();
    }

    // hub labels in screen space (constant size)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = "600 12px Inter, 'Segoe UI', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (i = 0; i < ns.length; i++) {
      nd = ns[i];
      if (nd.kind !== "hub") continue;
      var sx = nd.x * k + cam.tx, sy = nd.y * k + cam.ty + nd.r * k + 6;
      var label = nd.name.length > 40 ? nd.name.slice(0, 39) + "…" : nd.name;
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#000000";
      ctx.strokeText(label, sx, sy);
      ctx.fillStyle = "#eeebe4";
      ctx.fillText(label, sx, sy);
    }
  }

  // topmost/nearest node within radius + 4 px (screen) of a canvas point; -1 if none
  function hitTest(px, py) {
    var k = cam.k, wx = (px - cam.tx) / k, wy = (py - cam.ty) / k, pad = 4 / k;
    var ns = cache.layout.nodes, order = cache.order, best = -1, bestD = Infinity, i, nd, dx, dy, d;
    for (i = order.length - 1; i >= 0; i--) {
      nd = ns[order[i]];
      dx = nd.x - wx; dy = nd.y - wy;
      d = dx * dx + dy * dy;
      var lim = nd.r + pad;
      if (d <= lim * lim && d < bestD) { best = order[i]; bestD = d; }
    }
    return best;
  }

  function localPoint(e) {
    var r = v.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function clickable(nd) {
    return nd && (nd.kind === "hub" || (nd.kind === "task" && !nd.pending));
  }

  function setHover(idx, px, py) {
    if (idx !== hover) { hover = idx; schedule(); }
    var nd = idx >= 0 ? cache.layout.nodes[idx] : null;
    v.canvas.classList.toggle("pointing", clickable(nd));
    if (!nd) { v.tip.hidden = true; return; }
    v.tip.textContent = "";
    if (nd.kind === "hub") {
      v.tip.appendChild(el("div", "map-tip-t", nd.name));
      v.tip.appendChild(el("div", "map-tip-m", "List · " + nd.open + " open · " + nd.total + " total"));
    } else if (nd.kind === "note") {
      v.tip.appendChild(el("div", "map-tip-t", nd.title));
      v.tip.appendChild(el("div", "map-tip-m", "Note · " + nd.links + (nd.links === 1 ? " link" : " links")));
    } else {
      v.tip.appendChild(el("div", "map-tip-t", nd.title));
      v.tip.appendChild(el("div", "map-tip-m", nd.list));
      v.tip.appendChild(el("div", "map-tip-m", PRIO_TEXT[nd.priority]));
      var dueText = nd.due ? "Due " + nd.due + (nd.dueTime ? " " + nd.dueTime : "") + (nd.overdue ? " · overdue" : "") : "No due date";
      v.tip.appendChild(el("div", "map-tip-m" + (nd.overdue ? " overdue" : ""), dueText));
      if (nd.done) v.tip.appendChild(el("div", "map-tip-m", "Done"));
      if (nd.pending) v.tip.appendChild(el("div", "map-tip-m", "Saving…"));
    }
    v.tip.hidden = false;
    var tw = v.tip.offsetWidth, th = v.tip.offsetHeight;
    var x = px + 14, y = py + 14;
    if (x + tw > size.w - 8) x = Math.max(8, px - tw - 14);
    if (y + th > size.h - 8) y = Math.max(8, py - th - 14);
    v.tip.style.transform = "translate(" + Math.round(x) + "px," + Math.round(y) + "px)";
  }

  function onWheel(e) {
    e.preventDefault();
    var p = localPoint(e);
    var dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    var nk = Math.min(ZMAX, Math.max(ZMIN, cam.k * Math.exp(-dy * 0.0015)));
    if (nk === cam.k) return;
    cam.tx = p.x - (p.x - cam.tx) * (nk / cam.k);
    cam.ty = p.y - (p.y - cam.ty) * (nk / cam.k);
    cam.k = nk; cam.user = true;
    setHover(hitTest(p.x, p.y), p.x, p.y);
    schedule();
  }

  function onDown(e) {
    if (e.button !== 0) return;
    var p = localPoint(e);
    drag = { id: e.pointerId, x: p.x, y: p.y, tx: cam.tx, ty: cam.ty, moved: false };
    try { v.canvas.setPointerCapture(e.pointerId); } catch (x) {}
  }

  function onMove(e) {
    var p = localPoint(e);
    if (drag && drag.id === e.pointerId) {
      var dx = p.x - drag.x, dy = p.y - drag.y;
      if (!drag.moved && dx * dx + dy * dy > 16) {
        drag.moved = true;
        v.canvas.classList.add("grabbing");
        setHover(-1, 0, 0);
      }
      if (drag.moved) {
        cam.tx = drag.tx + dx; cam.ty = drag.ty + dy; cam.user = true;
        schedule();
      }
      return;
    }
    setHover(hitTest(p.x, p.y), p.x, p.y);
  }

  function onUp(e) {
    if (!drag || drag.id !== e.pointerId) return;
    var moved = drag.moved;
    drag = null;
    v.canvas.classList.remove("grabbing");
    try { v.canvas.releasePointerCapture(e.pointerId); } catch (x) {}
    var p = localPoint(e);
    if (moved) { setHover(hitTest(p.x, p.y), p.x, p.y); return; } // a drag is never a click
    if (e.detail > 1) return; // second click of a double click: never navigates
    var idx = hitTest(p.x, p.y), nd = idx >= 0 ? cache.layout.nodes[idx] : null;
    if (!clickable(nd)) return;
    v.tip.hidden = true; hover = -1;
    guardClicks();
    if (nd.kind === "hub") switchView(nd.name, null);
    else openTask(nd.id);
  }

  // After the map navigates, the rest of a double click must not land on the view that is now
  // under the cursor (e.g. a row's delete or check button). Swallow clicks for a short moment.
  var guardTimer = 0;
  var GUARD_EVENTS = ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"];
  function swallow(e) { e.preventDefault(); e.stopImmediatePropagation(); }
  function guardClicks() {
    if (guardTimer) clearTimeout(guardTimer);
    else GUARD_EVENTS.forEach(function (t) { window.addEventListener(t, swallow, true); });
    guardTimer = setTimeout(function () {
      guardTimer = 0;
      GUARD_EVENTS.forEach(function (t) { window.removeEventListener(t, swallow, true); });
    }, 450);
  }

  registerView("map", "Map", mount);
})();

if (typeof module !== "undefined") {
  module.exports = { layoutMap: layoutMap, mapDayNum: mapDayNum, mapBand: mapBand };
}
