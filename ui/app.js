"use strict";

var state = { tasks: [], notes: [], view: "tasks", list: null, filter: "open", editId: null };
var initError = null;
var ready = false; // true once init has settled
var notesReady = false; // true once list_notes has settled
var notesError = null;
var notesGone = {}; // ids deleted while list_notes was still pending
var VIEW_DEFS = [
  { id: "tasks", label: "Tasks" },
  { id: "notes", label: "Notes" },
  { id: "table", label: "Table" },
  { id: "map", label: "Map" },
];

var FILTERS = [
  { id: "all", label: "All" },
  { id: "open", label: "Open" },
  { id: "done", label: "Done" },
];
var PRIOS = [
  { v: 0, label: "None", cls: "" },
  { v: 1, label: "Low", cls: "p1" },
  { v: 2, label: "Medium", cls: "p2" },
  { v: 3, label: "High", cls: "p3" },
];
var DEFAULT_LIST = "Inbox";
var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
var TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
var REMIND_RE = /^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/;

// --- api: real Tauri invoke, or an in-memory stand-in when opened in a plain browser ---
var api = (function () {
  var tauri = window.__TAURI__;
  if (tauri) {
    // Real app: never fall back to the fake, even if the API shape is unexpected.
    if (tauri.core && tauri.core.invoke) {
      return function (cmd, args) { return tauri.core.invoke(cmd, args); };
    }
    return function () { return Promise.reject("Tauri API not available (window.__TAURI__.core.invoke is missing)."); };
  }
  var fakeId = 0, mem = [], fakeNoteId = 0, notes = [];
  function copy(x) { return JSON.parse(JSON.stringify(x)); }
  function nowSecs() { return Math.floor(Date.now() / 1000); }
  function checkNote(body) {
    var b = String(body).trim();
    if (!b) return { err: "Note must not be empty" };
    if (Array.from(b).length > 20000) return { err: "Note is too long" };
    return { body: b };
  }
  function checkTimes(due, dueTime, remindAt) {
    if (dueTime != null) {
      if (!TIME_RE.test(dueTime)) return "Invalid time";
      if (!due) return "A time requires a due date";
    }
    if (remindAt != null && !REMIND_RE.test(remindAt)) return "Invalid reminder";
    return null;
  }
  return function (cmd, a) {
    a = a || {};
    var i, t, c;
    if (cmd === "init") return Promise.resolve([]);
    if (cmd === "list_notes") {
      return Promise.resolve(copy(notes.slice().sort(function (x, y) {
        return y.updated_at - x.updated_at || y.id - x.id;
      })));
    }
    if (cmd === "add_note") {
      c = checkNote(a.body);
      if (c.err) return Promise.reject(c.err);
      t = { id: ++fakeNoteId, body: c.body, created_at: nowSecs(), updated_at: nowSecs() };
      notes.push(t);
      return Promise.resolve(copy(t));
    }
    if (cmd === "update_note" || cmd === "delete_note") {
      for (i = 0; i < notes.length; i++) if (notes[i].id === a.id) break;
      if (cmd === "delete_note") {
        if (i < notes.length) notes.splice(i, 1);
        return Promise.resolve();
      }
      c = checkNote(a.body);
      if (c.err) return Promise.reject(c.err);
      if (i === notes.length) return Promise.reject("Note not found");
      notes[i].body = c.body; notes[i].updated_at = nowSecs();
      return Promise.resolve(copy(notes[i]));
    }
    if (cmd === "add_task") {
      c = checkTimes(a.due, a.dueTime, a.remindAt);
      if (c) return Promise.reject(c);
      t = { id: ++fakeId, title: a.title.trim(), list: a.list.trim() || DEFAULT_LIST, priority: a.priority,
            due: a.due, due_time: a.dueTime == null ? null : a.dueTime, remind_at: a.remindAt == null ? null : a.remindAt,
            reminded: false, done: false, created_at: new Date().toISOString() };
      mem.push(t);
      return Promise.resolve(JSON.parse(JSON.stringify(t)));
    }
    for (i = 0; i < mem.length; i++) if (mem[i].id === a.id) break;
    if (i === mem.length) return Promise.reject("Task not found");
    if (cmd === "update_task") {
      c = checkTimes(a.due, a.dueTime, a.remindAt);
      if (c) return Promise.reject(c);
      var newRemind = a.remindAt == null ? null : a.remindAt;
      if (newRemind !== mem[i].remind_at) mem[i].reminded = false;
      mem[i].remind_at = newRemind;
      mem[i].due_time = a.dueTime == null ? null : a.dueTime;
      mem[i].title = a.title.trim(); mem[i].list = a.list.trim() || DEFAULT_LIST;
      mem[i].priority = a.priority; mem[i].due = a.due;
      return Promise.resolve(JSON.parse(JSON.stringify(mem[i])));
    }
    if (cmd === "set_done") { mem[i].done = !!a.done; return Promise.resolve(); }
    if (cmd === "delete_task") { mem.splice(i, 1); return Promise.resolve(); }
    return Promise.reject("Unknown command");
  };
})();

// --- helpers ---
function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

function el(tag, cls, text) {
  var n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function errText(err) {
  return typeof err === "string" ? err : (err && err.message) || JSON.stringify(err);
}

function todayStr() {
  var d = new Date();
  function p(n) { return (n < 10 ? "0" : "") + n; }
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
}

function pad2(n) { return (n < 10 ? "0" : "") + n; }

// Local "YYYY-MM-DD HH:MM" for now.
function nowStamp() {
  var d = new Date();
  return todayStr() + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
}

// "2026-12-20 14:30", or the date only; "" without a date.
function fmtDue(t) {
  if (!t || !t.due) return "";
  return t.due_time ? t.due + " " + t.due_time : t.due;
}

// Open task whose due moment has passed (local time). With a time: past date+time, else past the date.
function taskOverdue(t) {
  if (!t || t.done || !t.due) return false;
  if (t.due_time) return t.due + " " + t.due_time < nowStamp();
  return t.due < todayStr();
}

function findTask(id) {
  for (var i = 0; i < state.tasks.length; i++) if (state.tasks[i].id === id) return state.tasks[i];
  return null;
}

function countFor(id) {
  var n = 0;
  for (var i = 0; i < state.tasks.length; i++) {
    var done = !!state.tasks[i].done;
    if (id === "all" || (id === "open" && !done) || (id === "done" && done)) n++;
  }
  return n;
}

function listNames() {
  var seen = {}, out = [];
  state.tasks.forEach(function (t) { if (!seen[t.list]) { seen[t.list] = 1; out.push(t.list); } });
  out.sort(function (a, b) { return a.localeCompare(b, "en"); });
  return out;
}

function openCountIn(list) {
  var n = 0;
  state.tasks.forEach(function (t) { if (t.list === list && !t.done) n++; });
  return n;
}

function visibleTasks() {
  var out = state.tasks.filter(function (t) {
    if (state.list !== null) return t.list === state.list;
    if (state.filter === "open") return !t.done;
    if (state.filter === "done") return !!t.done;
    return true;
  });
  out.sort(function (a, b) {
    if (!!a.done !== !!b.done) return a.done ? 1 : -1;
    var ad = a.due ? a.due + " " + (a.due_time || "00:00") : "9999-99-99", bd = b.due ? b.due + " " + (b.due_time || "00:00") : "9999-99-99";
    if (ad !== bd) return ad < bd ? -1 : 1;
    if (a.priority !== b.priority) return b.priority - a.priority;
    return a.id < 0 || b.id < 0 ? (a.id < 0 ? 1 : -1) : a.id - b.id;
  });
  return out;
}

function title() {
  if (state.list !== null) return state.list;
  for (var i = 0; i < FILTERS.length; i++) if (FILTERS[i].id === state.filter) return FILTERS[i].label;
  return "";
}

// --- toast ---
var toastTimer = null;
function toast(msg) {
  var t = document.getElementById("toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.classList.remove("show"); }, 4500);
}

// --- shell (built once, never replaced, so focus and typed input survive render()) ---
var ui = {};
var editNode = null;

function buildPrioSelect(value) {
  var s = el("select", "inp inp-sel");
  PRIOS.forEach(function (p) {
    var o = el("option", "", p.label);
    o.value = String(p.v);
    s.appendChild(o);
  });
  s.value = String(value);
  return s;
}

// Time input + "Remind me" input. Clearing the date clears the time.
function buildTimeFields(t, dueInput) {
  var time = el("input", "inp inp-time"); time.type = "time"; time.setAttribute("aria-label", "Due time");
  var remind = el("input", "inp inp-remind"); remind.type = "datetime-local"; remind.setAttribute("aria-label", "Remind me");
  if (t) {
    time.value = t.due_time || "";
    remind.value = t.remind_at ? t.remind_at.replace(" ", "T") : "";
  }
  dueInput.addEventListener("input", function () { if (!dueInput.value) time.value = ""; });
  dueInput.addEventListener("change", function () { if (!dueInput.value) time.value = ""; });
  var lab = el("label", "remind-lab");
  lab.appendChild(el("span", "remind-t", "Remind me"));
  lab.appendChild(remind);
  return { time: time, remind: remind, label: lab };
}

function buildShell() {
  var app = document.getElementById("app");
  app.textContent = "";

  var rail = el("aside", "rail");
  var brand = el("div", "brand");
  brand.appendChild(el("span", "wordmark", "Raku"));
  rail.appendChild(brand);
  var scroll = el("div", "rail-scroll");
  var g0 = el("div", "group");
  g0.appendChild(el("div", "group-head", "Views"));
  ui.views = el("nav", "nav");
  g0.appendChild(ui.views);
  var g1 = el("div", "group");
  g1.appendChild(el("div", "group-head", "Tasks"));
  ui.nav = el("nav", "nav");
  g1.appendChild(ui.nav);
  var g2 = el("div", "group");
  g2.appendChild(el("div", "group-head", "Lists"));
  ui.lists = el("nav", "nav");
  g2.appendChild(ui.lists);
  scroll.appendChild(g0);
  scroll.appendChild(g1);
  scroll.appendChild(g2);
  rail.appendChild(scroll);

  var qn = el("div", "quick");
  ui.quick = el("input", "inp inp-quick");
  ui.quick.type = "text"; ui.quick.placeholder = "Quick note\u2026";
  ui.quick.setAttribute("aria-label", "Quick note"); ui.quick.autocomplete = "off";
  qn.appendChild(ui.quick);
  rail.appendChild(qn);

  var main = el("main", "main");
  ui.main = main;
  ui.view = el("div", "view view-tasks");
  ui.view.appendChild(el("div", "head"));
  ui.title = el("h1", "title");
  ui.sub = el("p", "sub");
  ui.view.appendChild(ui.title);
  ui.view.appendChild(ui.sub);

  ui.body = el("div", "body");
  ui.error = el("div", "error");
  ui.error.hidden = true;
  ui.error.appendChild(el("div", "error-t", "Error on startup"));
  ui.errorMsg = el("p", "error-m");
  ui.error.appendChild(ui.errorMsg);
  ui.body.appendChild(ui.error);

  // add form
  ui.form = el("form", "add");
  ui.form.noValidate = true;
  ui.fTitle = el("input", "inp inp-title");
  ui.fTitle.type = "text"; ui.fTitle.placeholder = "New task";
  ui.fTitle.setAttribute("aria-label", "Title"); ui.fTitle.autocomplete = "off";
  ui.fList = el("input", "inp inp-list");
  ui.fList.type = "text"; ui.fList.value = DEFAULT_LIST; ui.fList.setAttribute("list", "lists-dl");
  ui.fList.setAttribute("aria-label", "List"); ui.fList.autocomplete = "off";
  ui.fPrio = buildPrioSelect(0);
  ui.fPrio.setAttribute("aria-label", "Priority");
  ui.fDue = el("input", "inp inp-date");
  ui.fDue.type = "date"; ui.fDue.setAttribute("aria-label", "Due on");
  var tf = buildTimeFields(null, ui.fDue);
  ui.fTime = tf.time; ui.fRemind = tf.remind;
  var btn = el("button", "btn-primary", "Add");
  btn.type = "submit";
  ui.fErr = el("div", "form-err");
  ui.fErr.setAttribute("role", "alert");
  var row1 = el("div", "add-row");
  row1.appendChild(ui.fTitle);
  row1.appendChild(btn);
  var row2 = el("div", "add-row add-opts");
  row2.appendChild(ui.fList); row2.appendChild(ui.fPrio); row2.appendChild(ui.fDue); row2.appendChild(ui.fTime);
  var row3 = el("div", "add-row add-opts"); row3.appendChild(tf.label);
  ui.form.appendChild(row1); ui.form.appendChild(row2); ui.form.appendChild(row3); ui.form.appendChild(ui.fErr);
  ui.body.appendChild(ui.form);

  ui.dl = el("datalist"); ui.dl.id = "lists-dl";
  ui.body.appendChild(ui.dl);

  ui.rows = el("div", "rows");
  ui.body.appendChild(ui.rows);
  ui.empty = el("div", "empty");
  ui.empty.appendChild(el("div", "empty-t", "No tasks"));
  ui.body.appendChild(ui.empty);

  ui.view.appendChild(ui.body);
  main.appendChild(ui.view);
  var t = el("div", "toast"); t.id = "toast"; t.setAttribute("role", "status");
  main.appendChild(t);

  app.appendChild(rail);
  app.appendChild(main);

  ui.form.addEventListener("submit", function (e) { e.preventDefault(); submitAdd(); });
  ui.fTitle.addEventListener("input", function () { ui.fErr.textContent = ""; });
  ui.quick.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); submitQuick(); }
  });
}

function navButton(label, count, active, attr, val) {
  var b = el("button", "link" + (active ? " active" : ""));
  b.type = "button";
  b.setAttribute(attr, val);
  b.appendChild(el("span", "link-t", label));
  if (count !== null) b.appendChild(el("span", "count", String(count)));
  return b;
}

function playEnter(root) {
  var r = root || (views[state.view] && views[state.view].root) || ui.view;
  r.classList.remove("enter");
  void r.offsetWidth;
  r.classList.add("enter");
}

// --- rows ---
function prioMarker(p) {
  var d = el("span", "prio" + (PRIOS[p] && PRIOS[p].cls ? " " + PRIOS[p].cls : ""));
  if (p > 0 && PRIOS[p]) d.title = "Priority: " + PRIOS[p].label.toLowerCase();
  return d;
}

function bellIcon() {
  var ns = "http://www.w3.org/2000/svg";
  var svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 16 16"); svg.setAttribute("width", "11"); svg.setAttribute("height", "11");
  svg.setAttribute("aria-hidden", "true"); svg.setAttribute("class", "bell-ico");
  var p = document.createElementNS(ns, "path");
  p.setAttribute("d", "M8 1.5a4 4 0 0 0-4 4v2.6L2.5 11v1h11v-1L12 8.1V5.5a4 4 0 0 0-4-4zM6.5 13.5a1.5 1.5 0 0 0 3 0z");
  p.setAttribute("fill", "currentColor");
  svg.appendChild(p);
  return svg;
}

function buildRow(t) {
  var pending = t.id < 0;
  var overdue = taskOverdue(t);
  var row = el("div", "row" + (t.done ? " done" : "") + (pending ? " pending" : ""));
  row.setAttribute("data-id", String(t.id));

  var chk = el("button", "check" + (t.done ? " on" : ""));
  chk.type = "button";
  chk.setAttribute("data-act", "toggle");
  chk.setAttribute("aria-label", t.done ? "Mark as open" : "Mark as done");
  chk.setAttribute("aria-pressed", t.done ? "true" : "false");
  chk.disabled = pending;
  row.appendChild(chk);
  row.appendChild(prioMarker(t.priority));

  var main = el("div", "row-main");
  main.appendChild(el("div", "row-title", t.title));
  var meta = el("div", "row-meta");
  meta.appendChild(el("span", "row-list", t.list));
  if (t.due) meta.appendChild(el("span", "row-due" + (overdue ? " overdue" : ""), fmtDue(t)));
  if (t.remind_at) {
    var bell = el("span", "row-bell");
    bell.title = "Reminder: " + t.remind_at;
    bell.appendChild(bellIcon());
    bell.appendChild(document.createTextNode(t.remind_at));
    meta.appendChild(bell);
  }
  main.appendChild(meta);
  row.appendChild(main);

  var acts = el("div", "row-acts");
  var ed = el("button", "act", "Edit");
  ed.type = "button"; ed.setAttribute("data-act", "edit"); ed.disabled = pending;
  var del = el("button", "act act-del", "Delete");
  del.type = "button"; del.setAttribute("data-act", "delete"); del.disabled = pending;
  acts.appendChild(ed); acts.appendChild(del);
  row.appendChild(acts);
  return row;
}

function buildEditRow(t) {
  var row = el("form", "row editing");
  row.noValidate = true;
  row.setAttribute("data-id", String(t.id));
  var fTitle = el("input", "inp inp-title"); fTitle.type = "text"; fTitle.value = t.title;
  fTitle.setAttribute("aria-label", "Title"); fTitle.autocomplete = "off";
  var fList = el("input", "inp inp-list"); fList.type = "text"; fList.value = t.list;
  fList.setAttribute("list", "lists-dl"); fList.setAttribute("aria-label", "List"); fList.autocomplete = "off";
  var fPrio = buildPrioSelect(t.priority); fPrio.setAttribute("aria-label", "Priority");
  var fDue = el("input", "inp inp-date"); fDue.type = "date"; fDue.value = t.due || "";
  fDue.setAttribute("aria-label", "Due on");
  var tf = buildTimeFields(t, fDue);
  var err = el("div", "form-err"); err.setAttribute("role", "alert");
  var save = el("button", "btn-primary btn-sm", "Save"); save.type = "submit";
  var cancel = el("button", "act", "Cancel"); cancel.type = "button";

  var r1 = el("div", "add-row"); r1.appendChild(fTitle);
  var r2 = el("div", "add-row add-opts");
  r2.appendChild(fList); r2.appendChild(fPrio); r2.appendChild(fDue); r2.appendChild(tf.time);
  var r2b = el("div", "add-row add-opts"); r2b.appendChild(tf.label);
  var r3 = el("div", "edit-btns"); r3.appendChild(save); r3.appendChild(cancel);
  row.appendChild(r1); row.appendChild(r2); row.appendChild(r2b); row.appendChild(err); row.appendChild(r3);

  fTitle.addEventListener("input", function () { err.textContent = ""; });
  cancel.addEventListener("click", cancelEdit);
  row.addEventListener("keydown", function (e) { if (e.key === "Escape") { e.preventDefault(); cancelEdit(); } });
  row.addEventListener("submit", function (e) {
    e.preventDefault();
    var v = validate(fTitle.value, fDue.value, tf.time.value, tf.remind.value);
    if (v.error) { err.textContent = v.error; fTitle.focus(); return; }
    saveEdit(t.id, v.title, fList.value.trim() || DEFAULT_LIST, parseInt(fPrio.value, 10) || 0, v.due, v.dueTime, v.remindAt);
  });
  row._focus = function () { fTitle.focus(); fTitle.select(); };
  return row;
}

function validate(rawTitle, rawDue, rawTime, rawRemind) {
  var title = rawTitle.trim();
  if (!title) return { error: "Please enter a title." };
  var due = rawDue ? rawDue : null;
  if (due !== null && !DATE_RE.test(due)) return { error: "Invalid date." };
  var dueTime = rawTime ? rawTime : null;
  if (dueTime !== null) {
    if (!TIME_RE.test(dueTime)) return { error: "Invalid time." };
    if (due === null) return { error: "A time requires a due date." };
  }
  var remindAt = rawRemind ? rawRemind.replace("T", " ") : null;
  if (remindAt !== null && !REMIND_RE.test(remindAt)) return { error: "Invalid reminder." };
  return { title: title, due: due, dueTime: dueTime, remindAt: remindAt };
}

// Synchronous, never calls invoke. Rail first, then the active view's update().
function render() {
  if (!ui.view) return;
  // a list that no longer has tasks falls back to the filter view
  if (state.list !== null && listNames().indexOf(state.list) < 0) {
    state.list = null;
    if (state.view === "tasks") playEnter();
  }
  if (state.editId !== null && !findTask(state.editId)) { state.editId = null; editNode = null; }
  renderRail();
  var v = views[state.view];
  if (v && v.inst) v.inst.update();
}

function renderRail() {
  ui.views.textContent = "";
  VIEW_DEFS.forEach(function (d) {
    var v = views[d.id];
    if (!v) return;
    var count = d.id === "tasks" ? countFor("open") : d.id === "notes" ? state.notes.length : null;
    ui.views.appendChild(navButton(v.label || d.label, count, state.view === d.id, "data-view", d.id));
  });
  var tv = state.view === "tasks";
  ui.nav.textContent = "";
  FILTERS.forEach(function (f) {
    ui.nav.appendChild(navButton(f.label, countFor(f.id), tv && f.id === state.filter && state.list === null, "data-filter", f.id));
  });
  ui.lists.textContent = "";
  var names = listNames();
  if (!names.length && ready) ui.lists.appendChild(el("div", "rail-empty", "No lists yet"));
  names.forEach(function (n) {
    ui.lists.appendChild(navButton(n, openCountIn(n), tv && state.list === n, "data-list", n));
  });
}

// Task view update. Does not touch the add form or an open edit form.
function renderTasks() {
  ui.error.hidden = !initError;
  if (initError) ui.errorMsg.textContent = initError;
  ui.form.hidden = !!initError;

  var names = listNames();
  ui.dl.textContent = "";
  var dlNames = names.slice();
  if (dlNames.indexOf(DEFAULT_LIST) < 0) dlNames.unshift(DEFAULT_LIST);
  dlNames.forEach(function (n) { var o = el("option"); o.value = n; ui.dl.appendChild(o); });

  var vis = visibleTasks();
  ui.title.textContent = title();
  ui.sub.textContent = ready ? vis.length + " shown · " + state.tasks.length + " total" : "";

  var ae = document.activeElement, keep = null;
  if (editNode && ae && editNode.contains(ae)) {
    keep = { node: ae, s: null, e: null, d: null };
    try { keep.s = ae.selectionStart; keep.e = ae.selectionEnd; keep.d = ae.selectionDirection; } catch (x) {}
  }
  var frag = document.createDocumentFragment();
  vis.forEach(function (t) {
    frag.appendChild(t.id === state.editId && editNode ? editNode : buildRow(t));
  });
  ui.rows.textContent = "";
  ui.rows.appendChild(frag);
  if (keep && document.activeElement !== keep.node) {
    keep.node.focus();
    if (keep.s !== null) { try { keep.node.setSelectionRange(keep.s, keep.e, keep.d || "none"); } catch (x) {} }
  }
  ui.empty.hidden = !ready || vis.length > 0 || !!initError;
}

// --- view registry and switching (no invoke, no await) ---
var views = {};

// mount(root) -> { update() }; called lazily on first show, update() on every render() while active.
function registerView(id, label, mount) {
  views[id] = { id: id, label: label, mount: mount, root: null, inst: null };
  if (ui.view) render();
}

function switchTo(id) {
  var v = views[id];
  if (!v) return;
  if (!v.root) {
    var root = el("div", "view view-" + id);
    root.hidden = true;
    ui.main.appendChild(root);
    try {
      v.inst = v.mount(root) || { update: function () {} };
    } catch (x) {
      ui.main.removeChild(root);
      toast("Could not load view: " + errText(x));
      return;
    }
    v.root = root;
  }
  state.editId = null; editNode = null;
  Object.keys(views).forEach(function (k) { if (views[k].root) views[k].root.hidden = k !== id; });
  state.view = id;
  render();
  playEnter(v.root);
}

function switchView(list, filter) {
  state.list = list;
  if (filter) state.filter = filter;
  if (list !== null) ui.fList.value = list;
  switchTo("tasks");
}

// Jump to a task: tasks view, filters cleared so it is visible, scrolled into view, edit form open.
function openTask(id) {
  var t = findTask(id);
  if (!t || t.id < 0) return;
  state.list = null; state.filter = "all";
  switchTo("tasks");
  startEdit(id);
  if (editNode && editNode.scrollIntoView) editNode.scrollIntoView({ block: "center" });
}

// --- mutations (optimistic) ---
var tempId = 0;

// Optimistic add. Resolves with the saved task, or null after reverting (toast already shown).
function addTask(title, list, prio, due, dueTime, remindAt) {
  var tmp = { id: --tempId, title: title, list: list, priority: prio, due: due, due_time: dueTime, remind_at: remindAt,
              reminded: false, done: false, created_at: "" };
  state.tasks.push(tmp);
  render();
  return api("add_task", { title: tmp.title, list: tmp.list, priority: tmp.priority, due: tmp.due,
                            dueTime: tmp.due_time, remindAt: tmp.remind_at }).then(function (real) {
    var i = state.tasks.indexOf(tmp);
    if (findTask(real.id)) { if (i >= 0) state.tasks.splice(i, 1); }
    else if (i >= 0) state.tasks[i] = real;
    else state.tasks.push(real);
    render();
    return real;
  }, function (err) {
    var i = state.tasks.indexOf(tmp);
    if (i >= 0) state.tasks.splice(i, 1);
    render();
    toast("Add failed: " + errText(err));
    return null;
  });
}

function submitAdd() {
  var v = validate(ui.fTitle.value, ui.fDue.value, ui.fTime.value, ui.fRemind.value);
  if (v.error) { ui.fErr.textContent = v.error; ui.fTitle.focus(); return; }
  ui.fErr.textContent = "";
  var list = ui.fList.value.trim() || DEFAULT_LIST;
  var prio = parseInt(ui.fPrio.value, 10) || 0;
  ui.fTitle.value = ""; ui.fDue.value = ""; ui.fTime.value = ""; ui.fRemind.value = ""; ui.fList.value = list;
  addTask(v.title, list, prio, v.due, v.dueTime, v.remindAt);
  ui.fTitle.focus();
}

function submitQuick() {
  var body = ui.quick.value;
  if (!body.trim()) return;
  if (typeof addNote !== "function") { toast("Notes are not available."); return; }
  ui.quick.value = "";
  ui.quick.focus();
  addNote(body).then(function (note) {
    if (note) toast("Note saved");
    else if (!ui.quick.value) ui.quick.value = body; // failed: give the text back
  });
}

function toggleTask(id) {
  var t = findTask(id);
  if (!t || t.id < 0) return;
  var prev = !!t.done;
  t.done = !prev;
  render();
  api("set_done", { id: id, done: t.done }).then(null, function (err) {
    var cur = findTask(id);
    if (cur) cur.done = prev;
    render();
    toast("Save failed: " + errText(err));
  });
}

function deleteTask(id) {
  var i = -1;
  for (var k = 0; k < state.tasks.length; k++) if (state.tasks[k].id === id) { i = k; break; }
  if (i < 0 || id < 0) return;
  var removed = state.tasks.splice(i, 1)[0];
  render();
  api("delete_task", { id: id }).then(null, function (err) {
    state.tasks.splice(Math.min(i, state.tasks.length), 0, removed);
    render();
    toast("Delete failed: " + errText(err));
  });
}

function startEdit(id) {
  var t = findTask(id);
  if (!t || t.id < 0) return;
  state.editId = id;
  editNode = buildEditRow(t);
  render();
  editNode._focus();
}

function cancelEdit() {
  state.editId = null; editNode = null;
  render();
}

function saveEdit(id, title, list, prio, due, dueTime, remindAt) {
  var t = findTask(id);
  if (!t) return cancelEdit();
  var prev = { title: t.title, list: t.list, priority: t.priority, due: t.due, due_time: t.due_time,
               remind_at: t.remind_at, reminded: t.reminded };
  if (remindAt !== (t.remind_at || null)) t.reminded = false;
  t.title = title; t.list = list; t.priority = prio; t.due = due; t.due_time = dueTime; t.remind_at = remindAt;
  state.editId = null; editNode = null;
  render();
  api("update_task", { id: id, title: title, list: list, priority: prio, due: due, dueTime: dueTime, remindAt: remindAt }).then(null, function (err) {
    var cur = findTask(id);
    if (cur) { cur.title = prev.title; cur.list = prev.list; cur.priority = prev.priority; cur.due = prev.due;
      cur.due_time = prev.due_time; cur.remind_at = prev.remind_at; cur.reminded = prev.reminded; }
    render();
    toast("Save failed: " + errText(err));
  });
}

document.addEventListener("click", function (e) {
  var t = e.target;
  if (!t.closest) return;
  var vw = t.closest("[data-view]");
  if (vw) return switchTo(vw.getAttribute("data-view"));
  var f = t.closest("[data-filter]");
  if (f) return switchView(null, f.getAttribute("data-filter"));
  var l = t.closest("[data-list]");
  if (l) return switchView(l.getAttribute("data-list"), null);
  var a = t.closest("[data-act]");
  if (a) {
    var row = a.closest(".row");
    var id = row ? parseInt(row.getAttribute("data-id"), 10) : NaN;
    if (isNaN(id)) return;
    var act = a.getAttribute("data-act");
    if (act === "toggle") toggleTask(id);
    else if (act === "edit") startEdit(id);
    else if (act === "delete") deleteTask(id);
  }
});

document.addEventListener("keydown", function (e) {
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "N" || e.key === "n")) {
    e.preventDefault();
    if (ui.quick) { ui.quick.focus(); ui.quick.select(); }
  }
});

function loadNotes() {
  api("list_notes").then(function (notes) {
    var loaded = (Array.isArray(notes) ? notes : []).filter(function (n) { return !notesGone[n.id]; });
    // keep notes added/edited while the load was pending (temp rows, newer local versions)
    var cur = {};
    state.notes.forEach(function (n) { cur[n.id] = n; });
    var have = {};
    loaded = loaded.map(function (n) { have[n.id] = 1; return cur[n.id] || n; });
    state.notes = loaded.concat(state.notes.filter(function (n) { return !have[n.id]; }));
    notesReady = true; notesGone = {};
    render();
  }, function (err) {
    notesError = errText(err);
    notesReady = true;
    render();
  });
}

function start() {
  buildShell();
  views.tasks = { id: "tasks", label: "Tasks", mount: null, root: ui.view, inst: { update: renderTasks } };
  render();
  api("init").then(function (tasks) {
    var loaded = Array.isArray(tasks) ? tasks : [];
    // keep tasks added while init was pending (temp rows, or already saved ones init did not include)
    var have = {};
    loaded.forEach(function (t) { have[t.id] = 1; });
    state.tasks = loaded.concat(state.tasks.filter(function (t) { return !have[t.id]; }));
    ready = true;
    render();
    loadNotes();
  }, function (err) {
    initError = errText(err);
    ready = true;
    render();
    loadNotes();
  });
}

start();
