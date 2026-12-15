"use strict";

// Notes: quicknotes, note body rendering ([[links]] and markdown tables) and the "notes" view.
// Pure helpers first (testable with node), DOM and state below.

var NOTE_MAX_CHARS = 20000;

// --- pure: text helpers ---
function noteNorm(s) { return String(s).trim().toLowerCase(); }

// First line of the trimmed-start body; scans only up to the first line break.
function noteFirstLine(body) {
  var s = String(body).replace(/^\s+/, ""), a = s.indexOf("\n"), b = s.indexOf("\r");
  var e = a < 0 ? b : b < 0 ? a : Math.min(a, b);
  return (e < 0 ? s : s.slice(0, e)).trim();
}

// --- pure: link resolution ---
// Case-insensitive, trimmed. Order: task title, list name, note first line; first match wins.
// Entries that are still pending (negative id) are not linkable yet.
// Build the index once per render/layout, then look up every link in it.
function buildLinkIndex(tasks, notes) {
  var idx = new Map(), i, k;
  tasks = tasks || []; notes = notes || [];
  for (i = 0; i < tasks.length; i++) {
    k = noteNorm(tasks[i].title);
    if (!(tasks[i].id < 0) && k && !idx.has(k)) idx.set(k, { type: "task", id: tasks[i].id });
  }
  for (i = 0; i < tasks.length; i++) {
    k = noteNorm(tasks[i].list);
    if (!(tasks[i].id < 0) && k && !idx.has(k)) idx.set(k, { type: "list", name: tasks[i].list });
  }
  for (i = 0; i < notes.length; i++) {
    if (notes[i].id < 0) continue;
    k = noteNorm(noteFirstLine(notes[i].body));
    if (k && !idx.has(k)) idx.set(k, { type: "note", id: notes[i].id });
  }
  return idx;
}

// -> a fresh target object, or null
function lookupLink(idx, name) {
  var k = noteNorm(name);
  if (!k) return null;
  var t = idx.get(k);
  if (!t) return null;
  return t.type === "list" ? { type: "list", name: t.name } : { type: t.type, id: t.id };
}

function resolveLinkIn(name, tasks, notes) {
  if (!noteNorm(name)) return null;
  return lookupLink(buildLinkIndex(tasks, notes), name);
}

// Single lookup against the current state (built per call, so never stale).
function resolveNoteLink(name) {
  return resolveLinkIn(name, state.tasks, state.notes);
}

// --- pure: [[Name]] scanning ---
// Returns segments: { text } or { link: true, name, raw }. Empty [[]], unclosed [[x, names spanning
// lines and nested [[ are left as plain text.
function parseInline(text) {
  text = String(text);
  var out = [], last = 0, from = 0, s, e, inner;
  while (true) {
    s = text.indexOf("[[", from);
    if (s < 0) break;
    e = text.indexOf("]]", s + 2);
    if (e < 0) break;
    inner = text.slice(s + 2, e);
    if (inner.indexOf("[[") >= 0) { from = s + 1; continue; }
    if (inner.indexOf("\n") >= 0 || inner.indexOf("\r") >= 0 || !inner.trim()) { from = s + 2; continue; }
    if (s > last) out.push({ text: text.slice(last, s) });
    out.push({ link: true, name: inner.trim(), raw: text.slice(s, e + 2) });
    last = from = e + 2;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

// --- pure: block parsing ---
function splitCells(line) {
  var s = String(line).trim(), cells = [], cur = "", endedOnSep = false, i, c;
  if (s.charAt(0) === "|") s = s.slice(1);
  for (i = 0; i < s.length; i++) {
    c = s.charAt(i);
    endedOnSep = false;
    if (c === "\\" && s.charAt(i + 1) === "|") { cur += "|"; i++; }
    else if (c === "|") { cells.push(cur.trim()); cur = ""; endedOnSep = true; }
    else cur += c;
  }
  if (!endedOnSep) cells.push(cur.trim());
  return cells;
}

function isSeparatorRow(line) {
  var cells = splitCells(line);
  if (!cells.length) return false;
  for (var i = 0; i < cells.length; i++) if (!/^:?-+:?$/.test(cells[i])) return false;
  return true;
}

function startsWithPipe(line) { return /^\s*\|/.test(line); }

// body -> [{ type: "text", text } | { type: "table", head: [], align: [], rows: [[]] }]
function parseNoteBlocks(body) {
  var lines = String(body).split(/\r\n|\r|\n/), blocks = [], buf = [], i = 0, j, run;
  function flush() {
    var t = buf.join("\n");
    if (t.trim()) blocks.push({ type: "text", text: t });
    buf = [];
  }
  while (i < lines.length) {
    if (!startsWithPipe(lines[i])) { buf.push(lines[i]); i++; continue; }
    j = i;
    while (j < lines.length && startsWithPipe(lines[j])) j++;
    run = lines.slice(i, j);
    i = j;
    if (run.length >= 2 && isSeparatorRow(run[1])) {
      flush();
      var head = splitCells(run[0]), sep = splitCells(run[1]);
      var rows = run.slice(2).map(splitCells), cols = Math.max(head.length, 1), r, k;
      for (r = 0; r < rows.length; r++) cols = Math.max(cols, rows[r].length);
      var align = [];
      for (k = 0; k < cols; k++) {
        var sc = sep[k] || "";
        align.push(sc.charAt(0) === ":" && sc.charAt(sc.length - 1) === ":" ? "center" : sc.charAt(sc.length - 1) === ":" ? "right" : "");
      }
      while (head.length < cols) head.push("");
      for (r = 0; r < rows.length; r++) while (rows[r].length < cols) rows[r].push("");
      blocks.push({ type: "table", head: head, align: align, rows: rows });
    } else {
      buf = buf.concat(run);
    }
  }
  flush();
  return blocks;
}

// All non-empty [[Name]] names in a body (trimmed, in order, duplicates kept).
function extractLinks(body) {
  var names = [];
  function scan(t) { parseInline(t).forEach(function (s) { if (s.link) names.push(s.name); }); }
  parseNoteBlocks(body).forEach(function (b) {
    if (b.type === "text") scan(b.text);
    else { b.head.forEach(scan); b.rows.forEach(function (r) { r.forEach(scan); }); }
  });
  return names;
}

// --- DOM: body rendering (createElement/textContent only) ---
var LINK_LABEL = { task: "Task", list: "List", note: "Note" };

function appendInline(parent, text, onLink, idx) {
  parseInline(text).forEach(function (seg) {
    if (!seg.link) { parent.appendChild(document.createTextNode(seg.text)); return; }
    var target = idx ? lookupLink(idx, seg.name) : resolveNoteLink(seg.name);
    if (!target) { parent.appendChild(document.createTextNode(seg.raw)); return; }
    var chip = el("button", "chip chip-" + target.type, seg.name);
    chip.type = "button";
    chip.title = LINK_LABEL[target.type];
    chip.addEventListener("click", function (e) {
      e.stopPropagation();
      if (onLink) onLink(target);
    });
    parent.appendChild(chip);
  });
}

function renderNoteBody(container, body, onLink, idx) {
  container.textContent = "";
  parseNoteBlocks(body).forEach(function (b) {
    if (b.type === "text") {
      var p = el("div", "nb-text");
      appendInline(p, b.text, onLink, idx);
      container.appendChild(p);
      return;
    }
    var wrap = el("div", "nb-table-wrap");
    var table = el("table", "nb-table");
    var thead = el("thead"), htr = el("tr");
    b.head.forEach(function (h, k) {
      var th = el("th");
      if (b.align[k]) th.style.textAlign = b.align[k];
      appendInline(th, h, onLink, idx);
      htr.appendChild(th);
    });
    thead.appendChild(htr);
    table.appendChild(thead);
    var tbody = el("tbody");
    b.rows.forEach(function (row) {
      var tr = el("tr");
      row.forEach(function (c, k) {
        var td = el("td");
        if (b.align[k]) td.style.textAlign = b.align[k];
        appendInline(td, c, onLink, idx);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    container.appendChild(wrap);
  });
}

// --- state: notes ---
function findNote(id) {
  for (var i = 0; i < state.notes.length; i++) if (state.notes[i].id === id) return state.notes[i];
  return null;
}

function noteLen(s) { return Array.from(String(s)).length; }

// Optimistic add. Resolves with the saved note, or null after reverting (toast already shown).
function addNote(body) {
  var text = String(body).trim();
  if (!text) { toast("Note must not be empty"); return Promise.resolve(null); }
  var tmp = { id: --tempId, body: text, created_at: 0, updated_at: 0 };
  state.notes.push(tmp);
  render();
  return api("add_note", { body: text }).then(function (real) {
    var i = state.notes.indexOf(tmp);
    if (findNote(real.id)) { if (i >= 0) state.notes.splice(i, 1); }
    else if (i >= 0) state.notes[i] = real;
    else state.notes.push(real);
    render();
    return real;
  }, function (err) {
    var i = state.notes.indexOf(tmp);
    if (i >= 0) state.notes.splice(i, 1);
    render();
    toast("Saving note failed: " + errText(err));
    return null;
  });
}

// --- view ---
if (typeof registerView === "function") (function () {
  var editId = null, editCard = null, hlId = null, hlTimer = null;
  var converting = {};
  var v = {};

  function fmtTime(secs) {
    if (!secs) return "";
    var d = new Date(secs * 1000);
    if (isNaN(d.getTime())) return "";
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return p(d.getDate()) + "." + p(d.getMonth() + 1) + "." + d.getFullYear() + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  function sortedNotes() {
    return state.notes.slice().sort(function (a, b) {
      var at = a.id < 0, bt = b.id < 0;
      if (at && bt) return a.id - b.id; // more negative = newer
      if (at) return -1;
      if (bt) return 1;
      return (b.updated_at - a.updated_at) || (b.id - a.id);
    });
  }

  function onLink(t) {
    if (t.type === "task") openTask(t.id);
    else if (t.type === "list") switchView(t.name, null);
    else highlight(t.id);
  }

  function highlight(id) {
    var card = v.list.querySelector('[data-note-id="' + id + '"]');
    if (!card) return;
    hlId = id;
    card.classList.add("hl");
    if (card.scrollIntoView) card.scrollIntoView({ block: "center" });
    clearTimeout(hlTimer);
    hlTimer = setTimeout(function () {
      hlId = null;
      var c = v.list.querySelector(".note.hl");
      if (c) c.classList.remove("hl");
    }, 1600);
  }

  function btn(label, cls, handler, disabled) {
    var b = el("button", cls, label);
    b.type = "button"; b.disabled = !!disabled;
    b.addEventListener("click", handler);
    return b;
  }

  function buildCard(n, idx) {
    var pending = n.id < 0;
    var card = el("div", "note" + (pending ? " pending" : "") + (n.id === hlId ? " hl" : ""));
    card.setAttribute("data-note-id", String(n.id));
    var body = el("div", "note-body");
    renderNoteBody(body, n.body, onLink, idx);
    card.appendChild(body);
    var foot = el("div", "note-foot");
    foot.appendChild(el("span", "note-time", fmtTime(n.created_at)));
    var acts = el("div", "row-acts");
    acts.appendChild(btn("Edit", "act", function () { startEdit(n.id); }, pending));
    acts.appendChild(btn("To task", "act", function () { toTask(n.id); }, pending));
    acts.appendChild(btn("Delete", "act act-del", function () { deleteNote(n.id); }, pending));
    foot.appendChild(acts);
    card.appendChild(foot);
    return card;
  }

  function buildEditCard(n) {
    var card = el("form", "note editing");
    card.noValidate = true;
    card.setAttribute("data-note-id", String(n.id));
    var ta = el("textarea", "inp note-ta");
    ta.value = n.body;
    ta.setAttribute("aria-label", "Note");
    ta.rows = 5;
    var err = el("div", "form-err"); err.setAttribute("role", "alert");
    var save = el("button", "btn-primary btn-sm", "Save"); save.type = "submit";
    var cancel = el("button", "act", "Cancel"); cancel.type = "button";
    var hint = el("span", "note-hint", "Ctrl+Enter saves, Esc cancels");
    var btns = el("div", "edit-btns");
    btns.appendChild(save); btns.appendChild(cancel); btns.appendChild(hint);
    card.appendChild(ta); card.appendChild(err); card.appendChild(btns);
    ta.addEventListener("input", function () { err.textContent = ""; });
    cancel.addEventListener("click", cancelEdit);
    card.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { e.preventDefault(); cancelEdit(); }
      else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); card.requestSubmit ? card.requestSubmit() : submit(); }
    });
    function submit() {
      var text = ta.value.trim();
      if (!text) { err.textContent = "Note must not be empty"; ta.focus(); return; }
      if (noteLen(text) > NOTE_MAX_CHARS) { err.textContent = "Note is too long"; ta.focus(); return; }
      saveNote(n.id, text);
    }
    card.addEventListener("submit", function (e) { e.preventDefault(); submit(); });
    card._ta = ta;
    return card;
  }

  function startEdit(id) {
    var n = findNote(id);
    if (!n || n.id < 0) return;
    editId = id;
    editCard = buildEditCard(n);
    render();
    var ta = editCard._ta;
    ta.focus();
    try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (x) {}
  }

  function cancelEdit() {
    editId = null; editCard = null;
    render();
  }

  function saveNote(id, text) {
    var n = findNote(id);
    editId = null; editCard = null;
    if (!n) { render(); return; }
    if (n.body === text) { render(); return; }
    var prev = { body: n.body, updated_at: n.updated_at };
    n.body = text; n.updated_at = Math.floor(Date.now() / 1000);
    render();
    api("update_note", { id: id, body: text }).then(function (real) {
      var cur = findNote(id);
      if (cur && real) { cur.updated_at = real.updated_at; }
      render();
    }, function (err) {
      var cur = findNote(id);
      if (cur) { cur.body = prev.body; cur.updated_at = prev.updated_at; }
      render();
      toast("Save failed: " + errText(err));
    });
  }

  // Resolves true when the note is gone for good.
  function deleteNote(id) {
    var i = -1;
    for (var k = 0; k < state.notes.length; k++) if (state.notes[k].id === id) { i = k; break; }
    if (i < 0 || id < 0) return Promise.resolve(false);
    var removed = state.notes.splice(i, 1)[0];
    if (!notesReady) notesGone[id] = 1;
    if (editId === id) { editId = null; editCard = null; }
    render();
    return api("delete_note", { id: id }).then(function () { return true; }, function (err) {
      delete notesGone[id];
      if (!findNote(id)) state.notes.splice(Math.min(i, state.notes.length), 0, removed);
      render();
      toast("Delete failed: " + errText(err));
      return false;
    });
  }

  // First non-empty line becomes the task title (max 200 chars); the note is deleted only after the add worked.
  function toTask(id) {
    var n = findNote(id);
    if (!n || n.id < 0 || converting[id]) return;
    var title = Array.from(noteFirstLine(n.body)).slice(0, 200).join("").trim();
    if (!title) return;
    converting[id] = 1;
    addTask(title, DEFAULT_LIST, 0, null).then(function (task) {
      if (!task) { delete converting[id]; return; }
      toast("Task created");
      return deleteNote(id).then(function () { delete converting[id]; });
    });
  }

  // Composer: built once in mount() and never rebuilt, so text and caret survive list re-renders.
  function buildComposer() {
    var form = el("form", "composer");
    form.noValidate = true;
    var ta = el("textarea", "inp note-ta composer-ta");
    ta.placeholder = "Write a note\u2026 Markdown tables and [[Links]] work";
    ta.setAttribute("aria-label", "New note");
    ta.rows = 4;
    var err = el("div", "form-err"); err.setAttribute("role", "alert");
    var save = el("button", "btn-primary btn-sm", "Save note"); save.type = "submit";
    var hint = el("span", "note-hint", "Ctrl+Enter saves");
    var btns = el("div", "edit-btns");
    btns.appendChild(save); btns.appendChild(hint);
    form.appendChild(ta); form.appendChild(err); form.appendChild(btns);
    ta.addEventListener("input", function () { err.textContent = ""; });
    ta.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); }
    });
    form.addEventListener("submit", function (e) { e.preventDefault(); submit(); });
    function submit() {
      var text = ta.value.trim();
      if (!text) { err.textContent = "Note must not be empty"; ta.focus(); return; }
      if (noteLen(text) > NOTE_MAX_CHARS) { err.textContent = "Note is too long"; ta.focus(); return; }
      err.textContent = "";
      ta.value = "";
      ta.focus();
      addNote(text).then(function (note) {
        if (!note && !ta.value) ta.value = text; // failed: give the text back
      });
    }
    v.composerTa = ta;
    return form;
  }

  function mount(root) {
    root.appendChild(el("div", "head"));
    v.title = el("h1", "title", "Notes");
    v.sub = el("p", "sub");
    root.appendChild(v.title);
    root.appendChild(v.sub);
    root.appendChild(buildComposer());
    var body = el("div", "body");
    v.error = el("div", "error");
    v.error.hidden = true;
    v.error.appendChild(el("div", "error-t", "Error loading notes"));
    v.errorMsg = el("p", "error-m");
    v.error.appendChild(v.errorMsg);
    body.appendChild(v.error);
    v.list = el("div", "notes");
    body.appendChild(v.list);
    v.empty = el("div", "empty");
    v.empty.appendChild(el("div", "empty-t", "No notes"));
    body.appendChild(v.empty);
    root.appendChild(body);
    return { update: update };
  }

  function update() {
    v.error.hidden = !notesError;
    if (notesError) v.errorMsg.textContent = notesError;
    if (editId !== null && !findNote(editId)) { editId = null; editCard = null; }
    var list = sortedNotes();
    v.sub.textContent = notesReady ? list.length + (list.length === 1 ? " note" : " notes") : "";

    var ae = document.activeElement, keep = null;
    if (editCard && ae && editCard.contains(ae)) {
      keep = { node: ae, s: null, e: null, d: null };
      try { keep.s = ae.selectionStart; keep.e = ae.selectionEnd; keep.d = ae.selectionDirection; } catch (x) {}
    }
    var frag = document.createDocumentFragment();
    var idx = buildLinkIndex(state.tasks, state.notes); // once per render, shared by all cards
    list.forEach(function (n) {
      frag.appendChild(n.id === editId && editCard ? editCard : buildCard(n, idx));
    });
    v.list.textContent = "";
    v.list.appendChild(frag);
    if (keep && document.activeElement !== keep.node) {
      keep.node.focus();
      if (keep.s !== null) { try { keep.node.setSelectionRange(keep.s, keep.e, keep.d || "none"); } catch (x) {} }
    }
    v.empty.hidden = !notesReady || list.length > 0 || !!notesError;
  }

  registerView("notes", "Notes", mount);
})();

if (typeof module !== "undefined") {
  module.exports = {
    parseInline: parseInline, parseNoteBlocks: parseNoteBlocks, extractLinks: extractLinks,
    resolveLinkIn: resolveLinkIn, buildLinkIndex: buildLinkIndex, lookupLink: lookupLink, splitCells: splitCells, noteFirstLine: noteFirstLine,
  };
}
