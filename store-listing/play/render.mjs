// Renders the Google Play images into store-listing/play/out/, in the same look as the Microsoft
// Store set (store-listing/render.mjs on design/store-assets): Geist, ink and paper, the green tick,
// the ring-and-tick mark and the kindahired lockup.
//   node store-listing/play/render.mjs
// Inputs: store-listing/play/captures/*.png, real screens from the app on an Android emulator
// (1080×2400 phone; 2208×1840 for the tablet layout), taken against a local hub with made-up data.
// Outputs, at the sizes Play asks for:
//   icon-512.png             512×512, full-bleed (Play rounds the corners itself)
//   feature-graphic.jpg      1024×500
//   phone-1…5.jpg            1080×1920 (9:16)
//   tablet-1.jpg             1920×1200, for both 7-inch and 10-inch tablets
import { chromium } from "playwright";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const here = import.meta.dirname;
const out = path.join(here, "out");
await mkdir(out, { recursive: true });
const FONT = `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700;800&display=swap">`;
const C = { ink: "#0a0a0a", ink2: "#525252", ink3: "#6b6b6b", paper: "#fafafa", line: "#e5e5e5", green: "#15803d", greenBright: "#4ade80" };

const cap = async (name) => `data:image/png;base64,${(await readFile(path.join(here, "captures", `${name}.png`))).toString("base64")}`;
const img = {};
for (const n of ["welcome", "home", "roles", "pack", "person", "notification", "tablet"]) img[n] = await cap(n);

// ---------- The brand pieces (the same as the Microsoft Store renderer) ----------

const mark = (ring, tick, size, sw = 2) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 9.5A9 9 0 1 1 15 3.5" stroke="${ring}"/><path d="M7.5 12.5l3.5 3.5L19.5 6" stroke="${tick}"/></svg>`;
const lockup = (dark, h) => {
  const [ring, tick, kinda, hired] = dark ? [C.paper, C.greenBright, "#a3a3a3", C.paper] : [C.ink, C.green, C.ink3, C.ink];
  return `<span class="lockup" style="gap:${h * 0.3}px;font-size:${h * 0.72}px">${mark(ring, tick, h)}<span><span style="color:${kinda};font-weight:400">kinda</span><span style="color:${hired};font-weight:700">hired</span></span></span>`;
};

// A phone around a capture: the screen keeps its 1080×2400 ratio; `w` is the phone's width in px.
const phone = (src, { w, dark = false, crop = 0 } = {}) => `
<div class="phone${dark ? " phone-dark" : ""}" style="width:${w}px">
  <div class="screen"><img src="${src}" style="width:100%;margin-top:-${crop}%"></div>
</div>`;

const base = `
${FONT}
<style>
  *{box-sizing:border-box;margin:0}
  html,body{width:var(--w);height:var(--h);overflow:hidden}
  body{font-family:Geist,sans-serif;-webkit-font-smoothing:antialiased;background:${C.paper};color:${C.ink};position:relative}
  .lockup{display:inline-flex;align-items:center;letter-spacing:-0.02em;line-height:1}
  .lockup svg{display:block}
  h1{font-size:84px;line-height:1.02;letter-spacing:-0.035em;font-weight:700;text-wrap:balance}
  h1 em{font-style:normal;color:${C.green}}
  .sub{font-size:34px;line-height:1.4;color:${C.ink2};text-wrap:pretty}
  .dark{background:${C.ink};color:${C.paper}}
  .dark .sub{color:#a3a3a3}
  .dark h1 em{color:${C.greenBright}}
  .phone{border-radius:64px;padding:14px;background:#111;border:2px solid #2a2a2a;
         box-shadow:0 2px 4px rgb(0 0 0 / .08),0 40px 80px -20px rgb(0 0 0 / .35),0 90px 160px -60px rgb(0 0 0 / .35)}
  .phone-dark{border-color:#3a3a3a;box-shadow:0 0 0 1px rgb(0 0 0 / .6),0 50px 120px -20px rgb(0 0 0 / .8)}
  .screen{border-radius:50px;overflow:hidden;background:#fafafa;aspect-ratio:1080/2400}
  .screen img{display:block}
</style>`;

// Phone screenshot: the lockup, the words, then the phone rising from the bottom edge.
const shot = ({ dark = false, title, sub, phoneHtml, phoneTop = 760 }) => `<!doctype html><html><head>${base}
<style>:root{--w:1080px;--h:1920px}
  .copy{position:absolute;left:84px;right:84px;top:110px;display:flex;flex-direction:column;gap:34px}
  .stage{position:absolute;left:0;right:0;top:${phoneTop}px;display:flex;justify-content:center}
</style></head>
<body class="${dark ? "dark" : ""}">
<div class="copy">${lockup(dark, 44)}<h1>${title}</h1><p class="sub">${sub}</p></div>
<div class="stage">${phoneHtml}</div>
</body></html>`;

const scenes = {
  "phone-1": shot({
    dark: true,
    title: "Every posting, turned into a pack <em>you can act on.</em>",
    sub: "The fit, the apply link, a tailored resume, a cover note and the right people to contact.",
    phoneHtml: phone(img.pack, { w: 760, dark: true }),
  }),
  "phone-2": shot({
    title: "One next move, <em>first thing.</em>",
    sub: "Interviews first, then people waiting on you, then roles closing soon. Swipe to clear one.",
    phoneHtml: phone(img.home, { w: 760 }),
  }),
  "phone-3": `<!doctype html><html><head>${base}
<style>:root{--w:1080px;--h:1920px}
  .copy{position:absolute;left:84px;right:84px;top:110px;display:flex;flex-direction:column;gap:34px}
  .card{position:absolute;left:48px;right:48px;top:820px;border-radius:44px;overflow:hidden;
        box-shadow:0 2px 4px rgb(0 0 0 / .3),0 50px 120px -20px rgb(0 0 0 / .8)}
  /* The notification card from the shade (rows 708–1332 of the 1080-wide capture), shown at 984 wide. */
  .card div{height:${Math.round(((1332 - 708) / 1080) * 984)}px;background:url(${img.notification}) 0 -${Math.round((708 / 1080) * 984)}px / 984px auto no-repeat;
            margin:0 -${Math.round((42 / 1080) * 984)}px;width:${984 + 2 * Math.round((42 / 1080) * 984)}px;transform:translateX(${Math.round((42 / 1080) * 984)}px)}
  .note{position:absolute;left:84px;right:84px;bottom:120px;font-size:30px;line-height:1.45;color:#a3a3a3}
  .note b{color:${C.paper};font-weight:600}
</style></head><body class="dark">
<div class="copy">${lockup(true, 44)}<h1>Act right from <em>the notification.</em></h1>
<p class="sub">Prepare, skip or answer a form question without opening the app.</p></div>
<div class="card"><div></div></div>
<p class="note"><b>The tool prepares; you act.</b> It never applies, sends a message or follows up by itself.</p>
</body></html>`,
  "phone-4": shot({
    title: "Reach the right people, <em>note already written.</em>",
    sub: "Copy the note and open their LinkedIn profile in one tap. You send it yourself.",
    phoneHtml: phone(img.person, { w: 760 }),
  }),
  "phone-5": shot({
    title: "Works with the kindahired app <em>on your computer.</em>",
    sub: "Your computer does the AI work with your own Claude plan. Your phone is where you act on it.",
    phoneHtml: phone(img.welcome, { w: 760 }),
  }),
};

// Tablet (16:10): words on the left, the tablet layout bleeding off the right and bottom.
scenes["tablet-1"] = `<!doctype html><html><head>${base}
<style>:root{--w:1920px;--h:1200px}
  .copy{position:absolute;left:96px;top:0;bottom:0;width:560px;display:flex;flex-direction:column;justify-content:center;gap:30px}
  h1{font-size:72px}
  .sub{font-size:28px}
  .tab{position:absolute;left:720px;top:120px;width:1320px;border-radius:40px;padding:14px;background:#111;border:2px solid #2a2a2a;
       box-shadow:0 2px 4px rgb(0 0 0 / .08),0 40px 80px -20px rgb(0 0 0 / .35)}
  .tab div{border-radius:28px;overflow:hidden;aspect-ratio:2208/1840}
  .tab img{display:block;width:100%}
</style></head><body>
<div class="copy">${lockup(false, 40)}<h1>Your roles and the pack, <em>side by side.</em></h1>
<p class="sub">On a tablet or an open foldable, the list stays on the left and the role opens beside it.</p></div>
<div class="tab"><div><img src="${img.tablet}"></div></div>
</body></html>`;

// Feature graphic (1024×500): the promise and the lockup on ink, with the app rising on the right.
scenes["feature-graphic"] = `<!doctype html><html><head>${base}
<style>:root{--w:1024px;--h:500px}
  .copy{position:absolute;left:64px;top:0;bottom:0;width:520px;display:flex;flex-direction:column;justify-content:center;gap:26px}
  h1{font-size:54px}
  .stage{position:absolute;left:640px;top:70px}
  .phone{border-radius:36px;padding:8px}
  .screen{border-radius:29px}
</style></head><body class="dark">
<div class="copy">${lockup(true, 36)}<h1>Prepares everything. <em>Sends nothing.</em></h1></div>
<div class="stage">${phone(img.home, { w: 300, dark: true })}</div>
</body></html>`;

// The Play icon: full-bleed ink with the mark. Play adds the rounded corners and the shadow.
scenes["icon-512"] = `<!doctype html><html><head>${base}
<style>:root{--w:512px;--h:512px} body{background:${C.ink};display:grid;place-items:center}</style></head><body>
${mark(C.paper, C.greenBright, 340, 2.6)}
</body></html>`;

// ---------- Render ----------

const browser = await chromium.launch();
async function render(name, html, w, h) {
  const p = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await p.setContent(html, { waitUntil: "networkidle" });
  await p.evaluate(() => document.fonts.ready);
  // Play wants screenshots and the feature graphic without transparency (JPEG), and the icon as a 32-bit PNG.
  const png = name === "icon-512";
  if (!png) await p.screenshot({ path: path.join(out, `${name}.jpg`), type: "jpeg", quality: 92 });
  else {
    // A fully opaque screenshot is saved without an alpha channel; a canvas always writes RGBA.
    const shotPng = (await p.screenshot({ type: "png" })).toString("base64");
    const rgba = await p.evaluate(async (b64) => {
      const im = new Image();
      im.src = `data:image/png;base64,${b64}`;
      await im.decode();
      const c = Object.assign(document.createElement("canvas"), { width: im.width, height: im.height });
      c.getContext("2d").drawImage(im, 0, 0);
      return c.toDataURL("image/png").split(",")[1];
    }, shotPng);
    await writeFile(path.join(out, `${name}.png`), Buffer.from(rgba, "base64"));
  }
  await p.close();
}
for (const [name, html] of Object.entries(scenes)) {
  if (name === "tablet-1") await render(name, html, 1920, 1200);
  else if (name === "feature-graphic") await render(name, html, 1024, 500);
  else if (name === "icon-512") await render(name, html, 512, 512);
  else await render(name, html, 1080, 1920);
}
await browser.close();
console.log("Play images written to store-listing/play/out/");
