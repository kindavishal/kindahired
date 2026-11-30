import type http from "node:http";
import { checkConnection, FIX, type CheckStep } from "../llm/check.ts";
import { PROVIDER_IDS, type ProviderId } from "../llm/provider.ts";
import { mainProvider } from "../llm/registry.ts";
import { backToSetup, errorBox, hubMode, readForm, refuseCrossOrigin, sameOrigin, sendHtml } from "./forms.ts";
import { bootId, envValues, readEnv, restartAfter, restartingPage, secretLabel, updateEnvText, writeEnv } from "./setup-keys.ts";
import { badge, esc, icon, page } from "./ui.ts";

/**
 * The AI connection, for hub mode (JH_HUB=1): which AI prepares this person's work (JH_PROVIDER)
 * and, for OpenRouter, their key. Every install and sign-in step below follows the provider's own
 * guide as of November 2026; the guides are linked from the page. Saving writes the person's own
 * .env and restarts the engine, like /setup/keys. /setup/ai/test runs the connection check and
 * streams each result as a line of JSON.
 */

const KEY_FORMAT = /^sk-or-v1-[A-Za-z0-9]{20,200}$/;

const chosen = (v: Map<string, string>): ProviderId | null => {
  const p = (v.get("JH_PROVIDER") ?? process.env.JH_PROVIDER ?? "").trim().toLowerCase();
  return (PROVIDER_IDS as readonly string[]).includes(p) ? (p as ProviderId) : null;
};

/** Done once a connection is picked and, for OpenRouter, a key is saved. */
export function aiDone(values = envValues(readEnv())): boolean {
  const p = chosen(values);
  if (!p) return false;
  return p !== "openrouter" || Boolean(values.get("OPENROUTER_API_KEY") || process.env.OPENROUTER_API_KEY);
}

// ---------- copy ----------

type Option = { id: ProviderId; name: string; tag: string; line: string; needs: string };
const OPTIONS: Option[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    tag: "Claude subscription",
    line: "Use your Claude subscription. This is the connection kindahired was built and tested with.",
    needs: "Needs a Claude Pro, Max, Ultra, Team or Enterprise plan (the free plan doesn't include Claude Code). Works through the kindahired app on your computer, so the app needs to be open while applications are prepared.",
  },
  {
    id: "codex",
    name: "Codex",
    tag: "ChatGPT plan",
    line: "Use your ChatGPT plan. Codex is included in ChatGPT Free, Go, Plus, Pro, Business, Edu and Enterprise; how much you can do depends on your plan.",
    needs: "Works through the kindahired app on your computer, so the app needs to be open while applications are prepared.",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    tag: "Pay as you go",
    line: "Pay as you go with one key, or start on free models. Nothing to install.",
    needs: "Runs on kindahired's server, so applications get prepared even when your computer is off.",
  },
];
const nameOf = (id: ProviderId) => OPTIONS.find((o) => o.id === id)!.name;

let cmdSeq = 0;
/** A command with its own Copy button. */
function cmd(label: string, text: string): string {
  const id = `cmd-${++cmdSeq}`;
  return `<div class="copy-block"><div class="copy-head"><p class="small muted">${esc(label)}</p>
<button type="button" class="btn quiet sm" data-copy="${id}">${icon("copy")}<span>Copy</span></button></div><pre id="${id}">${esc(text)}</pre></div>`;
}

const ext = (href: string, text: string) => `<a class="ai-link" href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}${icon("external")}</a>`;

const OPEN_TERMINAL = `<li><p><strong>Open a terminal.</strong> It's a window where you type commands.</p>
<p class="small muted">On a Mac: open Terminal (in Applications, then Utilities). On Windows: open the Start menu, type PowerShell and open it. On Linux: open your terminal app.</p></li>`;

const WSL_NOTE = (name: string) =>
  `<p class="small muted">On Windows, install it from PowerShell as above, not inside WSL. The kindahired app can't use a copy of ${esc(name)} inside WSL.</p>`;

const APP_LAST = `<li><p><strong>Install the kindahired app</strong> on the same computer and sign in (Setup, then Install the app). The app uses this connection from there.</p></li>`;

function claudeSteps(): string {
  return `<ol class="steps">
${OPEN_TERMINAL}
<li><p><strong>Install Claude Code.</strong> Copy the line for your computer, paste it into the terminal and press Enter. It shows no progress while it downloads, so give it a minute.</p>
${cmd("Mac or Linux", "curl -fsSL https://claude.ai/install.sh | bash")}
${cmd("Windows (PowerShell)", "irm https://claude.ai/install.ps1 | iex")}
<p class="small muted">If you use Homebrew or WinGet instead: <code>brew install --cask claude-code</code> or <code>winget install Anthropic.ClaudeCode</code>.</p>
${WSL_NOTE("Claude Code")}</li>
<li><p><strong>Check it installed.</strong> Close the terminal, open a new one, and run:</p>
${cmd("Any computer", "claude --version")}
<p class="small muted">You should see a version number. If it says claude isn't found or recognized, follow ${ext("https://code.claude.com/docs/en/troubleshoot-install", "Anthropic's install troubleshooting")}.</p></li>
<li><p><strong>Sign in.</strong> Run <code>claude</code> and follow the prompts in your browser. Use the Claude account that has your subscription. When you're signed in, you can close the terminal.</p></li>
${APP_LAST}
</ol>
<p class="small muted">Full guide: ${ext("https://code.claude.com/docs/en/setup", "Install Claude Code")} (Anthropic). kindahired runs Claude Code with any API keys removed, so it always uses your subscription.</p>`;
}

function codexSteps(): string {
  return `<ol class="steps">
${OPEN_TERMINAL}
<li><p><strong>Install Codex.</strong> Copy the line for your computer, paste it into the terminal and press Enter.</p>
${cmd("Mac or Linux", "curl -fsSL https://chatgpt.com/codex/install.sh | sh")}
${cmd("Windows (start a new PowerShell window first)", 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"')}
<p class="small muted">If you use Homebrew or npm instead: <code>brew install --cask codex</code> or <code>npm install -g @openai/codex</code>.</p>
${WSL_NOTE("Codex")}</li>
<li><p><strong>Sign in with ChatGPT.</strong> Close the terminal, open a new one, and run:</p>
${cmd("Any computer", "codex")}
<p class="small muted">The first time, choose Sign in with ChatGPT and finish in your browser with the ChatGPT account you want to use. When you're signed in, you can close the terminal.</p></li>
<li><p><strong>Check how you're signed in.</strong> Run:</p>
${cmd("Any computer", "codex login status")}
<p class="small muted">It should say you're logged in using ChatGPT. If it says an API key instead, Codex bills that OpenAI key rather than your ChatGPT plan. To use your plan, run <code>codex logout</code>, then sign in again with ChatGPT.</p></li>
${APP_LAST}
</ol>
<p class="small muted">Full guide: ${ext("https://developers.openai.com/codex/cli", "Codex CLI")} (OpenAI). Plans and limits: ${ext("https://developers.openai.com/codex/pricing", "Codex pricing")}.</p>`;
}

function openrouterSteps(values: Map<string, string>): string {
  const key = values.get("OPENROUTER_API_KEY");
  const free = values.get("OPENROUTER_FREE_ONLY") === "1";
  return `<ol class="steps">
<li><p><strong>Create an OpenRouter account</strong> at ${ext("https://openrouter.ai", "openrouter.ai")}.</p></li>
<li><p><strong>Add credits</strong> (optional, but recommended) on the ${ext("https://openrouter.ai/settings/credits", "Credits page")}.</p>
<p class="small muted">Without credits, kindahired uses free models only. Free models allow 50 requests a day in total until you've bought at least 10 credits, then 1,000 a day, and 20 a minute either way. kindahired reads every new job post it finds, so 50 a day may not last the day. OpenRouter takes cards, AliPay and USDC, and adds a 5.5% fee to card purchases ($0.80 minimum).</p></li>
<li><p><strong>Create a key</strong> on the ${ext("https://openrouter.ai/keys", "API keys page")}. Give it a name you'll recognise, such as kindahired.</p>
<p class="small muted">The credit limit is optional. If you added credits, a limit (for example a monthly one) means the key can never spend more than you choose. If you're only using free models, leave the limit empty: OpenRouter refuses every request from a key with a $0 limit, free models included.</p>
<p class="small muted">Copy the key straight away. It starts with <code>sk-or-v1-</code>. Keep it private, like a password.</p></li>
<li><div class="ai-key">${key ? `<p><strong>Your key</strong></p>
<div class="ai-saved"><div><p>Saved key ending <code>${esc(key.slice(-4))}</code></p><p class="small muted">${free ? "Free models only: the account has no credits yet." : "Paid and free models."} kindahired never shows the full key.</p></div>
<button type="button" class="btn danger sm" data-remove-key>${icon("trash")}Remove key</button></div>
<label class="small muted" for="k-OPENROUTER_API_KEY">To replace it, paste a new key:</label>` : `<label for="k-OPENROUTER_API_KEY"><strong>Paste your key here</strong></label>
<p class="small muted">kindahired checks the key with OpenRouter before saving it, and never shows it again.</p>`}
<input id="k-OPENROUTER_API_KEY" type="password" name="OPENROUTER_API_KEY" value="" autocomplete="off" spellcheck="false" placeholder="${key ? "sk-or-v1-… (optional)" : "sk-or-v1-…"}">
${key ? `<input type="hidden" name="OPENROUTER_API_KEY__remove" value="">` : ""}</div></li>
</ol>
<p class="small muted">Privacy: kindahired only uses OpenRouter providers that don't store or train on your prompts. With credits, it also requires zero data retention. No free model offers that, so on free models the first rule applies. If your key ever leaks, delete it on OpenRouter's ${ext("https://openrouter.ai/settings/keys", "key settings")} and paste a new one here. Full docs: ${ext("https://openrouter.ai/docs", "OpenRouter docs")}.</p>`;
}

const STEPS: Record<ProviderId, (v: Map<string, string>) => string> = {
  "claude-code": () => claudeSteps(),
  codex: () => codexSteps(),
  openrouter: openrouterSteps,
};

// ---------- page ----------

const STYLE = `<style>
.ai-options{display:grid;gap:var(--s3)}
.ai-option{border:1px solid var(--line);border-radius:var(--r-xl);background:var(--surface);transition:border-color .16s var(--ease),box-shadow .16s var(--ease)}
.ai-option:hover{border-color:var(--line-strong)}
.ai-option.is-on{border-color:var(--ink);box-shadow:0 0 0 1px var(--ink)}
.ai-head{display:grid;grid-template-columns:auto 1fr auto;gap:2px var(--s3);align-items:start;padding:var(--s4);cursor:pointer}
.ai-head input{margin:3px 0 0;accent-color:var(--ink)}
.ai-head .ai-name{font-weight:600;font-size:var(--t-md)}
.ai-head .ai-line,.ai-head .ai-needs{grid-column:2/4}
.ai-head .ai-line{color:var(--ink-2)}
.ai-head .ai-needs{font-size:var(--t-sm);color:var(--ink-3)}
.ai-body{display:grid;grid-template-rows:0fr;transition:grid-template-rows .24s var(--ease)}
.ai-option.is-on .ai-body{grid-template-rows:1fr}
.ai-body>div{overflow:hidden}
.ai-inner{display:grid;gap:var(--s3);padding:0 var(--s4) var(--s4) 44px;border-top:1px solid var(--line);padding-top:var(--s4);margin-top:-1px}
.ai-option:not(.is-on) .ai-inner{visibility:hidden}
.ai-key{display:grid;gap:var(--s2);max-width:560px}
.ai-saved{display:flex;align-items:center;justify-content:space-between;gap:var(--s3);padding:var(--s3) var(--s3) var(--s3) var(--s4);border:1px solid var(--line);border-radius:var(--r-md);background:var(--surface-2)}
.ai-saved .btn{flex:none}
.ai-link{display:inline-flex;align-items:center;gap:2px;text-decoration:underline;text-underline-offset:3px}
.ai-link .i{width:12px;height:12px;color:var(--ink-3)}
.ai-bar{position:sticky;bottom:0;z-index:2;display:flex;flex-wrap:wrap;align-items:center;gap:var(--s3);padding:var(--s3) 0;background:var(--surface);border-top:1px solid var(--line)}
.ai-bar .ai-dirty{flex:1 1 auto;color:var(--ink-3);font-size:var(--t-sm)}
.ai-status{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s2) var(--s3);padding:14px var(--s4);border-radius:var(--r-lg);background:var(--surface-2)}
.ai-status>p{flex:1 1 280px}
.dlg{margin:auto;width:480px;max-width:calc(100vw - 32px);padding:0;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface);color:var(--ink);box-shadow:var(--shadow-lg)}
.dlg::backdrop{background:var(--overlay)}
.dlg[open]{animation:dlg-in .18s var(--ease)}
@keyframes dlg-in{from{opacity:0;transform:translateY(6px) scale(.98)}to{opacity:1;transform:none}}
.dlg-body{display:grid;gap:var(--s3);padding:var(--s5) var(--s5) var(--s4)}
.dlg-foot{display:flex;justify-content:flex-end;gap:var(--s2);padding:var(--s3) var(--s5);border-top:1px solid var(--line);background:var(--surface-2);border-radius:0 0 var(--r-lg) var(--r-lg)}
.dlg-err{color:var(--danger);font-size:var(--t-sm)}
.dlg-err:empty{display:none}
.checks{list-style:none;margin:0;padding:0;display:grid;gap:var(--s2)}
.checks li{display:grid;grid-template-columns:20px 1fr auto;gap:2px var(--s2);align-items:start}
.checks .d{grid-column:2/4;font-size:var(--t-sm);color:var(--ink-3);overflow-wrap:anywhere}
.checks .s{font-size:var(--t-xs);color:var(--ink-3)}
.dot{width:16px;height:16px;margin-top:2px;border-radius:50%;border:2px solid var(--line-strong)}
.dot.run{border-color:var(--line-strong);border-top-color:var(--ink);animation:spin .8s linear infinite}
.dot.ok{border:0;background:var(--ok-dot);-webkit-mask:radial-gradient(circle,#000 60%,transparent 62%)}
.dot.fail{border:0;background:var(--danger-solid)}
.spin{display:inline-block;width:14px;height:14px;border-radius:50%;border:2px solid var(--line-strong);border-top-color:var(--ink);animation:spin .8s linear infinite;vertical-align:-2px;margin-right:6px}
@keyframes spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.ai-body,.dlg[open],.dot.run,.spin{transition:none;animation:none}}
</style>`;

const SCRIPT = (boot: string) => `<script>(function(){
var f=document.getElementById('ai-form');if(!f)return;
var initial=new URLSearchParams(new FormData(f)).toString();
var bar=f.querySelector('.ai-dirty'),save=document.getElementById('ai-save');
function sync(){var v=(f.querySelector('input[name=JH_PROVIDER]:checked')||{}).value;
  f.querySelectorAll('.ai-option').forEach(function(o){var on=o.dataset.id===v;o.classList.toggle('is-on',on);o.querySelector('.ai-inner').toggleAttribute('inert',!on)});
  var dirty=new URLSearchParams(new FormData(f)).toString()!==initial;save.disabled=!dirty;bar.textContent=dirty?'You have unsaved changes.':'';}
f.addEventListener('change',sync);f.addEventListener('input',sync);sync();
var names=${JSON.stringify(Object.fromEntries(OPTIONS.map((o) => [o.id, o.name])))};
var sd=document.getElementById('dlg-save'),st=sd.querySelector('.dlg-title'),sb=sd.querySelector('.dlg-text'),se=sd.querySelector('.dlg-err'),sf=sd.querySelector('.dlg-foot'),go=document.getElementById('dlg-save-go');
f.addEventListener('submit',function(e){e.preventDefault();var v=(f.querySelector('input[name=JH_PROVIDER]:checked')||{}).value;
  var switching=v!==${JSON.stringify("__CURRENT__")};
  st.textContent=switching?'Switch to '+names[v]+'?':'Save your changes?';
  sb.textContent='kindahired restarts for a few seconds to use '+names[v]+'. Anything in progress waits and carries on afterwards. Then it tests the connection.';
  se.textContent='';sf.hidden=false;go.removeAttribute('aria-busy');sd.showModal();go.focus()});
async function commit(d,btn){var t=d.querySelector('.dlg-title'),x=d.querySelector('.dlg-text'),er=d.querySelector('.dlg-err'),ft=d.querySelector('.dlg-foot');
  btn.setAttribute('aria-busy','true');er.textContent='';
  try{var r=await fetch(f.action,{method:'POST',body:new URLSearchParams(new FormData(f)),headers:{'x-inline':'1'}});
    var j=await r.json().catch(function(){return {}});
    if(!r.ok||!j.ok){er.textContent=(j.errors||['That didn\\u2019t save. Try again.']).join(' ');btn.removeAttribute('aria-busy');return false}
    if(!j.restarting){d.close();location.href='/setup/ai?flash='+encodeURIComponent(j.message||'Nothing changed.');return true}
    t.textContent='Restarting\\u2026';x.innerHTML='<span class="spin"></span>Applying your changes. This takes a few seconds.';ft.hidden=true;
    var boot=${JSON.stringify(boot)};(function tick(){fetch('/setup/keys/ping',{cache:'no-store'}).then(function(r){return r.ok?r.json():null}).then(function(p){if(p&&p.boot!==boot){location.href='/setup/ai?'+(j.test===false?'':'test=1&')+'flash='+encodeURIComponent(j.message||'Saved.')}else setTimeout(tick,1200)},function(){setTimeout(tick,1200)})})();
    return true;
  }catch(err){er.textContent='That didn\\u2019t save. Check your connection and try again.';btn.removeAttribute('aria-busy');return false}}
go.addEventListener('click',function(){commit(sd,go)});
var rd=document.getElementById('dlg-remove'),rm=f.querySelector('input[name=OPENROUTER_API_KEY__remove]'),rgo=document.getElementById('dlg-remove-go');
document.querySelectorAll('[data-remove-key]').forEach(function(b){b.addEventListener('click',function(){
  var still=(f.querySelector('input[name=JH_PROVIDER]:checked')||{}).value==='openrouter';
  rd.querySelector('.dlg-text').textContent=(still?'OpenRouter stays your connection, but without a key it can’t run: anything that needs AI waits until you paste a new key here or choose another connection. ':'')+'kindahired forgets the key and restarts for a few seconds. To stop the key working anywhere, delete it on OpenRouter too.';
  rd.querySelector('.dlg-err').textContent='';rd.querySelector('.dlg-foot').hidden=false;rgo.removeAttribute('aria-busy');rd.showModal();rd.querySelector('[data-close]').focus()})});
if(rgo)rgo.addEventListener('click',async function(){rm.value='1';var input=f.querySelector('input[name=OPENROUTER_API_KEY]');var kept=input.value;input.value='';if(!(await commit(rd,rgo))){rm.value='';input.value=kept}});
if(rd)rd.querySelector('[data-close]').addEventListener('click',function(){rd.close()});
sd.querySelector('[data-close]').addEventListener('click',function(){sd.close()});
var td=document.getElementById('dlg-test');if(!td)return;
var list=td.querySelector('.checks'),tfix=td.querySelector('.dlg-fix'),tsum=td.querySelector('.dlg-text'),again=document.getElementById('dlg-test-again');
var labels={'Quick model':'Quick reading','Top model':'Judgement and writing','Web search':'Web research'};
var hint={'Quick model':'Reads job posts and emails','Top model':'Fit reads, resumes and cover notes','Web search':'Finds postings and people'};
async function runTest(){list.innerHTML='';tfix.textContent='';again.disabled=true;tsum.textContent='Three small test calls with nothing personal in them.';
  var rows={};Object.keys(labels).forEach(function(k){var li=document.createElement('li');li.innerHTML='<span class="dot"></span><strong></strong><span class="s"></span><span class="d"></span>';li.querySelector('strong').textContent=labels[k];li.querySelector('.d').textContent=hint[k];list.appendChild(li);rows[k]=li});
  rows['Quick model'].querySelector('.dot').classList.add('run');
  var order=Object.keys(labels),i=0,failed=false,lastErr='';
  try{var r=await fetch('/setup/ai/test',{method:'POST',headers:{'x-inline':'1'}});var rd=r.body.getReader(),dec=new TextDecoder(),buf='';
    for(;;){var c=await rd.read();if(c.done)break;buf+=dec.decode(c.value,{stream:true});var parts=buf.split('\\n');buf=parts.pop();
      parts.forEach(function(line){if(!line)return;var m=JSON.parse(line);
        if(m.step){var li=rows[m.step.name];if(!li)return;var d=li.querySelector('.dot');d.className='dot '+(m.step.ok?'ok':'fail');li.querySelector('.s').textContent=m.step.seconds.toFixed(1)+'s';li.querySelector('.d').textContent=m.step.ok?hint[m.step.name]+': '+m.step.detail:(m.step.detail===lastErr?'Same problem as above.':m.step.detail);if(!m.step.ok){failed=true;lastErr=m.step.detail};i++;if(order[i])rows[order[i]].querySelector('.dot').classList.add('run')}
        if(m.done){tsum.textContent=m.ok?'Everything works. kindahired is ready to use '+m.label+'.':'Something didn\\u2019t work.';if(!m.ok)tfix.textContent=m.fix||''}})}
  }catch(err){tsum.textContent='The test couldn\\u2019t run. Reload the page and try again.'}
  again.disabled=false}
document.querySelectorAll('[data-test]').forEach(function(b){b.addEventListener('click',function(){td.showModal();runTest()})});
again.addEventListener('click',runTest);td.querySelector('[data-close]').addEventListener('click',function(){td.close()});
if(new URLSearchParams(location.search).get('test')==='1'){var u=new URL(location.href);u.searchParams.delete('test');history.replaceState(null,'',u);td.showModal();runTest()}
})();</script>`;

export function aiPage(values: Map<string, string>, o: { errors?: string[]; flash?: string | null; pick?: ProviderId } = {}): string {
  const saved = chosen(values);
  const current = o.pick ?? saved ?? "claude-code";
  const done = aiDone(values);
  const cards = OPTIONS.map((x) => `<div class="ai-option${current === x.id ? " is-on" : ""}" data-id="${x.id}">
<label class="ai-head"><input type="radio" name="JH_PROVIDER" value="${x.id}"${current === x.id ? " checked" : ""}>
<span class="ai-name">${esc(x.name)}</span>${saved === x.id ? badge("Connected", "ok") : badge(x.tag, "neutral")}
<span class="ai-line">${esc(x.line)}</span><span class="ai-needs">${esc(x.needs)}</span></label>
<div class="ai-body"><div><div class="ai-inner"${current === x.id ? "" : " inert"}>${STEPS[x.id](values)}</div></div></div></div>`).join("");
  const status = done && saved
    ? `<div class="ai-status"><p><strong>Connected to ${esc(nameOf(saved))}.</strong> Test it any time: kindahired makes three small calls and shows what works.</p><button type="button" class="btn" data-test>${icon("check")}Test connection</button></div>`
    : "";
  const body = `${STYLE}<div class="stack setup">${backToSetup}
<div><h1>Connect your AI</h1><p class="lede">kindahired uses an AI to read job posts, judge how well each role fits you and write your applications. Pick the one you already pay for, or OpenRouter to pay as you go. You can change it here any time.</p></div>
${status}${errorBox(o.errors ?? [])}
<form id="ai-form" method="post" action="/setup/ai" class="stack" autocomplete="off">
<fieldset class="ai-options" style="margin:0;padding:0;border:0"><legend class="sr">Your AI connection</legend>${cards}</fieldset>
<div class="ai-bar"><span class="ai-dirty" aria-live="polite"></span><button id="ai-save" class="btn primary">Save and restart</button></div></form>
<dialog class="dlg" id="dlg-save" aria-labelledby="dlg-save-t"><div class="dlg-body"><h2 class="dlg-title" id="dlg-save-t"></h2><p class="dlg-text muted"></p><p class="dlg-err" role="alert"></p></div>
<div class="dlg-foot"><button type="button" class="btn quiet" data-close>Cancel</button><button type="button" class="btn primary" id="dlg-save-go">Save and restart</button></div></dialog>
${values.get("OPENROUTER_API_KEY") ? `<dialog class="dlg" id="dlg-remove" aria-labelledby="dlg-remove-t"><div class="dlg-body"><h2 class="dlg-title" id="dlg-remove-t">Remove your OpenRouter key?</h2><p class="dlg-text muted"></p><p class="dlg-err" role="alert"></p></div>
<div class="dlg-foot"><button type="button" class="btn quiet" data-close>Cancel</button><button type="button" class="btn danger-solid" id="dlg-remove-go">${icon("trash")}Remove key</button></div></dialog>` : ""}
<dialog class="dlg" id="dlg-test" aria-labelledby="dlg-test-t"><div class="dlg-body"><h2 id="dlg-test-t">Testing ${esc(saved ? nameOf(saved) : "your connection")}</h2><p class="dlg-text muted"></p><ul class="checks"></ul><p class="dlg-fix small"></p></div>
<div class="dlg-foot"><button type="button" class="btn quiet" id="dlg-test-again">Run again</button><button type="button" class="btn primary" data-close>Done</button></div></dialog>
</div>${SCRIPT(bootId()).replace(JSON.stringify("__CURRENT__"), JSON.stringify(saved ?? ""))}`;
  return page("AI connection · kindahired", body, { tab: "setup", flash: o.flash });
}

// ---------- save ----------

export type KeyCheck = { status: "ok"; freeTier: boolean } | { status: "rejected" | "network" | "no-room" };

/** Asks OpenRouter about a key: whether it works, whether the account has credits, and room left on its limit. */
export async function checkOpenRouterKey(key: string): Promise<KeyCheck> {
  try {
    const r = await fetch("https://openrouter.ai/api/v1/key", { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) });
    if (r.status === 401 || r.status === 403) return { status: "rejected" };
    if (!r.ok) return { status: "network" };
    const d = ((await r.json().catch(() => ({}))) as { data?: { limit_remaining?: unknown; is_free_tier?: unknown } }).data ?? {};
    if (typeof d.limit_remaining === "number" && d.limit_remaining <= 0) return { status: "no-room" };
    return { status: "ok", freeTier: d.is_free_tier === true };
  } catch {
    return { status: "network" };
  }
}

const NO_ROOM = "This key's credit limit is used up (a $0 limit counts), so OpenRouter refuses every request with it, free models included. On OpenRouter's API keys page, edit the key and raise or remove its limit, then save again.";

/** Works out the changes from the form. Messages never quote the key. */
export async function aiChanges(form: URLSearchParams, current: Map<string, string>): Promise<{ changes: Record<string, string | null>; errors: string[]; pick?: ProviderId; warning?: string }> {
  const errors: string[] = [];
  const pick = (form.get("JH_PROVIDER") ?? "").trim() as ProviderId;
  if (!(PROVIDER_IDS as readonly string[]).includes(pick)) return { changes: {}, errors: ["Pick one of the three connections."] };
  const raw = (form.get("OPENROUTER_API_KEY") ?? "").trim();
  const remove = form.get("OPENROUTER_API_KEY__remove") === "1";
  const changes: Record<string, string | null> = {};
  let warning: string | undefined;
  // A key to check: the new one, or the saved one when OpenRouter is the pick (its limit or credit may have changed).
  let toCheck: string | undefined;
  if (raw && remove) errors.push("OpenRouter key: either replace it or remove it, not both.");
  else if (raw && !KEY_FORMAT.test(raw)) errors.push("That doesn't look like an OpenRouter key. Keys start with sk-or-v1-. Copy it again from the API keys page.");
  else if (raw) { toCheck = raw; changes.OPENROUTER_API_KEY = raw; }
  else if (remove && current.get("OPENROUTER_API_KEY")) { changes.OPENROUTER_API_KEY = null; changes.OPENROUTER_FREE_ONLY = null; }
  else if (pick === "openrouter") toCheck = current.get("OPENROUTER_API_KEY");
  const keyAfter = Object.hasOwn(changes, "OPENROUTER_API_KEY") ? changes.OPENROUTER_API_KEY : current.get("OPENROUTER_API_KEY");
  // Removing the key on purpose disconnects OpenRouter: work waits until a new key or connection.
  if (!errors.length && pick === "openrouter" && !keyAfter && !remove && !process.env.OPENROUTER_API_KEY) {
    errors.push("OpenRouter needs your key. Follow the steps under OpenRouter and paste it in.");
  }
  if (!errors.length && toCheck) {
    const check = await checkOpenRouterKey(toCheck);
    if (check.status === "rejected") errors.push(raw ? "OpenRouter didn't accept that key. Check you copied all of it, or create a new one on the API keys page." : "OpenRouter no longer accepts the saved key. Paste a new one from the API keys page.");
    else if (check.status === "no-room") errors.push(NO_ROOM);
    else if (check.status === "network") warning = "Saved, but OpenRouter couldn't be reached to check the key. If steps pause, check the key here.";
    else if (check.status === "ok") {
      const free = check.freeTier ? "1" : undefined;
      if ((current.get("OPENROUTER_FREE_ONLY") || undefined) !== free) changes.OPENROUTER_FREE_ONLY = free ?? null;
      if (check.freeTier) warning = "Saved. Your OpenRouter account has no credits yet, so kindahired uses free models only.";
    }
  }
  if (errors.length) return { changes: {}, errors, pick };
  if (current.get("JH_PROVIDER") !== pick) changes.JH_PROVIDER = pick;
  return { changes, errors, pick, warning };
}

/** Runs the connection check and streams each result as one line of JSON. */
async function streamTest(res: http.ServerResponse): Promise<void> {
  res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" });
  const p = mainProvider();
  const ok = await checkConnection(() => {}, (step: CheckStep) => { res.write(JSON.stringify({ step }) + "\n"); });
  res.end(JSON.stringify({ done: true, ok, label: p.label, fix: ok ? "" : FIX[p.id] }) + "\n");
}

/** Handles /setup/ai and /setup/ai/test. Returns false for any other path. */
export async function setupAiRoute(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
  if (!hubMode()) return false;
  if (url.pathname === "/setup/ai/test" && req.method === "POST") {
    if (!sameOrigin(req)) { refuseCrossOrigin(res); return true; }
    await streamTest(res);
    return true;
  }
  if (url.pathname !== "/setup/ai") return false;
  if (req.method === "GET") {
    sendHtml(res, 200, aiPage(envValues(readEnv()), { flash: url.searchParams.get("flash") }));
    return true;
  }
  if (req.method !== "POST") return false;
  if (!sameOrigin(req)) { refuseCrossOrigin(res); return true; }
  const inline = req.headers["x-inline"] === "1";
  const reply = (status: number, value: object) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(value)); };
  const text = readEnv();
  const current = envValues(text);
  const form = await readForm(req, 16 * 1024);
  if (!form) {
    if (inline) return reply(413, { ok: false, errors: ["That form was too large."] }), true;
    sendHtml(res, 413, aiPage(current, { errors: ["That form was too large."] }));
    return true;
  }
  const { changes, errors, pick, warning } = await aiChanges(form, current);
  if (errors.length) {
    if (inline) return reply(400, { ok: false, errors }), true;
    sendHtml(res, 400, aiPage(current, { errors, pick }));
    return true;
  }
  if (!Object.keys(changes).length) {
    if (inline) return reply(200, { ok: true, restarting: false, message: warning ?? "Nothing changed." }), true;
    res.writeHead(303, { location: "/setup/ai?flash=" + encodeURIComponent("Nothing changed."), "cache-control": "no-store" });
    res.end();
    return true;
  }
  writeEnv(updateEnvText(text, changes));
  // Names only: values never reach the log.
  console.log(`AI connection saved (${Object.keys(changes).join(", ")}). Restarting the engine.`);
  restartAfter(res);
  if (inline) return reply(200, { ok: true, restarting: true, provider: pick, message: warning ?? "Saved." }), true;
  sendHtml(res, 200, restartingPage("/setup/ai?test=1&flash=" + encodeURIComponent(warning ?? "Saved.")));
  return true;
}
