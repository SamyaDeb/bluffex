// The one public door of the services host. Plain HTTP behind the platform's HTTPS edge.
//   /faucet/… /sponsor/… /progress/… /moments/…  → that service, with the prefix removed
//   /health → the health service      /up → is this host itself running (for the platform)
// It adds the address it saw to X-Forwarded-For, as every proxy should, so a service must
// trust one hop for this proxy and one for each proxy of the platform's edge.
import http from "node:http";

export const PORTS: Record<string, number> = { faucet: 8787, sponsor: 8788, health: 8789, progress: 8790, moments: 8791 };
type Log = (event: string, facts?: Record<string, unknown>) => void;

/** Which service, and the path it sees. Null: not found. */
export function route(url: string): { service: string; path: string } | null {
  const [path, query] = [url.split("?")[0], url.includes("?") ? url.slice(url.indexOf("?")) : ""];
  if (path === "/health") return { service: "health", path: "/health" + query };
  const [, service, ...rest] = path.split("/");
  if (!service || service === "health" || !Object.hasOwn(PORTS, service) || !rest.length || path.includes("..")) return null;
  return { service, path: `/${rest.join("/")}${query}` };
}

export function proxy(port: number, up: () => object, log: Log, o: { host?: string; ports?: Record<string, number>; logHops?: boolean } = {}): http.Server {
  const ports = o.ports ?? PORTS;
  const server = http.createServer((q, r) => {
    const refuse = (status: number, body: object) => void r.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body));
    if (q.url === "/up") return refuse(200, up());
    const to = route(q.url ?? "/");
    if (!to) return refuse(404, { error: "not found" });
    const before = q.headers["x-forwarded-for"], seen = q.socket.remoteAddress ?? "unknown";
    const list = [Array.isArray(before) ? before.join(", ") : before, seen].filter(Boolean).join(", ");
    // For measuring the edge once: only how many entries arrive, never an address.
    if (o.logHops) log("hops", { service: to.service, entries_before_this_proxy: list.split(",").length - 1 });
    const headers: http.OutgoingHttpHeaders = { ...q.headers, host: "127.0.0.1", "x-forwarded-for": list, connection: "close" };
    const out = http.request({ host: "127.0.0.1", port: ports[to.service], method: q.method, path: to.path, headers, timeout: 90_000 }, (a) => {
      r.writeHead(a.statusCode ?? 502, a.headers);
      a.pipe(r);
    });
    out.on("timeout", () => out.destroy(new Error("timeout")));
    out.on("error", () => (r.headersSent ? r.destroy() : refuse(502, { error: "that service is restarting, try again in a moment" })));
    r.on("close", () => out.destroy());
    q.pipe(out);
  });
  server.listen(port, o.host ?? "0.0.0.0", () => log("proxy_listening", { port: (server.address() as { port: number }).port }));
  return server;
}
