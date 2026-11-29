// Product tour: each chapter plays a short script in the dashboard window, with a cursor that moves
// and clicks. Chapters advance on their own while the tour is on screen; a click on a chapter jumps
// to it. With reduced motion, each chapter shows its finished state and nothing moves.
(() => {
  const { still, $, all } = window.kh;
  const tour = $("[data-tour]");
  if (!tour) return;

  const CH_MS = 10500;
  const tabs = all(".ts", tour);
  const views = all(".tv", tour);
  const win = $(".tour-win", tour);
  const main = $(".tw-main", tour);
  const cursor = $(".tw-cursor", tour);
  const url = $('[data-tw="url"]', tour);
  const navs = all("[data-nav]", tour);
  const t = (view, key) => $(`[data-t="${key}"]`, view);
  tour.style.setProperty("--ch-ms", `${CH_MS}ms`);

  const chapters = [
    { url: "kindahired · Roles", nav: "roles", end: "3" },
    { url: "kindahired · Home", nav: "home", end: "2" },
    { url: "kindahired · Developer Community Lead", nav: "roles", end: "2" },
    { url: "kindahired · Interview prep", nav: "interviews", end: "3" },
  ];

  // Each run gets a token; starting another chapter cancels the one playing.
  let run = 0;
  const wait = (ms, id) => new Promise((res, rej) => setTimeout(() => (id === run ? res() : rej(new Error("stopped"))), ms));

  const point = (el) => {
    const w = win.getBoundingClientRect(), r = el.getBoundingClientRect();
    return [r.left - w.left + Math.min(r.width * 0.5, 60), r.top - w.top + r.height * 0.55];
  };
  const moveTo = async (el, id, ms = 800) => {
    const [x, y] = point(el);
    cursor.classList.add("is-on");
    cursor.style.transform = `translate(${x}px, ${y}px)`;
    await wait(ms, id);
  };
  const click = async (el, id) => {
    cursor.classList.remove("is-click");
    void cursor.offsetWidth;
    cursor.classList.add("is-click");
    el?.classList.add("is-pressed");
    await wait(160, id);
    el?.classList.remove("is-pressed");
  };
  const type = async (el, text, id) => {
    for (let i = 1; i <= text.length; i++) {
      el.textContent = text.slice(0, i);
      await wait(text[i - 1] === "/" ? 70 : 28, id);
    }
  };

  // Put a view back to where its script starts.
  const reset = (n) => {
    const v = views[n];
    v.dataset.s = "0";
    if (n === 0) t(v, "typed").textContent = "";
    if (n === 1) { const b = t(v, "copy"); b.textContent = "Copy note and open LinkedIn"; b.classList.remove("is-done"); t(v, "greet").textContent = "Good morning. Three things today."; }
    if (n === 3) all(".iv-check li", v).forEach((li) => li.classList.remove("is-done"));
  };
  // The finished state, for reduced motion.
  const finish = (n) => {
    const v = views[n];
    v.dataset.s = chapters[n].end;
    if (n === 0) t(v, "typed").textContent = "boards.greenhouse.io/northwind/jobs/4821";
    if (n === 3) all(".iv-check li", v).forEach((li) => li.classList.add("is-done"));
  };

  const scripts = [
    // 1 · Paste a link
    async (v, id) => {
      await wait(500, id);
      const search = t(v, "search");
      await moveTo(search, id);
      await click(search, id);
      search.classList.add("is-hot");
      v.dataset.s = "1";
      await wait(450, id);
      search.classList.remove("is-hot");
      await type(t(v, "typed"), "boards.greenhouse.io/northwind/jobs/4821", id);
      v.dataset.s = "2";
      await wait(500, id);
      const hit = t(v, "hit");
      await moveTo(hit, id, 700);
      await click(hit, id);
      v.dataset.s = "3";
      await wait(400, id);
      await moveTo($(".tready li:last-child", v), id, 900);
    },
    // 2 · Home
    async (v, id) => {
      await wait(900, id);
      const b = t(v, "copy");
      await moveTo(b, id);
      await click(b, id);
      b.textContent = "Copied. Paste it in LinkedIn";
      b.classList.add("is-done");
      v.dataset.s = "1";
      await wait(1900, id);
      v.dataset.s = "2";
      t(v, "greet").textContent = "Good morning. Two things left.";
      await wait(700, id);
      await moveTo($(".hq-row .tbtn", v), id, 900);
    },
    // 3 · People
    async (v, id) => {
      await wait(800, id);
      const ask = t(v, "ask");
      await moveTo(ask, id);
      await click(ask, id);
      v.dataset.s = "1";
      await wait(1400, id);
      const send = t(v, "send");
      await moveTo(send, id, 700);
      await click(send, id);
      send.classList.add("is-done");
      await wait(700, id);
      v.dataset.s = "2";
      send.classList.remove("is-done");
      await moveTo($(".st-wait", v), id, 800);
    },
    // 4 · Interview
    async (v, id) => {
      await wait(700, id);
      for (const key of ["c1", "c2", "c3"]) {
        const li = t(v, key);
        await moveTo($("i", li), id, 700);
        await click(null, id);
        li.classList.add("is-done");
        await wait(350, id);
      }
      await moveTo($(".iv-btns .tbtn-p", v), id, 900);
    },
  ];

  let current = 0, visible = false, timer = null;

  const select = (n) => {
    current = n;
    tabs.forEach((b, i) => {
      b.classList.toggle("is-on", i === n);
      b.setAttribute("aria-selected", String(i === n));
      b.classList.remove("play");
    });
    win.setAttribute("aria-labelledby", tabs[n].id);
    views.forEach((v, i) => v.classList.toggle("is-on", i === n));
    url.textContent = chapters[n].url;
    navs.forEach((a) => a.classList.toggle("is-on", a.dataset.nav === chapters[n].nav));
  };

  const play = (n) => {
    const id = ++run;
    clearTimeout(timer);
    select(n);
    if (still) { finish(n); return; }
    reset(n);
    cursor.classList.remove("is-on");
    if (!visible) return;
    void tabs[n].offsetWidth;
    tabs[n].classList.add("play");
    scripts[n](views[n], id).catch(() => {});
    timer = setTimeout(() => { if (id === run) play((n + 1) % chapters.length); }, CH_MS);
  };

  tabs.forEach((b, i) => b.addEventListener("click", () => {
    play(i);
    if (matchMedia("(max-width: 1100px)").matches) b.scrollIntoView({ block: "nearest", inline: "nearest", behavior: still ? "auto" : "smooth" });
  }));
  tour.querySelector(".tour-steps").addEventListener("keydown", (e) => {
    const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    const n = (current + d + tabs.length) % tabs.length;
    play(n);
    tabs[n].focus();
  });

  // Plays only while on screen; coming back restarts the chapter from its beginning.
  new IntersectionObserver(([e]) => {
    const was = visible;
    visible = e.isIntersecting;
    if (visible && !was) play(current);
    if (!visible && was) { run++; clearTimeout(timer); tabs[current].classList.remove("play"); }
  }, { threshold: 0.4 }).observe(main);

  if (still) views.forEach((_, i) => finish(i));
  select(0);
})();
