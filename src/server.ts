// Run the self-hosted Worker (selfhost.ts) as a plain HTTP server on Bun, e.g. in a container on
// your own cluster. The Worker code is unchanged: this file only supplies what Cloudflare would.
//   env  ← environment variables
//   ctx  ← waitUntil tracks background work so SIGTERM can finish it before exiting

import worker, { OPTIONAL, REQUIRED, type SelfHostEnv } from "./selfhost.ts";

// Minimal declarations so this file typechecks next to the Workers types.
declare const Bun: {
  serve(options: { port: number; fetch(req: Request): Response | Promise<Response> }): { stop(): void };
};
declare const process: {
  env: Record<string, string | undefined>;
  on(signal: string, handler: () => void): void;
  exit(code: number): never;
};

const env = Object.fromEntries(
  [...REQUIRED, ...OPTIONAL].map((k) => [k, process.env[k] ?? ""]),
) as unknown as SelfHostEnv;
const missing = REQUIRED.filter((k) => !env[k]);
if (missing.length) {
  console.error(`Missing environment variables: ${missing.join(", ")}`);
  process.exit(1);
}

const pending = new Set<Promise<unknown>>();
const ctx = {
  waitUntil(promise: Promise<unknown>) {
    const tracked = promise
      .catch((err) => console.error("background task failed", String(err)))
      .finally(() => pending.delete(tracked));
    pending.add(tracked);
  },
  passThroughOnException() {},
  props: {},
} as unknown as ExecutionContext;

const port = Number(process.env.PORT ?? 8080);
const server = Bun.serve({ port, fetch: (req) => worker.fetch(req, env, ctx) });
console.log(`notion-intervals-sync listening on :${port}`);

// Kubernetes sends SIGTERM on rollout: stop taking requests, let in-flight syncs finish (max 20 s).
process.on("SIGTERM", async () => {
  server.stop();
  const timeout = new Promise((resolve) => setTimeout(resolve, 20_000));
  await Promise.race([Promise.allSettled([...pending]), timeout]);
  process.exit(0);
});
