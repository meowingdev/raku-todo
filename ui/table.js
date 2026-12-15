"use strict";

// Table view: all tasks in a sortable, filterable <table>.
// Pure helpers first (testable with node), DOM below.

var TBL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
var TBL_PRIO_LABELS = ["Keine", "Niedrig", "Mittel", "Hoch"];

// --- pure helpers ---
// Valid due date string or null (invalid/missing/impossible dates such as 2026-02-31 count as null).
function tblDue(t) {
  var s = t && t.due;
  if (typeof s !== "string" || !TBL_DATE_RE.test(s)) return null;
  var d = new Date(s + "T00:00:00Z");
  if (isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null;
  return s;
}

// created_at is integer seconds (backend), an ISO string (browser fake) or empty (pending). -> ms or null.
function tblCreated(t) {
  var c = t && t.created_at, ms;
  if (typeof c === "number") ms = c * 1000;
  else if (typeof c === "string" && c) ms = Date.parse(c);
  else return null;
  return isNaN(ms) ? null : ms;
}

function tblPrio(t) {
  var p = t && t.priority;
  return typeof p === "number" && p >= 0 && p <= 3 ? p : 0;
}

function tblText(a, b) {
  var x = String(a || "").toLowerCase(), y = String(b || "").toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

// Column accessors: value or null (null sorts last in both directions).
var TBL_COLS = {
  status: function (t) { return t.done ? 1 : 0; },
  title: function (t) { return String(t.title || "").toLowerCase(); },
  list: function (t) { return String(t.list || "").toLowerCase(); },
  prio: function (t) { return tblPrio(t); },
  due: function (t) { return tblDue(t); },
  created: function (t) { return tblCreated(t); },
};

function tblCmpVal(x, y) { return x < y ? -1 : x > y ? 1 : 0; }

// Stable sort (decorate with index). key: a TBL_COLS key, or null for the default order:
// open first, priority desc, due asc (nulls last). dir: "asc" | "desc" (ignored for the default).
function sortTasks(tasks, key, dir) {
  var sign = dir === "desc" ? -1 : 1;
  var acc = key ? TBL_COLS[key] : null;
  var deco = tasks.map(function (t, i) { return { t: t, i: i }; });
  deco.sort(function (A, B) {
    var a = A.t, b = B.t, c, x, y;
    if (!acc) {
      c = (a.done ? 1 : 0) - (b.done ? 1 : 0);
      if (c) return c;
      c = tblPrio(b) - tblPrio(a);
      if (c) return c;
      x = tblDue(a); y = tblDue(b);
      if (x !== y) {
        if (x === null) return 1;
        if (y === null) return -1;
        return tblCmpVal(x, y);
      }
      return A.i - B.i;
    }
    x = acc(a); y = acc(b);
    if (x === null || y === null) {
      if (x !== y) return x === null ? 1 : -1; // nulls last in both directions
    } else {
      c = tblCmpVal(x, y);
      if (c) return c * sign;
    }
    return A.i - B.i;
  });
  return deco.map(function (d) { return d.t; });
}

// Case-insensitive match on title or list; status "all" | "open" | "done".
function filterTasks(tasks, text, status) {
  var q = String(text || "").trim().toLowerCase();
  return tasks.filter(function (t) {
    if (status === "open" && t.done) return false;
    if (status === "done" && !t.done) return false;
    if (!q) return true;
    return String(t.title || "").toLowerCase().indexOf(q) >= 0 || String(t.list || "").toLowerCase().indexOf(q) >= 0;
  });
}

function tblFmtCreated(t) {
  var ms = tblCreated(t);
  if (ms === null) return "";
  var d = new Date(ms);
  function p(n) { return (n < 10 ? "0" : "") + n; }
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
}

// --- view ---
if (typeof registerView === "function") (function () {
  var COLUMNS = [
    { key: "status", label: "Status", cls: "c-status" },
    { key: "title", label: "Titel", cls: "c-title" },
    { key: "list", label: "Liste", cls: "c-list" },
    { key: "prio", label: "Priorität", cls: "c-prio" },
    { key: "due", label: "Fällig", cls: "c-due" },
    { key: "created", label: "Erstellt", cls: "c-created" },
  ];
  var sort = { key: null, dir: "asc" };
  var f = { text: "", status: "all" };
  var v = {};

  function setSort(key) {
    if (sort.key === key) sort.dir = sort.dir === "asc" ? "desc" : "asc";
    else { sort.key = key; sort.dir = "asc"; }
    update();
  }

  function mount(root) {
    root.appendChild(el("div", "head"));
    root.appendChild(el("h1", "title", "Tabelle"));
    v.sub = el("p", "sub");
    root.appendChild(v.sub);

    v.error = el("div", "error");
    v.error.hidden = true;
    v.error.appendChild(el("div", "error-t", "Fehler beim Start"));
    v.errorMsg = el("p", "error-m");
    v.error.appendChild(v.errorMsg);
    root.appendChild(v.error);

    var bar = el("div", "tbl-bar");
    v.q = el("input", "inp tbl-q");
    v.q.type = "text"; v.q.placeholder = "Filtern nach Titel oder Liste…";
    v.q.setAttribute("aria-label", "Filtern"); v.q.autocomplete = "off";
    v.sel = el("select", "inp inp-sel tbl-sel");
    v.sel.setAttribute("aria-label", "Status");
    [["all", "Alle"], ["open", "Offen"], ["done", "Erledigt"]].forEach(function (o) {
      var op = el("option", "", o[1]); op.value = o[0]; v.sel.appendChild(op);
    });
    bar.appendChild(v.q); bar.appendChild(v.sel);
    root.appendChild(bar);

    var wrap = el("div", "tbl-wrap");
    var table = el("table", "tbl");
    var thead = el("thead"), htr = el("tr");
    v.ths = {};
    COLUMNS.forEach(function (c) {
      var th = el("th", c.cls);
      th.scope = "col";
      var b = el("button", "tbl-sort");
      b.type = "button";
      b.appendChild(el("span", "tbl-sort-t", c.label));
      b.appendChild(el("span", "tbl-arrow"));
      b.addEventListener("click", function () { setSort(c.key); });
      th.appendChild(b);
      v.ths[c.key] = th;
      htr.appendChild(th);
    });
    var thA = el("th", "c-acts");
    thA.scope = "col";
    thA.appendChild(el("span", "sr-only", "Aktionen"));
    htr.appendChild(thA);
    thead.appendChild(htr);
    table.appendChild(thead);
    v.tbody = el("tbody");
    table.appendChild(v.tbody);
    wrap.appendChild(table);
    root.appendChild(wrap);

    v.q.addEventListener("input", function () { f.text = v.q.value; update(); });
    v.sel.addEventListener("change", function () { f.status = v.sel.value; update(); });
    return { update: update };
  }

  function cell(cls, child) {
    var td = el("td", cls);
    if (child) td.appendChild(child);
    return td;
  }

  function buildRow(t) {
    var pending = t.id < 0;
    var due = tblDue(t);
    var overdue = !t.done && due !== null && due < todayStr();
    var tr = el("tr", (t.done ? "done" : "") + (pending ? " pending" : ""));
    tr.setAttribute("data-tid", String(t.id));

    var chk = el("button", "check" + (t.done ? " on" : ""));
    chk.type = "button";
    chk.setAttribute("data-role", "toggle");
    chk.setAttribute("aria-label", t.done ? "Als offen markieren" : "Als erledigt markieren");
    chk.setAttribute("aria-pressed", t.done ? "true" : "false");
    chk.disabled = pending;
    chk.addEventListener("click", function () { toggleTask(t.id); });
    tr.appendChild(cell("c-status", chk));

    var link = el("button", "tbl-title", t.title);
    link.type = "button";
    link.setAttribute("data-role", "open");
    link.disabled = pending;
    link.addEventListener("click", function () { openTask(t.id); });
    tr.appendChild(cell("c-title", link));

    tr.appendChild(cell("c-list", null)).textContent = t.list;

    var p = tblPrio(t);
    var pc = el("td", "c-prio");
    var dot = el("span", "prio" + (p > 0 ? " p" + p : ""));
    pc.appendChild(dot);
    pc.appendChild(document.createTextNode(TBL_PRIO_LABELS[p]));
    tr.appendChild(pc);

    var dc = el("td", "c-due num" + (overdue ? " overdue" : ""), due !== null ? due : "");
    tr.appendChild(dc);
    tr.appendChild(el("td", "c-created num", tblFmtCreated(t)));

    var del = el("button", "act act-del", "Löschen");
    del.type = "button";
    del.setAttribute("data-role", "delete");
    del.disabled = pending;
    del.addEventListener("click", function () { deleteTask(t.id); });
    tr.appendChild(cell("c-acts", del));
    return tr;
  }

  function update() {
    var rows = sortTasks(filterTasks(state.tasks, f.text, f.status), sort.key, sort.dir);
    v.sub.textContent = ready ? rows.length + " angezeigt · " + state.tasks.length + " gesamt" : "";
    v.error.hidden = !initError;
    if (initError) v.errorMsg.textContent = initError;

    COLUMNS.forEach(function (c) {
      var th = v.ths[c.key], on = sort.key === c.key;
      th.setAttribute("aria-sort", on ? (sort.dir === "asc" ? "ascending" : "descending") : "none");
      th.classList.toggle("sorted", on);
      th.querySelector(".tbl-arrow").textContent = on ? (sort.dir === "asc" ? "↑" : "↓") : "";
    });

    // Only the tbody is rebuilt; the filter input, select and header buttons keep focus untouched.
    // A focused control inside a row (toggle/title/delete) is re-focused by task id and role.
    var ae = document.activeElement, keep = null;
    if (ae && v.tbody.contains(ae)) {
      var tr = ae.closest("tr");
      keep = { id: tr && tr.getAttribute("data-tid"), role: ae.getAttribute("data-role") };
    }
    var frag = document.createDocumentFragment();
    rows.forEach(function (t) { frag.appendChild(buildRow(t)); });
    if (ready && !rows.length && !(initError && !state.tasks.length)) {
      var tr0 = el("tr", "tbl-empty"), td = el("td", "", state.tasks.length ? "Keine Treffer" : "Keine Aufgaben");
      td.colSpan = COLUMNS.length + 1;
      tr0.appendChild(td);
      frag.appendChild(tr0);
    }
    v.tbody.textContent = "";
    v.tbody.appendChild(frag);
    if (keep && keep.id !== null) {
      var node = v.tbody.querySelector('tr[data-tid="' + keep.id + '"] [data-role="' + keep.role + '"]');
      if (node && !node.disabled && document.activeElement !== node) node.focus();
    }
  }

  registerView("table", "Tabelle", mount);
})();

if (typeof module !== "undefined") {
  module.exports = { sortTasks: sortTasks, filterTasks: filterTasks, tblDue: tblDue, tblCreated: tblCreated };
}
