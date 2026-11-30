// The "Get kindahired" section: the early-access form, and a download button for this computer.
(() => {
  // Where the form goes. ?hub=http://localhost:8080 points a local preview at a local hub.
  const hub = new URLSearchParams(location.search).get("hub") || "https://app-kindahired.kindavishal.dev";
  const repo = "kindavishal/kindahired";

  // ---------- Download ----------
  const platform = navigator.userAgentData?.platform || navigator.platform || navigator.userAgent;
  const isWindows = /^win/i.test(platform) || /windows/i.test(navigator.userAgent);
  const isLinux = !isWindows && /linux/i.test(platform) && !/android/i.test(navigator.userAgent);
  const main = document.getElementById("dl-main");
  const other = document.getElementById("dl-other");
  const link = (href, text) => {
    const a = document.createElement("a");
    a.href = href;
    a.textContent = text;
    return a;
  };
  // The best download for this computer, for the "you're on the list" screen too.
  window.khDl = { href: `https://github.com/${repo}/releases/latest`, label: "Download the app" };
  const list = (links) => links.flatMap((a, i) => (i === 0 ? [a] : i === links.length - 1 ? [" or ", a] : [", ", a]));
  fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { accept: "application/vnd.github+json" } })
    .then((r) => (r.ok ? r.json() : null))
    .then((rel) => {
      const asset = (re) => rel?.assets?.find((a) => re.test(a.name))?.browser_download_url;
      const dmg = asset(/\.dmg$/), appImage = asset(/\.AppImage$/), deb = asset(/\.deb$/), exe = asset(/Setup.*\.exe$/);
      const mac = dmg && link(dmg, "Mac"), win = exe && link(exe, "Windows");
      const linux = [appImage && link(appImage, "Linux (.AppImage)"), deb && link(deb, "Linux (.deb)")].filter(Boolean);
      let rest;
      if (isWindows && exe) {
        main.href = exe;
        main.textContent = "Download for Windows";
        rest = [mac, ...linux];
      } else if (isLinux && appImage) {
        main.href = appImage;
        main.textContent = "Download for Linux";
        rest = [deb && link(deb, "the .deb"), mac, win];
      } else if (dmg) {
        main.href = dmg;
        main.textContent = "Download for Mac";
        rest = [win, ...linux];
      } else return;
      window.khDl = { href: main.href, label: main.textContent };
      document.querySelectorAll("[data-dl]").forEach((a) => { a.href = main.href; a.textContent = main.textContent; });
      rest = rest.filter(Boolean);
      const parts = rest.length ? ["Also for ", ...list(rest), "."] : [];
      if (main.href === exe) parts.push(...(parts.length ? [" "] : []), "Windows may warn the first time you open it: choose More info, then Run anyway.");
      other.replaceChildren(...parts);
    })
    .catch(() => { /* the button keeps pointing at the releases page */ });

  // ---------- Shared with the search (look.js) ----------
  // Ask for early access. Resolves when the hub has the request; throws with a sentence to show.
  window.khHub = hub;
  window.khAsk = async (data) => {
    let res;
    try {
      res = await fetch(`${hub}/early-access`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
    } catch {
      throw new Error("Couldn't reach kindahired. Check your connection and try again.");
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.ok) throw new Error(body.error || "Something went wrong. Try again in a minute.");
    setTimeout(refresh, 1500);
  };

  // ---------- After asking: what happens next, and what to do while you wait ----------
  // Shared with look.js. Replaces the form's contents. LinkedIn is asked for here, not up front.
  const phone = /android|iphone|ipad|ipod/i.test(navigator.userAgent);
  const make = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v === true ? "" : v);
    }
    n.append(...kids.flat().filter((k) => k != null && k !== false));
    return n;
  };
  const tick = () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "18"); svg.setAttribute("height", "18"); svg.setAttribute("aria-hidden", "true");
    const u = document.createElementNS("http://www.w3.org/2000/svg", "use");
    u.setAttribute("href", "#check");
    svg.append(u);
    return svg;
  };
  window.khDone = (node, { email, company }) => {
    email = email.trim();
    const liNote = make("p", { class: "form-note", role: "status", "aria-live": "polite" });
    const liForm = make("form", { class: "done-li", novalidate: true },
      make("label", { class: "done-k", for: `li-${node.id || "x"}`, text: "Add your LinkedIn profile. It helps us approve you." }),
      make("div", { class: "done-li-row" },
        make("input", { id: `li-${node.id || "x"}`, type: "text", name: "linkedin", inputmode: "url", autocomplete: "url", spellcheck: "false", autocapitalize: "off", placeholder: "linkedin.com/in/your-name" }),
        make("button", { class: "btn btn-outline", type: "submit", text: "Add" }),
      ),
      liNote,
    );
    liForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = liForm.elements.linkedin, button = liForm.querySelector("button");
      if (!input.value.trim()) { input.focus(); liNote.className = "form-note bad"; liNote.textContent = "Paste your profile link, like linkedin.com/in/your-name."; return; }
      button.disabled = true;
      liNote.className = "form-note";
      liNote.textContent = "Adding…";
      try {
        await window.khAsk({ email, linkedin: input.value });
        liForm.replaceChildren(make("p", { class: "done-ok" }, tick(), "LinkedIn added. Thanks."));
      } catch (err) {
        button.disabled = false;
        liNote.className = "form-note bad";
        liNote.textContent = err.message;
      }
    });
    const install = phone
      ? make("li", {}, make("b", { text: "Install the app on your computer" }), make("span", { text: "It runs on a Mac, Windows or Linux computer. Your invite email has the download link, so open it there. Early access also gets you the Android app." }))
      : make("li", {}, make("b", { text: "Install the app now" }), make("span", { text: "It opens to sign-in and is ready the moment you're approved." }),
        make("a", { class: "btn btn-primary", href: window.khDl.href, "data-dl": true, text: window.khDl.label }));
    node.replaceChildren(make("div", { class: "get-done" },
      make("p", { class: "done-h" }, tick(), "You're on the list."),
      make("p", { class: "done-sub", text: `We'll email ${email} when you're in. Requests are approved by hand, quickly while seats are open.${company ? ` ${company} will be waiting.` : ""}` }),
      liForm,
      make("p", { class: "done-k", text: "While you wait" }),
      make("ol", { class: "done-steps" },
        install,
        make("li", {}, make("b", { text: "Have these ready" }), make("span", {}, "An AI plan (Claude or ChatGPT), your Gmail, and Telegram or the Android app. ", make("a", { href: "#need", text: "See the full list" }), ".")),
      ),
    ));
  };

  // ---------- Early access ----------
  const form = document.getElementById("ask");
  const note = form.querySelector(".form-note");
  const button = form.querySelector("button");
  const say = (text, bad = false) => {
    note.textContent = text;
    note.className = `form-note${bad ? " bad" : ""}`;
  };
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    for (const input of form.querySelectorAll("input[required]")) input.removeAttribute("aria-invalid");
    const missing = [...form.querySelectorAll("input[required]")].find((i) => !i.value.trim());
    if (missing) {
      missing.setAttribute("aria-invalid", "true");
      missing.focus();
      return say("Enter your email address.", true);
    }
    button.disabled = true;
    say("Sending…");
    try {
      await window.khAsk(data);
      window.khDone(form, { email: data.email });
    } catch (err) {
      button.disabled = false;
      say(err.message, true);
    }
  });

  // ---------- Live counts: seats left and the waitlist ----------
  // Only real numbers from the hub. If it can't be reached, the page keeps its plain wording.
  const slots = { announce: document.querySelector('[data-live="announce"]'), get: document.querySelector('[data-live="get"]') };
  const shown = {};
  const num = (key, n) => {
    const s = document.createElement("span");
    s.className = "live-n";
    s.textContent = n.toLocaleString("en-IN");
    if (shown[key] !== undefined && shown[key] !== n) s.classList.add("bump");
    shown[key] = n;
    const b = document.createElement("b");
    b.append(s);
    return b;
  };
  const dot = () => Object.assign(document.createElement("span"), { className: "live-dot", ariaHidden: "true" });
  const line = (...parts) => { const s = document.createElement("span"); s.append(...parts); return s; };
  // A short waitlist reads as "nobody's here", so it's only shown once it's this long.
  const WAITLIST_FROM = 25;
  const render = ({ waitlist, seatsLeft }) => {
    if (!Number.isFinite(waitlist)) return;
    window.khStats = { waitlist, seatsLeft };
    document.dispatchEvent(new CustomEvent("kh:stats", { detail: window.khStats }));
    const seats = Number.isFinite(seatsLeft) ? seatsLeft : null;
    const people = waitlist === 1 ? " person" : " people";
    const long = waitlist >= WAITLIST_FROM;
    if (slots.announce) {
      const parts = [dot()];
      if (seats === null) { if (long) parts.push(num("a-wait", waitlist), `${people} on the waitlist`); else parts.push("Early access is open"); }
      else if (seats === 0) parts.push("Seats are full", ...(long ? [" · ", num("a-wait", waitlist), " on the waitlist"] : [" · ask for the next round"]));
      else parts.push(num("a-seats", seats), seats === 1 ? " seat left" : " seats left", ...(long ? [" · ", num("a-wait", waitlist), " on the waitlist"] : [" · early access is open"]));
      slots.announce.replaceChildren(...parts);
    }
    if (slots.get) {
      const rows = [];
      if (seats !== null) {
        rows.push(seats === 0
          ? line(dot(), "Every seat in this round is taken. Ask now and you're first in line for the next one.")
          : line(dot(), num("g-seats", seats), seats === 1 ? " free seat right now." : " free seats right now."));
        if (seats === 0) rows[0].classList.add("seats-out");
      }
      if (long) rows.push(line(...(seats === null ? [dot()] : []), num("g-wait", waitlist), `${people} ${waitlist === 1 ? "is" : "are"} on the waitlist. Add yourself below.`));
      if (!rows.length) return;
      slots.get.replaceChildren(...rows);
      slots.get.hidden = false;
    }
  };
  function refresh() { return fetch(`${hub}/early-access/stats`, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((c) => c && render(c))
    .catch(() => { /* keep the plain wording */ }); }
  refresh();
  setInterval(() => { if (document.visibilityState === "visible") refresh(); }, 30_000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refresh(); });

  // The live pill takes you to the form, ready to type.
  document.querySelector("[data-join]")?.addEventListener("click", () => {
    setTimeout(() => form.querySelector('input[name="email"]')?.focus({ preventScroll: true }), 600);
  });
})();
