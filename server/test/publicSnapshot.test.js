import { test } from "node:test";
import assert from "node:assert/strict";
import { publicSnapshot, publicUrl } from "../src/analysis/publicSnapshot.js";

test("public URLs keep scheme, host and path; drop query and fragment; hide secret-looking parts", () => {
  const cases = [
    ["https://ex.com/a/b?x=1#y", { url: "https://ex.com/a/b", query: true }],
    ["https://ex.com/reset/9f86d081884c7d659a2feaa0c55ad015", { url: "https://ex.com/reset/:redacted", query: false }],
    ["https://ex.com/doc/123e4567-e89b-12d3-a456-426614174000/view", { url: "https://ex.com/doc/:redacted/view", query: false }],
    ["https://ex.com/t/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln", { url: "https://ex.com/t/:redacted", query: false }],
    ["https://ex.com/u/bob@example.com", { url: "https://ex.com/u/:redacted", query: false }],
    ["https://ex.com/u/bob%40example.com", { url: "https://ex.com/u/:redacted", query: false }],
    ["https://ex.com/s/AbC123dEf456GhI789jKl0", { url: "https://ex.com/s/:redacted", query: false }],
    ["https://ex.com/bad/%E0%A4%A", { url: "https://ex.com/bad/:redacted", query: false }],
    ["https://user:pw@ex.com:8443/x", { url: "https://ex.com:8443/x", query: false }],
    ["https://a1b2c3d4e5f6a7b8c9d0e1f2.tunnel.example/", { url: "https://redacted.tunnel.example/", query: false }],
    ["data:image/png;base64,AAAA", { url: "data:", query: false }],
  ];
  for (const [raw, expected] of cases) assert.deepEqual(publicUrl(raw), expected, raw);

  // Ordinary paths stay readable.
  for (const raw of ["https://ex.com/static/js/main.chunk.js", "https://ex.com/images/logo-2024.png", "https://www.youtube.com/watch"]) {
    assert.equal(publicUrl(raw).url, raw);
  }
  for (const raw of ["javascript:alert(1)", "file:///etc/passwd", "not a url", "vbscript:x"]) {
    assert.equal(publicUrl(raw), null, raw);
  }
});

test("the public snapshot copies only allowed fields and neutralises odd values", () => {
  const saved = {
    url: "https://ex.com/?session=x",
    finalUrl: "https://www.ex.com/home?y=1",
    report: { grade: "B", label: "Fine", score: 81, counts: { trackers: 1 }, reasons: [], breakdown: [], trackers: ["Ads Co"], consent: { tool: null } },
    cookies: [
      { name: "sid", domain: "ex.com", thirdParty: false },
      { name: "uid", domain: "ads.example", thirdParty: true },
    ],
    groups: {
      api: [
        {
          url: "https://ex.com/api?token=[redacted]",
          method: "<script>",
          type: "fetch",
          status: 200,
          contentType: "application/json; charset=utf-8",
          size: 10,
          headers: { accept: "*/*", referer: "https://ex.com/" },
          error: "net::ERR_ABORTED at https://ex.com/private",
          internalNote: "never shared",
        },
        { url: "javascript:alert(1)", method: "GET", type: "fetch" },
      ],
      notAGroup: [{ url: "https://ex.com/x" }],
    },
  };
  const out = publicSnapshot(saved, { capturedAt: 1 });
  assert.equal(out.total, 1, "the javascript: row and the unknown group are left out");
  const [r] = out.requests;
  assert.deepEqual(Object.keys(r).sort(), [
    "blocked", "cloaked", "failed", "group", "headers", "method", "mime", "params", "query", "size", "status", "thirdParty", "tracker", "trackerCategory", "type", "url",
  ]);
  assert.equal(r.method, "GET");
  assert.equal(r.mime, "application/json");
  assert.equal(r.failed, "net::ERR_ABORTED");
  assert.deepEqual(r.params, ["token"], "parameter names, never values");
  assert.deepEqual(r.headers, { accept: "*/*" }, "only the harmless headers");
  assert.deepEqual(out.url, { url: "https://ex.com/", query: true });
  assert.equal(out.finalHost, "www.ex.com");
  assert.deepEqual(out.cookies, { total: 2, thirdParty: 1, domains: ["ads.example"] });
  const json = JSON.stringify(out);
  for (const leak of ["sid", "uid", "referer", "[redacted]", "never shared", "private", "<script>"]) assert.ok(!json.includes(leak), leak);
});
