import { test } from "node:test";
import assert from "node:assert/strict";
import { renderIndex } from "../src/indexHtml.js";

const HTML = `<head>
  <title>Sluicify</title>
  <!--social-->
  <link rel="canonical" href="__PAGE_URL__" />
  <meta property="og:image" content="__ORIGIN__/og.png" />
  <!--/social-->
</head>`;

test("the social block gets the real address", () => {
  const out = renderIndex(HTML, { origin: "https://sluicify.example", path: "/about" });
  assert.match(out, /href="https:\/\/sluicify\.example\/about"/);
  assert.match(out, /content="https:\/\/sluicify\.example\/og\.png"/);
  assert.ok(!out.includes("__") && !out.includes("<!--social"));
  assert.match(renderIndex(HTML, { origin: "https://sluicify.example", path: "/" }), /href="https:\/\/sluicify\.example\/"/);
});

test("a page address with quotes or angle brackets cannot add attributes or markup to the shell", () => {
  const out = renderIndex(HTML, { origin: "https://sluicify.example", path: `/settings/x"onmouseover="alert(1)'<b>&` });
  assert.ok(!out.includes('"onmouseover') && !out.includes("<b>") && !out.includes("'<"), out);
  assert.ok(out.includes('href="https://sluicify.example/settings/x&quot;onmouseover=&quot;alert(1)&#39;&lt;b&gt;&amp;"'), out);
  assert.equal(out.match(/<link /g).length, 1, "still exactly one canonical link");
  assert.match(renderIndex(HTML, { origin: "https://sluicify.example", path: "/about" }), /href="https:\/\/sluicify\.example\/about"/, "ordinary paths are unchanged");
});

test("without an address, or on shared pages, the block is removed", () => {
  for (const out of [renderIndex(HTML, { origin: null }), renderIndex(HTML, { origin: "https://sluicify.example", social: false })]) {
    assert.ok(!out.includes("og:image") && !out.includes("canonical") && !out.includes("__"));
    assert.match(out, /<title>Sluicify<\/title>/);
  }
});
