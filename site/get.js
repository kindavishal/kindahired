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
      return say(missing.name === "email" ? "Enter your email address." : "Add your LinkedIn profile link.", true);
    }
    button.disabled = true;
    say("Sending…");
    try {
      await window.khAsk(data);
      const done = document.createElement("div");
      done.className = "get-done";
      const h = document.createElement("h3");
      h.textContent = "Thanks, you're on the list.";
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = `You'll get an email at ${data.email.trim()} when you're in.`;
      done.append(h, p);
      form.replaceChildren(done);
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
  const render = ({ waitlist, seatsLeft }) => {
    if (!Number.isFinite(waitlist)) return;
    window.khStats = { waitlist, seatsLeft };
    document.dispatchEvent(new CustomEvent("kh:stats", { detail: window.khStats }));
    const seats = Number.isFinite(seatsLeft) ? seatsLeft : null;
    const people = waitlist === 1 ? " person" : " people";
    if (slots.announce) {
      const parts = [dot()];
      if (seats === null) parts.push(num("a-wait", waitlist), `${people} on the waitlist`);
      else if (seats === 0) parts.push("Seats are full · ", num("a-wait", waitlist), " on the waitlist");
      else parts.push(num("a-seats", seats), seats === 1 ? " seat left · " : " seats left · ", num("a-wait", waitlist), " on the waitlist");
      slots.announce.replaceChildren(...parts);
    }
    if (slots.get) {
      const rows = [];
      if (seats !== null) {
        rows.push(seats === 0
          ? line(dot(), "Every seat in this round is taken. Join the waitlist for the next one.")
          : line(dot(), num("g-seats", seats), seats === 1 ? " free seat right now." : " free seats right now."));
        if (seats === 0) rows[0].classList.add("seats-out");
      }
      rows.push(line(...(seats === null ? [dot()] : []), num("g-wait", waitlist), `${people} ${waitlist === 1 ? "is" : "are"} on the waitlist. Add yourself below.`));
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
