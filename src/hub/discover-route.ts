import type http from "node:http";
import type { DatabaseSync } from "node:sqlite";
import { discoverFor } from "./board-index.ts";
import { loadPeople, pick } from "./people.ts";

/**
 * GET /engine/discover?role=…&role=…: the shared list of open roles (board-index.ts) matched to one
 * person's target roles, grouped by company, for that person's engine. The engine signs the call
 * with its worker token. Engines run on this machine and call the router directly; the gateway
 * never proxies /engine here, so a forwarded request came from outside and is refused.
 *
 * Plain title matching, no AI. The answer holds only the shared list, nothing about the person.
 */
export function discoverRoute(db: DatabaseSync, dir: string) {
  return (req: http.IncomingMessage, res: http.ServerResponse, url: URL): void => {
    const reply = (status: number, body: object) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    if (req.headers["x-forwarded-for"] || req.headers["cf-connecting-ip"]) return reply(403, { error: "forbidden" });
    if (req.method !== "GET") return reply(405, { error: "method" });
    const token = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ""))?.[1];
    const person = token ? pick.workerToken(loadPeople(dir), token) : undefined;
    if (!person) return reply(401, { error: "unauthorized" });
    const roles = url.searchParams.getAll("role");
    reply(200, discoverFor(db, roles, { companies: Math.min(Math.max(Number(url.searchParams.get("limit")) || 30, 1), 60) }));
  };
}
