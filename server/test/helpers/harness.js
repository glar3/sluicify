import { createServer } from "node:http";
import { openDb } from "../../src/db/db.js";
import { config as baseConfig } from "../../src/config.js";
import { createApp } from "../../src/app.js";
import { createProviders } from "../../src/auth/providers.js";

// An app on a random local port, with its public origin set to that port.
// `clock.now` can be moved by tests. Pass `db` to reuse a database (restart).
export async function startApp({ db = openDb(":memory:"), fake, config = {}, clock = { now: Date.now() }, ...deps } = {}) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.unref(); // a failed test that skips close() mustn't hang the run
  const base = `http://127.0.0.1:${server.address().port}`;
  const cfg = {
    ...baseConfig,
    trustedProxies: [],
    publicUrl: base,
    google: fake ? { clientId: fake.clientId, clientSecret: fake.clientSecret, issuer: fake.issuer } : {},
    github: fake ? { clientId: fake.clientId, clientSecret: fake.clientSecret, baseUrl: fake.issuer, apiUrl: fake.issuer } : {},
    ...config,
  };
  const app = createApp({ db, config: cfg, providers: createProviders(cfg), now: () => clock.now, ...deps });
  server.on("request", app);
  return { base, db, clock, close: () => new Promise((resolve) => server.close(resolve)) };
}

// A browser-ish client: keeps cookies, sends Origin and JSON on writes.
export function client(base) {
  const jar = new Map();
  async function request(path, { method = "GET", body, origin = base, headers = {}, signal } = {}) {
    const res = await fetch(new URL(path, base), {
      method,
      redirect: "manual",
      signal,
      headers: {
        ...(jar.size ? { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } : {}),
        ...(method !== "GET" && origin ? { origin } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const [name, value] = pair.split("=");
      if (/max-age=0|expires=thu, 01 jan 1970/i.test(line) || !value) jar.delete(name);
      else jar.set(name, value);
    }
    return res;
  }
  return { request, jar };
}

// Run a full sign-in through the fake provider; returns the final redirect.
export async function signIn(browser, fake, provider = "google", who = {}, purpose = "login") {
  const start = await browser.request(`/auth/${provider}/start${purpose === "link" ? "?purpose=link" : ""}`);
  const back = fake.approve(start.headers.get("location"), who);
  const done = await browser.request(back.pathname + back.search);
  return done.headers.get("location");
}
