"use strict";

// Global state. Task 6 adds the list and forms on top of this shell.
var state = { tasks: [], list: null, filter: "open" };
var initError = null;

var FILTERS = [
  { id: "all", label: "Alle" },
  { id: "open", label: "Offen" },
  { id: "done", label: "Erledigt" },
];

function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

function countFor(id) {
  var n = 0;
  for (var i = 0; i < state.tasks.length; i++) {
    var done = !!state.tasks[i].done;
    if (id === "all" || (id === "open" && !done) || (id === "done" && done)) n++;
  }
  return n;
}

function filterLabel() {
  for (var i = 0; i < FILTERS.length; i++) if (FILTERS[i].id === state.filter) return FILTERS[i].label;
  return "";
}

// Synchronous, never calls invoke.
function render() {
  var app = document.getElementById("app");
  if (!app) return;

  var nav = FILTERS.map(function (f) {
    var active = f.id === state.filter && state.list === null;
    return '<button class="link' + (active ? " active" : "") + '" data-filter="' + f.id + '">' +
      '<span class="link-t">' + f.label + '</span><span class="count">' + countFor(f.id) + "</span></button>";
  }).join("");

  var body;
  if (initError) {
    body = '<div class="error"><div class="error-t">Fehler beim Start</div><p class="error-m">' + esc(initError) + "</p></div>";
  } else {
    body = '<div id="content"><div class="empty"><div class="empty-t">Keine Aufgaben</div></div></div>';
  }

  var title = state.list !== null ? esc(state.list) : filterLabel();

  app.innerHTML =
    '<aside class="rail"><div class="brand"><span class="wordmark">Raku</span></div>' +
    '<div class="rail-scroll">' +
    '<div class="group"><div class="group-head">Aufgaben</div><nav class="nav">' + nav + "</nav></div>" +
    '<div class="group"><div class="group-head">Listen</div><nav class="nav" id="lists"></nav></div>' +
    "</div></aside>" +
    '<main class="main"><div class="view"><div class="head"></div>' +
    '<h1 class="title">' + title + "</h1>" +
    '<p class="sub">' + state.tasks.length + " gesamt</p>" + body + "</div></main>";
}

function setFilter(f) {
  state.filter = f;
  state.list = null;
  render();
}

document.addEventListener("click", function (e) {
  var b = e.target.closest && e.target.closest("[data-filter]");
  if (b) setFilter(b.getAttribute("data-filter"));
});

function start() {
  render(); // empty shell right away, no flash
  var tauri = window.__TAURI__;
  if (!tauri || !tauri.core || !tauri.core.invoke) return; // opened without Tauri
  tauri.core.invoke("init").then(function (tasks) {
    state.tasks = Array.isArray(tasks) ? tasks : [];
    render();
  }, function (err) {
    initError = typeof err === "string" ? err : (err && err.message) || JSON.stringify(err);
    render();
  });
}

start();
