// Shared prototype logic: filtering, disjunctive counts, formatting, routing, prototype toolbar.
// Each direction supplies its own render functions and token values.
(function () {
  const D = window.SAMPLE;
  const companyById = Object.fromEntries(D.companies.map(c => [c.id, c]));
  const COUNTRY_REGION = Object.fromEntries(D.postings.flatMap(p => p.locations).map(l => [l.country, l.region]));
  const REGIONS = ["Europe", "North America", "Latin America", "Asia-Pacific", "Middle East & Africa"];
  const MODE_LABEL = { onsite: "On-site", hybrid: "Hybrid", remote: "Remote" };
  const POSTED = [["1", "24 h"], ["3", "3 d"], ["7", "7 d"], ["30", "30 d"], ["", "Any"]];
  const CUR = { EUR: "€", GBP: "£", USD: "$", CHF: "CHF ", NOK: "NOK ", NZD: "NZ$" };

  const state = {
    roles: new Set(), levels: new Set(), modes: new Set(),
    remoteFrom: new Set(), countries: new Set(), cities: new Set(), industries: new Set(), types: new Set(), sources: new Set(),
    region: "Europe", regionFromLocation: true, posted: "", salaryOnly: false, q: "",
    view: "normal" // normal | empty | loading | error | delayed
  };

  const norm = s => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

  function inRegion(p, region) {
    if (!region || region === "all") return true;
    const located = p.locations.some(l => l.region === region);
    if (p.mode !== "remote") return located;
    if (!p.remoteFrom) return located; // eligibility not stated: match by listed location only (AC-R10)
    if (p.remoteFrom === "Anywhere") return true;
    if (p.remoteFrom === region) return true;
    // country-level eligibility: the named country's region must be this region (R13)
    const reg = COUNTRY_REGION[Object.keys(D.countryNames).find(k => D.countryNames[k] === p.remoteFrom)];
    return reg ? reg === region : located;
  }

  const industry = p => companyById[p.companyId].industry || "Not stated";
  function matches(p, skip) {
    if (state.fams && state.fams.size) { if (!state.fams.has(p.family || "design")) return false; }
    else if (state.family && state.family !== "all" && (p.family || "design") !== state.family) return false;
    if (skip !== "roles" && state.roles.size && !state.roles.has(p.role)) return false;
    if (skip !== "levels" && state.levels.size && !state.levels.has(p.level)) return false;
    if (skip !== "modes" && state.modes.size && !state.modes.has(p.mode || "none")) return false;
    if (skip !== "region" && !inRegion(p, state.region)) return false;
    if (skip !== "posted" && state.posted && p.postedDaysAgo > +state.posted) return false;
    if (skip !== "salary" && state.salaryOnly && !p.salary) return false;
    if (skip !== "remoteFrom" && state.remoteFrom.size && !(p.mode === "remote" && state.remoteFrom.has(p.remoteFrom || "Not stated"))) return false;
    if (skip !== "countries" && state.countries.size && !p.locations.some(l => state.countries.has(l.country))) return false;
    if (skip !== "cities" && state.cities.size && !p.locations.some(l => state.cities.has(l.city))) return false;
    if (skip !== "industries" && state.industries.size && !state.industries.has(industry(p))) return false;
    if (skip !== "types" && state.types.size && !state.types.has(p.employment)) return false;
    if (skip !== "sources" && state.sources.size && !state.sources.has(p.ats)) return false;
    if (state.q) {
      const c = companyById[p.companyId].name;
      if (!norm(p.title + " " + c).includes(norm(state.q))) return false;
    }
    return true;
  }

  // "Data delayed" simulates a snapshot 7 h old: every check is 7 h older, past-cutoff roles drop (AC-F7)
  const offset = () => state.view === "delayed" ? 7 : 0;
  const checked = p => p.checkedHoursAgo + offset();
  const snapshotAge = () => D.snapshotHoursAgo + offset();
  const live = () => state.view === "empty" ? [] : D.postings.filter(p => checked(p) <= 8);

  function results() {
    if (state.view === "empty" || state.view === "loading" || state.view === "error") return [];
    return live().filter(p => matches(p)).sort((a, b) => a.postedDaysAgo - b.postedDaysAgo || a.id.localeCompare(b.id));
  }

  // Disjunctive facet counts (AC-R3)
  function counts(dim, values, key) {
    const base = live().filter(p => matches(p, dim));
    return values.map(v => ({ value: v, n: base.filter(p => key(p) === v).length }));
  }
  // Multi-valued keys (a posting can have several cities)
  function countsMulti(dim, values, keys) {
    const base = live().filter(p => matches(p, dim));
    return values.map(v => ({ value: v, label: v, n: base.filter(p => keys(p).includes(v)).length }));
  }
  const uniq = a => [...new Set(a)];
  const facets = () => ({
    remoteFrom: countsMulti("remoteFrom", uniq(["Anywhere", "Europe", "North America", ...D.postings.filter(p => p.mode === "remote" && p.remoteFrom && !["Anywhere", "Europe", "North America"].includes(p.remoteFrom)).map(p => p.remoteFrom).sort(), "Not stated"]), p => p.mode === "remote" ? [p.remoteFrom || "Not stated"] : []),
    countries: countsMulti("countries", uniq(D.postings.flatMap(p => p.locations.map(l => l.country))), p => p.locations.map(l => l.country)).map(o => ({ ...o, label: D.countryNames[o.value] || o.value, region: D.postings.flatMap(p => p.locations).find(l => l.country === o.value).region })),
    cities: countsMulti("cities", uniq(D.postings.flatMap(p => p.locations.filter(l => !state.countries.size || state.countries.has(l.country)).map(l => l.city))).sort(), p => p.locations.map(l => l.city)),
    industries: countsMulti("industries", uniq([...D.companies.map(c => c.industry).filter(Boolean).sort(), "Not stated"]), p => [industry(p)]),
    types: countsMulti("types", D.employmentTypes, p => [p.employment]),
    sources: countsMulti("sources", uniq(D.companies.map(c => c.ats)).sort(), p => [p.ats]),
    roles: counts("roles", Object.keys(D.roles), p => p.role).map(o => ({ ...o, label: D.roles[o.value] })),
    levels: counts("levels", D.levels, p => p.level).map(o => ({ ...o, label: o.value })),
    modes: counts("modes", ["onsite", "hybrid", "remote", "none"], p => p.mode || "none").map(o => ({ ...o, label: MODE_LABEL[o.value] || "Not stated" })),
    regions: [...REGIONS, "all"].map(r => ({ value: r, label: r === "all" ? "Worldwide" : r, n: live().filter(p => matches(p, "region") && inRegion(p, r)).length }))
  });

  function toggle(setName, v) { const s = state[setName]; s.has(v) ? s.delete(v) : s.add(v); }

  // Formatting
  function age(h) {
    if (h == null) return "never";
    if (h < 1) return Math.max(1, Math.round(h * 60)) + " min";
    if (h < 48) return Math.ceil(h) + " h";
    return Math.round(h / 24) + " d";
  }
  const days = d => d < 1 ? "today" : Math.round(d) + " d ago";
  function salary(s) {
    if (!s) return null;
    const c = CUR[s.cur] || s.cur + " ";
    const k = n => s.per === "year" && n >= 10000 ? Math.round(n / 1000) + "k" : n.toLocaleString("en-GB");
    const range = s.min === s.max ? c + k(s.min) : c + k(s.min) + "–" + k(s.max);
    return range + " / " + s.per;
  }
  function remote(p) {
    if (p.mode !== "remote") return null;
    if (!p.remoteFrom) return { text: "Remote · eligibility not stated", known: false };
    if (p.remoteFrom === "Anywhere") return { text: "Remote · anywhere", known: true };
    return { text: "Remote · from " + p.remoteFrom, known: true };
  }
  function places(p, max = 2) {
    const ls = p.locations.map(l => l.city);
    return ls.length > max ? ls.slice(0, max).join(", ") + " +" + (ls.length - max) : ls.join(", ");
  }
  const mode = p => MODE_LABEL[p.mode] || "Work mode not stated";
  const posted = p => (p.postedSource === "posted" ? "Posted " : "First seen ") + days(p.postedDaysAgo);
  const maxAge = list => list.length ? Math.max(...list.map(checked)) : 0;
  // Empty state: the active filter whose removal gives the most roles (spec §4.1)
  function widestDrop() {
    const opts = [];
    const dims = [
      ["roles", "Role"], ["levels", "Level"], ["modes", "Work mode"], ["region", "Region"], ["posted", "Posted"], ["salary", "Salary published"],
      ["remoteFrom", "Remote from"], ["countries", "Country"], ["cities", "City"], ["industries", "Industry"], ["types", "Type"], ["sources", "Source"]
    ];
    const src = state.view === "empty" ? D.postings.filter(p => checked(p) <= 8) : live();
    for (const [dim, label] of dims) {
      const active = dim === "region" ? state.region && state.region !== "all" : dim === "posted" ? !!state.posted : dim === "salary" ? state.salaryOnly : state[dim].size;
      if (!active) continue;
      opts.push({ dim, label, n: src.filter(p => matches(p, dim)).length });
    }
    if (state.q) opts.push({ dim: "q", label: "Search", n: (() => { const q = state.q; state.q = ""; const n = src.filter(p => matches(p)).length; state.q = q; return n; })() });
    return opts.sort((a, b) => b.n - a.n)[0] || null;
  }
  function drop(dim) {
    if (dim === "region") { state.region = "all"; state.regionFromLocation = false; }
    else if (dim === "posted") state.posted = "";
    else if (dim === "salary") state.salaryOnly = false;
    else if (dim === "q") state.q = "";
    else state[dim].clear();
  }
  const newIn7 = list => list.filter(p => p.postedDaysAgo <= 7).length;
  const company = p => companyById[p.companyId];
  // Similar roles (spec §4.2): same role, level and region first, then same role and region; visible roles only (R12)
  const similar = p => { const pool = live().filter(x => x.id !== p.id && x.role === p.role && x.locations.some(l => l.region === p.locations[0].region)); return [...pool.filter(x => x.level === p.level), ...pool.filter(x => x.level !== p.level)].slice(0, 4); };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  // Routing on plain hashes: #results, #job-p1, #companies
  function route() {
    const h = location.hash.replace(/^#/, "");
    const m = h.match(/^job-(\w+)$/);
    if (m) return { page: "job", id: m[1] };
    if (h === "companies") return { page: "companies" };
    if (h === "start") return { page: "start" };
    return { page: "results" };
  }
  const findJob = id => id === D.closed.id ? D.closed : D.postings.find(p => p.id === id);

  // Prototype toolbar: page, state, frame width. Not part of the product.
  function toolbar(rerender) {
    const bar = document.createElement("div");
    bar.className = "proto-bar";
    bar.setAttribute("aria-label", "Prototype controls");
    bar.innerHTML = `
      <strong>Prototype</strong>
      <label>Page <select data-k="page">
        <option value="#results">Results</option><option value="#job-p1">Facts · open</option>
        <option value="#job-p17">Facts · sparse</option><option value="#job-p99">Facts · closed</option>
        <option value="#companies">Coverage</option></select></label>
      <label>State <select data-k="view">
        <option value="normal">Normal</option><option value="loading">Loading</option>
        <option value="empty">Empty</option><option value="delayed">Data delayed</option>
        <option value="error">Error</option></select></label>
      <label>Width <select data-k="width">
        <option value="">Full</option><option value="320px">320</option>
        <option value="390px">390</option><option value="768px">768</option></select></label>
      <a href="index.html">All directions</a><span style="opacity:.7">Fictional sample data</span>`;
    const css = document.createElement("style");
    css.textContent = `.proto-bar{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;background:#e9ebee;color:#3a3f46;border-bottom:1px solid #dcdfe3;padding:6px 16px;font:12px/1.3 -apple-system,system-ui,sans-serif}
      .proto-bar select{font:12px system-ui;background:#fff;color:#23262b;border:1px solid #c9cdd2;border-radius:6px;padding:2px 4px}
      .proto-bar a{color:#3a3f46}.proto-bar label{display:inline-flex;gap:6px;align-items:center}`;
    document.head.appendChild(css);
    document.body.prepend(bar);
    const sync = () => { const sel = bar.querySelector('[data-k="page"]'); const h = location.hash || "#results"; if ([...sel.options].some(o => o.value === h)) sel.value = h; };
    window.addEventListener("hashchange", sync); sync();
    const app = document.getElementById("app");
    bar.querySelector('[data-k="page"]').onchange = e => { location.hash = e.target.value; };
    bar.querySelector('[data-k="view"]').onchange = e => {
      const v = e.target.value;
      // "Empty" is reached honestly: a filter combination with no roles
      if (v === "empty") { state.roles = new Set(["ops"]); state.levels = new Set(["Junior"]); state.view = "normal"; }
      else state.view = v;
      if (location.hash && location.hash !== "#results" && v !== "normal") location.hash = "results";
      rerender();
    };
    bar.querySelector('[data-k="width"]').onchange = e => {
      app.style.maxWidth = e.target.value || ""; app.classList.toggle("framed", !!e.target.value);
    };
    window.addEventListener("hashchange", () => { window.scrollTo(0, 0); rerender(); });
  }

  window.P = { D, state, industry, checked, snapshotAge, widestDrop, drop, live, results, facets, toggle, age, days, salary, remote, places, mode, posted, maxAge, newIn7, company, similar, esc, route, findJob, toolbar, POSTED, REGIONS, MODE_LABEL };
})();
