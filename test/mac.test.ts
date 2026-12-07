import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs, { existsSync, mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { macInstall, macLayout, macUninstall, plistFor, watchdogScript, type MacLayout } from "../src/hub/mac.ts";
import { savePeople } from "../src/hub/people.ts";

function setup() {
  const root = mkdtempSync(path.join(os.tmpdir(), "kh-mac-"));
  const layout: MacLayout = { app: `${root}/app`, hub: `${root}/hub`, people: `${root}/people`, logs: `${root}/logs`, agents: `${root}/agents`, node: `${root}/bin/node` };
  process.env.JH_HUB_DIR = layout.hub;
  savePeople([{ id: "sam", email: "s@x.io", port: 4401, relaySecret: "a", workerToken: "b", chatId: null }], layout.hub);
  return layout;
}

// Background services can't reach an external drive through a shell, so the dedicated node runs directly.
test("gateway runs the dedicated node directly, with gateway.env loaded by node", () => {
  const l = setup();
  const p = plistFor(l, "gateway");
  assert.equal(p.label, "dev.kindahired.gateway");
  const args = [...p.xml.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1]);
  const i = args.indexOf(l.node);
  assert.ok(i > 0, "node is the program");
  assert.equal(args[i + 1], `--env-file-if-exists=${l.hub}/gateway.env`);
  assert.doesNotMatch(p.xml, /\/bin\/sh|caffeinate|WorkingDirectory/);
  assert.match(p.xml, /src\/hub\/gateway\.ts/);
  assert.match(p.xml, /<key>KeepAlive<\/key><true\/>/);
});

test("engine runs in hub mode with its own data folder", () => {
  const x = plistFor(setup(), { person: "sam" }).xml;
  assert.match(x, /<key>JH_HUB<\/key><string>1<\/string>/);
  assert.match(x, /<key>JH_DATA_DIR<\/key><string>[^<]*people\/sam<\/string>/);
  assert.match(x, /src\/daemon\.ts/);
});

test("staying awake is its own service, and the plists are valid", () => {
  const l = setup();
  assert.match(plistFor(l, "awake").xml, /\/usr\/bin\/caffeinate<\/string>\s*<string>-ims/);
  const out = macInstall([], l).join("\n");
  for (const n of ["awake", "gateway", "router", "engine.sam", "watchdog"]) {
    const file = path.join(l.agents, `dev.kindahired.${n}.plist`);
    assert.ok(existsSync(file));
    assert.match(out, new RegExp(`launchctl bootstrap gui/\\$\\(id -u\\) .*dev\\.kindahired\\.${n}\\.plist`));
    if (process.platform === "darwin") execFileSync("plutil", ["-lint", file]);
  }
  assert.match(readFileSync(path.join(l.agents, "dev.kindahired.router.plist"), "utf8"), /router\.env/);
  assert.match(out, /Full Disk Access/);
  assert.match(macUninstall(["--person", "sam"], l).join("\n"), /bootout gui\/\$\(id -u\)\/dev\.kindahired\.engine\.sam/);
});

// A drive that drops and remounts leaves services spinning with their port open, which KeepAlive can't see.
test("the watchdog runs every minute and restarts only a service that times out", () => {
  const l = setup();
  const x = plistFor(l, "watchdog").xml;
  assert.match(x, /<key>StartInterval<\/key><integer>60<\/integer>/);
  assert.doesNotMatch(x, /KeepAlive/);
  assert.match(x, /<string>\/bin\/sh<\/string>\s*<string>-c<\/string>/);
  for (const [label, url] of [["gateway", ":8080/healthz"], ["router", ":8090/healthz"], ["engine.sam", ":4401/"]])
    assert.match(x, new RegExp(`check dev\\.kindahired\\.${label.replace(".", "\\.")} http://127\\.0\\.0\\.1${url}`));
  assert.match(x, /\$\? -eq 28/);
  assert.match(x, /launchctl kickstart -k/);
  assert.match(x, /pkill -P 1 -f/);
  assert.doesNotMatch(x, /\[ -d /, "never touches the drive");
});

test("the watchdog reloads a service launchd gave up on, and leaves a refused one that's starting alone", () => {
  const l = setup();
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "jh-wd-"));
  const calls = path.join(bin, "calls");
  // launchctl: the router is stuck in "spawn failed" (the drive wasn't mounted at login); the rest are fine.
  fs.writeFileSync(path.join(bin, "launchctl"), `#!/bin/sh
case "$1" in
  print) case "$2" in *dev.kindahired.router) echo "  job state = spawn failed";; *) echo "  state = running";; esac;;
  *) echo "$@" >> ${JSON.stringify(calls)};;
esac`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "curl"), "#!/bin/sh\nexit 7\n", { mode: 0o755 }); // connection refused
  fs.writeFileSync(path.join(bin, "pkill"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const script = watchdogScript(l);
  execFileSync("/bin/sh", ["-c", script], { env: { PATH: `${bin}:/usr/bin:/bin` } });
  const ran = fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").trim().split("\n") : [];
  // Unloaded and loaded again from its plist; never kickstarted, which hangs on a parked job.
  assert.deepEqual(ran.map((c) => c.replace(/\d+/, "N")), [
    "bootout gui/N/dev.kindahired.router",
    `bootstrap gui/N ${l.agents}/dev.kindahired.router.plist`,
  ]);
  fs.rmSync(bin, { recursive: true, force: true });
});

test("the watchdog also reloads jobs parked with exit 78, the tunnel included, but not running ones", () => {
  const l = setup();
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "jh-wd-"));
  const calls = path.join(bin, "calls");
  fs.mkdirSync(l.agents, { recursive: true });
  fs.writeFileSync(path.join(l.agents, "dev.kindahired.cloudflared.plist"), "");
  // As launchctl printed it after a reboot: the router and tunnel waiting with exit 78; the gateway
  // running again with the old 78 still recorded; the engine fine.
  const parked = String.raw`printf '\tstate = spawn scheduled\n\tlast exit code = 78: EX_CONFIG\n\t\tstate = active\n'`;
  fs.writeFileSync(path.join(bin, "launchctl"), `#!/bin/sh
case "$1" in
  print) case "$2" in
    *dev.kindahired.router|*dev.kindahired.cloudflared) ${parked};;
    *dev.kindahired.gateway) printf '\\tstate = running\\n\\tlast exit code = 78: EX_CONFIG\\n';;
    *) printf '\\tstate = running\\n';; esac;;
  *) echo "$@" >> ${JSON.stringify(calls)};;
esac`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "curl"), "#!/bin/sh\nexit 7\n", { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "pkill"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  execFileSync("/bin/sh", ["-c", watchdogScript(l)], { env: { PATH: `${bin}:/usr/bin:/bin` } });
  const ran = fs.readFileSync(calls, "utf8").trim().split("\n").map((c) => c.replace(/\d+/, "N"));
  assert.deepEqual(ran, [
    "bootout gui/N/dev.kindahired.router",
    `bootstrap gui/N ${l.agents}/dev.kindahired.router.plist`,
    "bootout gui/N/dev.kindahired.cloudflared",
    `bootstrap gui/N ${l.agents}/dev.kindahired.cloudflared.plist`,
  ]);
  fs.rmSync(bin, { recursive: true, force: true });
});

test("services run from the pinned hub-live checkout when there is one", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "jh-root-"));
  const prev = { r: process.env.JH_HUB_ROOT, a: process.env.JH_MAC_APP };
  try {
    delete process.env.JH_MAC_APP;
    process.env.JH_HUB_ROOT = root;
    assert.equal(macLayout().app, path.join(root, "app"));
    fs.mkdirSync(path.join(root, "hub-live", "src"), { recursive: true });
    assert.equal(macLayout().app, path.join(root, "hub-live"));
  } finally {
    if (prev.r === undefined) delete process.env.JH_HUB_ROOT; else process.env.JH_HUB_ROOT = prev.r;
    if (prev.a !== undefined) process.env.JH_MAC_APP = prev.a;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
