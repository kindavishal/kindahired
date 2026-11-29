// "See what's waiting for you": look up a company, a job board or a job link on the hub
// (GET /early-access/peek), show what's public right now, then what early access adds, with a
// short form to ask for it. Without JavaScript the form takes you to the early-access card.
(() => {
  const { still, $, all } = window.kh;
  const root = $("[data-look]");
  if (!root) return;
  const form = $("[data-look-form]", root);
  const input = form.elements.q;
  const out = $("[data-look-out]", root);
  const hub = window.khHub || "https://app-kindahired.kindavishal.dev";

  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v === true ? "" : v);
    }
    n.append(...kids.flat().filter((k) => k != null && k !== false));
    return n;
  };
  const icon = (id, size = 14) => {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("width", size); s.setAttribute("height", size); s.setAttribute("aria-hidden", "true");
    const u = document.createElementNS("http://www.w3.org/2000/svg", "use");
    u.setAttribute("href", `#${id}`);
    s.append(u);
    return s;
  };
  const n = (x) => Number(x).toLocaleString("en-IN");
  const ago = (d) => d == null ? null : d === 0 ? "today" : d === 1 ? "yesterday" : d < 30 ? `${d} days ago` : d < 60 ? "a month ago" : `${Math.floor(d / 30)} months ago`;
  const plural = (x, one, many) => `${n(x)} ${x === 1 ? one : many}`;

  // ---------- What early access adds, and the ask ----------
  const locked = (company) => el("div", { class: "lk" },
    el("p", { class: "lk-h" }, icon("i-lock", 14), "With your LinkedIn and X connected"),
    el("ul", { class: "lk-list" },
      el("li", {}, el("span", { class: "lk-t", text: company ? `Who you already know at ${company}` : "Who you already know at the company" }), el("span", { class: "lk-blur", "aria-hidden": "true", text: "3 people · how you know them" })),
      el("li", {}, el("span", { class: "lk-t", text: "How well you fit each role" }), el("span", { class: "lk-blur", "aria-hidden": "true", text: "Strong fit for 4 roles" })),
      el("li", {}, el("span", { class: "lk-t", text: "A resume and cover note for the best match, from your own experience" })),
      el("li", {}, el("span", { class: "lk-t", text: "A note to the hiring manager, ready for you to send" })),
      el("li", {}, el("span", { class: "lk-t", text: "A Telegram nudge the day a new role opens or a reply is due" })),
    ),
  );

  const seatLine = () => {
    const s = window.khStats;
    if (!s || s.seatsLeft == null) return el("p", { class: "ask-note", "data-seat": true, text: "Requests are approved by hand, quickly while seats are open." });
    if (s.seatsLeft === 0) return el("p", { class: "ask-note", "data-seat": true, text: "Seats are full right now. Ask anyway and you'll be first in line for the next round." });
    return el("p", { class: "ask-note", "data-seat": true }, el("span", { class: "live-dot", "aria-hidden": "true" }), `${plural(s.seatsLeft, "seat is", "seats are")} open. While there are seats, requests are approved quickly.`);
  };
  document.addEventListener("kh:stats", () => { const old = $("[data-seat]", out); if (old) old.replaceWith(seatLine()); });

  const ask = (company) => {
    const f = el("form", { class: "ask", novalidate: true },
      el("p", { class: "ask-h", text: company ? `Get the full picture on ${company}.` : "Get the full picture." }),
      el("p", { class: "ask-sub", text: "Ask for early access with your email and LinkedIn. You'll connect X and Gmail when you're in." }),
      el("div", { class: "ask-row" },
        el("label", { class: "visually-hidden", for: "ask-email", text: "Email" }),
        el("input", { id: "ask-email", type: "email", name: "email", required: true, autocomplete: "email", placeholder: "you@example.com" }),
        el("label", { class: "visually-hidden", for: "ask-li", text: "LinkedIn profile" }),
        el("input", { id: "ask-li", type: "text", name: "linkedin", inputmode: "url", required: true, autocomplete: "url", spellcheck: "false", autocapitalize: "off", placeholder: "linkedin.com/in/your-name" }),
        el("button", { class: "btn btn-primary", type: "submit", text: "Join the waitlist" }),
      ),
      el("label", { class: "hp", "aria-hidden": "true" }, "Website ", el("input", { name: "website", tabindex: "-1", autocomplete: "off" })),
      seatLine(),
      el("p", { class: "form-note", role: "status", "aria-live": "polite" }),
    );
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const note = $(".form-note", f), button = $("button", f);
      const data = Object.fromEntries(new FormData(f));
      const missing = all("input[required]", f).find((i) => !i.value.trim());
      if (missing) {
        missing.focus();
        note.className = "form-note bad";
        note.textContent = missing.name === "email" ? "Enter your email address." : "Add your LinkedIn profile link.";
        return;
      }
      button.disabled = true;
      note.className = "form-note";
      note.textContent = "Sending…";
      try {
        await window.khAsk(data);
        f.replaceChildren(
          el("p", { class: "ask-h" }, icon("check", 16), "You're on the list."),
          el("p", { class: "ask-sub", text: `You'll get an email at ${data.email.trim()} when you're in.${company ? ` ${company} will be waiting.` : ""}` }),
        );
      } catch (err) {
        button.disabled = false;
        note.className = "form-note bad";
        note.textContent = err.message;
      }
    });
    return f;
  };

  // ---------- Results ----------
  const roleRow = (r) => el("li", {},
    el("a", { href: r.url, target: "_blank", rel: "noopener noreferrer" }, el("span", { class: "rl-t", text: r.title }), el("span", { class: "rl-m", text: [r.location, ago(r.postedDaysAgo)].filter(Boolean).join(" · ") })),
  );

  const companyCard = (p) => el("div", { class: "lr" },
    el("div", { class: "lr-main" },
      el("div", { class: "lr-head" },
        el("span", { class: "co-tile", "aria-hidden": "true", text: p.company.slice(0, 1).toUpperCase() }),
        el("span", { class: "lr-name" }, el("b", { text: p.company }), el("small", {}, "Hiring on ", el("a", { href: p.boardUrl, target: "_blank", rel: "noopener noreferrer", text: p.boardLabel }), " · checked just now")),
      ),
      p.role && el("div", { class: "lr-role" }, el("span", { class: "lr-k", text: "The role you pasted" }), el("b", { text: p.role.title }), el("small", { text: [p.role.location, ago(p.role.postedDaysAgo) && `posted ${ago(p.role.postedDaysAgo)}`].filter(Boolean).join(" · ") })),
      el("dl", { class: "lr-stats" },
        el("div", {}, el("dt", { text: "Open roles" }), el("dd", { text: n(p.open) })),
        el("div", {}, el("dt", { text: "New this week" }), el("dd", { text: n(p.newThisWeek) })),
        el("div", {}, el("dt", { text: "Remote" }), el("dd", { text: n(p.remote) })),
      ),
      p.teams.length > 0 && el("p", { class: "lr-teams" }, el("span", { class: "faint", text: "Hiring most in " }), ...p.teams.map((t) => el("span", { class: "chip-t", text: t }))),
      p.latest.length > 0 && el("div", { class: "lr-latest" }, el("span", { class: "lr-k", text: "Latest roles" }), el("ul", { class: "rl" }, p.latest.map(roleRow))),
    ),
    el("div", { class: "lr-side" }, locked(p.company), ask(p.company)),
  );

  const messageCard = (title, text, company) => el("div", { class: "lr" },
    el("div", { class: "lr-main lr-msg" }, el("p", { class: "lr-msg-h", text: title }), el("p", { class: "muted", text })),
    el("div", { class: "lr-side" }, locked(company), ask(company)),
  );

  const show = (node) => {
    out.hidden = false;
    out.replaceChildren(node);
  };

  const loading = (q) => {
    const steps = /^https?:|\//.test(q) ? ["Reading the link", "Finding the company's job board", "Counting open roles"] : [`Looking for ${q}'s job board`, "Reading open roles", "Checking what's new this week"];
    const list = el("ol", { class: "ld" }, steps.map((s, i) => el("li", { style: `--i:${i}` }, el("i", { "aria-hidden": "true" }), s)));
    show(el("div", { class: "lr lr-loading", "aria-busy": "true" }, el("div", { class: "lr-main" }, list)));
  };

  let seq = 0;
  const run = async (q) => {
    q = q.trim();
    if (!q) { input.focus(); return; }
    const id = ++seq;
    loading(q);
    const started = Date.now();
    let p = null, failed = false, slow = false;
    try {
      const res = await fetch(`${hub}/early-access/peek?q=${encodeURIComponent(q)}`);
      if (res.status === 429) slow = true;
      else if (res.ok) p = await res.json();
      else failed = true;
    } catch { failed = true; }
    // Let the steps read for a moment so the result doesn't flash.
    const wait = still ? 0 : Math.max(0, 900 - (Date.now() - started));
    await new Promise((r) => setTimeout(r, wait));
    if (id !== seq) return;
    if (slow) return show(messageCard("That's a lot of searches.", "Try again in a minute, or ask for early access and look up as many as you like.", null));
    if (failed || !p) return show(messageCard("The quick look isn't available right now.", "Ask for early access and kindahired will look it up properly for you.", null));
    if (p.kind === "company") return show(companyCard(p));
    if (p.kind === "board") return show(messageCard(p.board, p.what, null));
    if (p.kind === "link") return show(messageCard("Got the link.", p.what, null));
    show(messageCard(`No public job board for “${p.query}” yet.`, "Many companies post on their own careers page. Once you're in, kindahired watches it for you and tells you when a role you'd want goes up.", null));
  };

  form.addEventListener("submit", (e) => { e.preventDefault(); run(input.value); });
  all("[data-try]", root).forEach((b) => b.addEventListener("click", () => { input.value = b.dataset.try; run(b.dataset.try); }));
})();
