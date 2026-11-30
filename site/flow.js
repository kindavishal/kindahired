// The homepage's ask, one question at a time: LinkedIn, email, then the role you're after. The role
// shows real open roles like it from the hub's shared list (GET /early-access/roles), with when each
// opened, and one click sends the request. Nothing is sent to the hub until that click, except the
// role itself for the search. Without JavaScript the three fields show as one plain form.
(() => {
  const form = document.querySelector("[data-flow]");
  if (!form) return;
  const { $, all } = window.kh;
  const hub = window.khHub || "https://app-kindahired.kindavishal.dev";
  const steps = all("[data-step]", form);
  const done = $("[data-done]", form);
  const out = $("[data-out]", form);
  const err = $("[data-err]", form);
  const count = $("[data-count]", form);
  const submit = $("[data-submit]", form);
  const answers = {};
  let at = 0;

  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v === true ? "" : v);
    }
    n.append(...kids.flat().filter((k) => k != null && k !== false));
    return n;
  };
  const icon = (id, size = 16) => {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("width", size); s.setAttribute("height", size); s.setAttribute("aria-hidden", "true");
    const u = document.createElementNS("http://www.w3.org/2000/svg", "use");
    u.setAttribute("href", `#${id}`);
    s.append(u);
    return s;
  };

  const checks = {
    linkedin: (v) => (/linkedin\.com\/in\/[^\s/?#]+/i.test(v) ? "" : "Paste your profile link, like linkedin.com/in/your-name."),
    email: (v) => (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) ? "" : "Enter your email address."),
    role: (v) => (v.trim().length >= 2 ? "" : "Type the role you're after, like Developer Advocate."),
  };
  const iconFor = { linkedin: "lg-linkedin", email: "i-send", role: "i-roles" };
  const say = (text) => { err.textContent = text; err.hidden = !text; };

  // ---------- Steps ----------
  form.classList.add("is-live");
  submit.hidden = true;
  const show = (i) => {
    at = i;
    steps.forEach((s, k) => { s.hidden = k !== i; });
    say("");
    count.textContent = i < steps.length ? `Step ${i + 1} of ${steps.length}` : "";
    count.hidden = i >= steps.length;
    renderDone();
    const input = steps[i] && $("input", steps[i]);
    if (input) input.focus({ preventScroll: true });
  };
  const renderDone = () => {
    done.replaceChildren(...steps.map((s, k) => {
      const key = s.dataset.step;
      if (k === at || !answers[key]) return null;
      const b = el("button", { type: "button", class: "flow-chip", "aria-label": `Change ${s.dataset.label}: ${answers[key]}` },
        icon(iconFor[key], 15), el("span", { text: answers[key] }), el("span", { class: "flow-edit", text: "Change" }));
      b.addEventListener("click", () => { out.hidden = k !== steps.length - 1 ? out.hidden : true; submit.hidden = true; show(k); });
      return el("li", {}, b);
    }).filter(Boolean));
  };
  const nextOpen = () => {
    const i = steps.findIndex((s) => !answers[s.dataset.step]);
    return i === -1 ? steps.length : i;
  };

  const answer = async () => {
    const s = steps[at];
    if (!s) return;
    const key = s.dataset.step, input = $("input", s), v = input.value.trim();
    const problem = checks[key](v);
    if (problem) { say(problem); input.setAttribute("aria-invalid", "true"); input.focus(); return; }
    input.removeAttribute("aria-invalid");
    const changed = answers[key] !== v;
    answers[key] = v;
    const n = nextOpen();
    if (n < steps.length) return show(n);
    show(steps.length);
    if (key === "role" && changed) await glimpse(v); else { out.hidden = false; submit.hidden = false; }
  };
  all("[data-next]", form).forEach((b) => b.addEventListener("click", answer));
  all("[data-step] input", form).forEach((i) => {
    i.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); answer(); } });
    i.addEventListener("input", () => { say(""); i.removeAttribute("aria-invalid"); });
  });

  // ---------- The glimpse: open roles like theirs, and when each opened ----------
  const fmt = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });
  const ago = (d) => (d === 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`);
  // Some boards list a dozen places for one role; the first two are enough here.
  const short = (loc) => {
    if (!loc) return null;
    const parts = loc.split(/\s*[;•|]\s*/).filter(Boolean);
    return parts.length > 2 ? `${parts.slice(0, 2).join(", ")} +${parts.length - 2} more` : parts.join(", ");
  };
  const roleRow = (r) => el("li", {},
    el("a", { href: r.url, target: "_blank", rel: "noopener noreferrer" },
      el("span", { class: "gl-t" }, el("b", { text: r.title }), el("small", { text: [r.company, short(r.location)].filter(Boolean).join(" · ") })),
      el("span", { class: "gl-when" }, r.openedAt
        ? [el("b", { text: `Opened ${fmt.format(new Date(r.openedAt))}` }), el("small", { text: ago(r.daysOpen) })]
        : [el("b", { text: "Open now" })]),
    ),
  );
  const hook = (roles) => {
    const oldest = roles.reduce((m, r) => (r.daysOpen != null && r.daysOpen > m ? r.daysOpen : m), -1);
    return el("p", { class: "gl-hook" }, icon("i-board", 18), el("span", {},
      "kindahired checks company job boards every few hours. With it, you'd have had each of these the day it opened, along with who you already know at the company.",
      oldest > 3 ? " They're still open." : ""));
  };

  async function glimpse(role) {
    out.hidden = false;
    submit.hidden = true;
    out.replaceChildren(el("div", { class: "gl gl-loading", "aria-busy": "true" }, el("p", { class: "gl-h", text: `Looking for open ${role} roles…` })));
    let r = null;
    try {
      const res = await fetch(`${hub}/early-access/roles?role=${encodeURIComponent(role)}`);
      if (res.ok) r = await res.json();
    } catch { /* shown below */ }
    if (answers.role !== role) return; // they changed it meanwhile
    let body;
    if (!r) {
      body = el("div", { class: "gl" }, el("p", { class: "gl-h", text: "We couldn't load open roles just now." }),
        el("p", { class: "gl-sub", text: "Your request still goes through, and kindahired will look properly once you're in." }));
    } else if (!r.roles.length) {
      body = el("div", { class: "gl" },
        el("p", { class: "gl-h", text: `No open ${role} roles at the ${r.companies} companies we watch right now.` }),
        el("p", { class: "gl-sub", text: "In the app, kindahired watches the companies you pick, so you hear the day one opens." }));
    } else {
      const more = r.total > r.roles.length;
      body = el("div", { class: "gl" },
        el("p", { class: "gl-h" }, `${r.total.toLocaleString("en-IN")} open ${role} ${r.total === 1 ? "role" : "roles"}`, el("span", { class: "gl-sub-in", text: ` at the ${r.companies} companies we watch${more ? ". The newest:" : ""}` })),
        el("ul", { class: "gl-list" }, r.roles.map(roleRow)),
        hook(r.roles));
    }
    out.replaceChildren(body);
    submit.hidden = false;
  }

  // ---------- Sending the request ----------
  const phone = /android|iphone|ipad|ipod/i.test(navigator.userAgent);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (nextOpen() < steps.length) return show(nextOpen());
    const button = $("button", submit);
    button.disabled = true;
    say("");
    try {
      await window.khAsk({ email: answers.email, linkedin: answers.linkedin, role: answers.role, website: form.elements.website?.value ?? "" });
    } catch (x) {
      button.disabled = false;
      return say(x.message);
    }
    const dl = window.khDl ?? { href: "https://github.com/kindavishal/kindahired/releases/latest", label: "Download the app" };
    form.replaceChildren(el("div", { class: "flow-done-card" },
      el("p", { class: "fd-h" }, icon("check", 20), "You're on the list."),
      el("p", { class: "fd-sub", text: `We'll email ${answers.email} when you're in. A person reads every request, quickly while seats are open.` }),
      el("p", { class: "fd-k", text: "While you wait" }),
      el("ol", { class: "fd-steps" },
        phone
          ? el("li", {}, el("b", { text: "Install the app on your computer" }), el("span", { text: "It runs on a Mac, Windows or Linux computer. Your invite email has the download link. Early access also gets you the Android app." }))
          : el("li", {}, el("b", { text: "Install the app now" }), el("span", { text: "It opens to sign-in and is ready the moment you're approved." }), el("a", { class: "btn btn-primary", href: dl.href, text: dl.label })),
        el("li", {}, el("b", { text: "Have these ready" }), el("span", {}, "An AI plan (Claude or ChatGPT), your Gmail, and Telegram or the Android app. ", el("a", { href: "how-it-works.html#need", text: "See the full list" }), ".")),
      ),
    ));
  });

  // The nav's "Get early access" and the closing button bring you back here, ready to type.
  all('a[href="#flow"]').forEach((a) => a.addEventListener("click", () => setTimeout(() => $("input", steps[Math.min(at, steps.length - 1)])?.focus({ preventScroll: true }), 500)));

  show(0);
})();
