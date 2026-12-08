// The commands page. Everything anyone typed goes on the page as text (textContent or a value), never as markup.
"use strict";

const TESTS = [["starts", "starts with"], ["contains", "contains"], ["ends", "ends with"], ["is", "is exactly"]];
const LATE = "This page is no longer connected. Close it, then run the settings command on this computer again.";
const FRESH = { id: "", name: "", on: true, match: "any", rules: [{ test: "starts", words: "" }], action: "", fields: {}, confirm: true, who: "owner" };
const app = document.getElementById("app");
const notice = document.getElementById("notice");
let state = null;
const forms = new Map(); // the open forms, by their command's id or "new": kept, so that drawing the rest again loses nothing typed

// The token comes after the # of the address `settings` opened. It is kept for this tab, and taken out of the address.
function takeToken() {
  if (location.hash.length > 1) {
    sessionStorage.setItem("token", location.hash.slice(1));
    history.replaceState(null, "", "/");
  }
}

// An element: el("p", {class: "x", onclick: f}, "words", another, ...)
function el(tag, props, ...inside) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "class" || k === "role" || k.startsWith("aria-")) e.setAttribute(k, v);
    else e[k] = v;
  }
  for (const x of inside) {
    if (x === null || x === undefined || x === "") continue;
    e.append(x instanceof Node ? x : text(x));
  }
  return e;
}

function text(words) {
  const t = document.createTextNode("");
  t.textContent = words;
  return t;
}

function button(words, onclick, more) {
  return el("button", Object.assign({ type: "button", onclick }, more), words);
}

function select(options, value, more) {
  return el("select", more || {}, ...options.map(([v, words]) => el("option", { value: v, selected: v === value }, words)));
}

async function ask(path, body) {
  const how = { headers: { "X-Page-Token": sessionStorage.getItem("token") || "" }, cache: "no-store" };
  if (body !== undefined) {
    how.method = "POST";
    how.headers["Content-Type"] = "application/json";
    how.body = JSON.stringify(body);
  }
  let reply;
  try {
    reply = await fetch(path, how);
  } catch (e) {
    throw new Error("The gateway is not answering. Is it still running?");
  }
  if (reply.status === 401) throw new Error(LATE);
  const got = await reply.json();
  if (!reply.ok) throw new Error(got.error);
  return got;
}

function say(...sentences) {
  notice.replaceChildren(...sentences.filter(Boolean).map((s) => el("p", { class: "bad" }, s)));
}

async function refresh() {
  try {
    state = await ask("/api/state");
  } catch (e) {
    say(e.message);
    return;
  }
  say(state.problem, ...state.broken.map((b) => "The action file " + b.file + " could not be used, so it was skipped (" + b.why + ")."));
  draw();
}

async function change(path, body) {
  try {
    await ask(path, body);
  } catch (e) {
    say(e.message);
    return;
  }
  await refresh();
}

function draw() {
  const list = state.commands.map((c, i) => forms.get(c.id) || card(c, i));
  const here = new Set(state.commands.map((c) => c.id));
  const gone = [...forms].filter(([id]) => id !== "new" && !here.has(id)).map(([, f]) => f); // what was typed there can still be read
  const add = forms.get("new") || (state.problem ? null : button("Add a command", () => edit(FRESH), { class: "main" }));
  const none = state.commands.length || forms.size || state.problem ? null : el("p", { class: "soft" }, "You have no commands yet.");
  const kids = [none, ...list, ...gone, add, state.commands.length ? tryAll() : null, state.problem ? null : experiments()].filter(Boolean);
  app.replaceChildren(...kids);
}

function edit(c) {
  const id = c.id || "new";
  if (!forms.has(id)) forms.set(id, form(c));
  draw();
  forms.get(id).querySelector("input").focus(); // its name
}

// ---- one command, to read ----
function card(c, i) {
  const how = (r) => TESTS.find((t) => t[0] === r.test)[1] + " \u201c" + r.words + "\u201d";
  const when = "When a message " + c.rules.map(how).join(c.match === "all" ? ", and " : ", or ");
  const action = state.actions.find((a) => a.name === c.action);
  const doing = action
    ? [action.title, action.fields.map((f) => c.fields[f.key]).filter(Boolean).join(", ")].filter(Boolean).join(": ")
    : "What this one did is no longer on this computer, so it can't run.";
  const named = (words) => ({ "aria-label": words + " " + c.name });
  let sure = false;
  const del = button("Delete", () => {
    if (sure) return change("/api/delete", { id: c.id });
    sure = true;
    del.removeAttribute("aria-label");
    del.replaceChildren(text("Really delete it?"));
  }, Object.assign({ class: "danger" }, named("Delete")));
  const on = el("input", Object.assign({ type: "checkbox", checked: c.on, onchange: () => change("/api/on", { id: c.id, on: on.checked }) }, named("On:")));
  return el("section", { class: c.on ? "card" : "card off" },
    el("div", { class: "row top" }, el("h2", {}, c.name), el("label", { class: "tick" }, on, "On")),
    el("p", {}, when),
    el("p", {}, doing),
    el("p", { class: "soft" }, (c.confirm ? "Asks first" : "Does not ask first") + " \u00b7 " + (c.who === "owner" ? "Owner phones only" : "Every paired phone") + (action && action.experimental ? " \u00b7 Experiment" : "")),
    el("div", { class: "row buttons" },
      button("Change", () => edit(c), named("Change")),
      button("Move up", () => change("/api/move", { id: c.id, by: -1 }), Object.assign({ disabled: i === 0 }, named("Move up"))),
      button("Move down", () => change("/api/move", { id: c.id, by: 1 }), Object.assign({ disabled: i === state.commands.length - 1 }, named("Move down"))),
      del));
}

// ---- one command, to make or change ----
function form(c) {
  const d = JSON.parse(JSON.stringify(c)); // a draft: nothing is kept until Save
  const wrong = el("p", { class: "bad", role: "alert" });
  const lines = el("div", {});
  const boxes = el("div", {});
  const tried = tryBox(() => ({ match: d.match, rules: d.rules }));

  function drawLines() {
    lines.replaceChildren(...d.rules.map((r, i) => el("div", { class: "row rule" },
      select(TESTS, r.test, { "aria-label": "The message", onchange: (e) => { r.test = e.target.value; tried.again(); } }),
      el("input", { type: "text", value: r.words, maxLength: 200, "aria-label": "These words", placeholder: "these words", oninput: (e) => { r.words = e.target.value; tried.again(); } }),
      button("Remove", () => { d.rules.splice(i, 1); drawLines(); tried.again(); }, { disabled: d.rules.length === 1, "aria-label": "Remove this line" }))));
  }

  function drawBoxes() {
    const action = state.actions.find((a) => a.name === d.action);
    boxes.replaceChildren(...(action ? action.fields : []).map((f) => {
      const now = d.fields[f.key] || "";
      const keep = (e) => { d.fields[f.key] = e.target.value; };
      const box = f.kind === "text"
        ? el("input", { type: "text", value: now, maxLength: 2000, oninput: keep })
        : select([["", f.choices.length ? "Choose one" : "There are none yet"], ...f.choices.map((x) => [x, x])], now, { onchange: keep });
      return el("label", { class: "box" }, el("span", {}, f.label), box, f.help ? el("span", { class: "soft" }, f.help) : null);
    }), ...(action && action.experimental ? [el("p", { class: "soft" }, "An experiment. A phone can use it only with Experiments turned on, in the app\u2019s Settings.")] : []));
  }

  async function save() {
    wrong.textContent = "";
    try {
      await ask("/api/save", d);
    } catch (e) {
      wrong.textContent = e.message;
      return;
    }
    close();
    await refresh();
  }

  function close() {
    forms.delete(c.id || "new");
  }

  drawLines();
  drawBoxes();
  return el("section", { class: "card" },
    el("label", { class: "box" }, el("span", {}, "Name"), el("input", { type: "text", value: d.name, maxLength: 60, placeholder: "Movie night", oninput: (e) => { d.name = e.target.value; } })),
    el("div", { class: "part" },
      el("h3", {}, "When"),
      el("label", { class: "row" }, "A message fits",
        select([["any", "any"], ["all", "all"]], d.match, { onchange: (e) => { d.match = e.target.value; tried.again(); } }), "of these:"),
      lines,
      button("Add a line", () => { d.rules.push({ test: "contains", words: "" }); drawLines(); tried.again(); }),
      el("p", { class: "soft" }, "Whole words only. Capitals and punctuation don\u2019t matter.")),
    el("div", { class: "part" },
      el("h3", {}, "Do"),
      select([["", "Choose one"], ...state.actions.map((a) => [a.name, a.title])], d.action, { "aria-label": "Do", onchange: (e) => { d.action = e.target.value; d.fields = {}; drawBoxes(); } }),
      boxes),
    el("div", { class: "part" },
      el("p", {}, el("label", { class: "tick" }, el("input", { type: "checkbox", checked: d.confirm, onchange: (e) => { d.confirm = e.target.checked; } }), "The phone asks first")),
      el("label", { class: "row" }, "Who may use it",
        select([["owner", "Owner phones only"], ["everyone", "Every paired phone"]], d.who, { onchange: (e) => { d.who = e.target.value; } }))),
    el("div", { class: "part" }, el("h3", {}, "Try it"), tried.box),
    wrong,
    el("div", { class: "row buttons" }, button("Save", save, { class: "main" }), button("Cancel", () => { close(); draw(); })));
}

// ---- trying a message: it only says what would happen ----
function tryBox(draft) {
  const answer = el("p", { "aria-live": "polite" });
  const typed = el("input", { type: "text", maxLength: 4000, oninput: () => again() });
  let turn = 0;
  let timer = null;
  function again() {
    clearTimeout(timer);
    timer = setTimeout(go, 200);
  }
  async function go() {
    const mine = ++turn;
    if (!typed.value.trim()) return answer.replaceChildren();
    let got;
    try {
      got = await ask("/api/try", Object.assign({ text: typed.value }, draft ? draft() : {}));
    } catch (e) {
      got = { error: e.message };
    }
    if (mine !== turn) return;
    answer.className = got.fits ? "good" : got.error ? "bad" : "soft";
    answer.textContent = got.error ? got.error
      : !got.fits ? "Nothing would happen: it doesn\u2019t fit."
        : (draft ? "This would run." : "\u201c" + got.name + "\u201d would run.") + (got.rest ? " The rest of the message: \u201c" + got.rest + "\u201d" : "");
  }
  return { box: el("div", {}, el("label", { class: "box" }, el("span", {}, "Type a message, as you would on your phone. Nothing is run."), typed), answer), again };
}

function tryAll() {
  return el("section", { class: "card" }, el("h2", {}, "Try it"),
    el("p", { class: "soft" }, "The first command in the list that fits is the one that runs."), tryBox(null).box);
}

function experiments() {
  const on = el("input", { type: "checkbox", checked: state.experiments, onchange: () => change("/api/experiments", { on: on.checked }) });
  return el("section", { class: "card" }, el("h2", {}, "Experiments"),
    el("p", { class: "soft" }, "Running a skill, singing, and making videos are new, and may not always work. Each phone also has to turn them on for itself, in the app\u2019s Settings."),
    el("label", { class: "tick" }, on, "Let phones use experiments"));
}

window.addEventListener("hashchange", () => { takeToken(); refresh(); });
takeToken();
if (sessionStorage.getItem("token")) refresh();
else say("To open this page, run the settings command on this computer:  python3 -m tiinygate settings  (on Windows, py -m tiinygate settings)");
