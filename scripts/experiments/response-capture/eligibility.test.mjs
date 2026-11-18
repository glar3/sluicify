// V0 EXPERIMENT ONLY. Pure table test of the candidate eligibility rule (no browser): node --test scripts/experiments/response-capture
import test from "node:test";
import assert from "node:assert/strict";
import { ineligibleReason } from "./capture.mjs";

const ok = { method: "GET", type: "Script", status: 200, mime: "application/javascript", reqHeaders: { accept: "*/*" }, resHeaders: { "content-type": "application/javascript" } };
const cases = [
  ["eligible script", ok, null],
  ["eligible text/javascript", { ...ok, mime: "text/javascript" }, null],
  ["eligible stylesheet", { ...ok, type: "Stylesheet", mime: "text/css" }, null],
  ["POST", { ...ok, method: "POST" }, "not-get"],
  ["HEAD", { ...ok, method: "HEAD" }, "not-get"],
  ["html document", { ...ok, type: "Document", mime: "text/html" }, "not-script-or-stylesheet"],
  ["json fetch", { ...ok, type: "Fetch", mime: "application/json" }, "not-script-or-stylesheet"],
  ["image", { ...ok, type: "Image", mime: "image/png" }, "not-script-or-stylesheet"],
  ["xhr", { ...ok, type: "XHR" }, "not-script-or-stylesheet"],
  ["206 partial", { ...ok, status: 206 }, "status-not-200"],
  ["404", { ...ok, status: 404 }, "status-not-200"],
  ["304", { ...ok, status: 304 }, "status-not-200"],
  ["script with a css mime", { ...ok, mime: "text/css" }, "mime-not-js-css"],
  ["script with a json mime", { ...ok, mime: "application/json" }, "mime-not-js-css"],
  ["stylesheet with a js mime", { ...ok, type: "Stylesheet", mime: "application/javascript" }, "mime-not-js-css"],
  ["authorization request header", { ...ok, reqHeaders: { authorization: "Bearer FAKE" } }, "credentials-request"],
  ["proxy-authorization request header", { ...ok, reqHeaders: { "proxy-authorization": "Basic FAKE" } }, "credentials-request"],
  ["cookie request header", { ...ok, reqHeaders: { cookie: "sid=FAKE" } }, "credentials-request"],
  ["set-cookie response header", { ...ok, resHeaders: { "set-cookie": "a=FAKE" } }, "set-cookie"],
  ["www-authenticate response header", { ...ok, resHeaders: { "www-authenticate": "Basic" } }, "credentials-response"],
  ["cache-control: no-store", { ...ok, resHeaders: { "cache-control": "no-store" } }, "cache-private-or-no-store"],
  ["cache-control: private", { ...ok, resHeaders: { "cache-control": "private, max-age=60" } }, "cache-private-or-no-store"],
  ["cache-control: public is fine", { ...ok, resHeaders: { "cache-control": "public, max-age=60" } }, null],
  ["cache-control: no-cache is not no-store", { ...ok, resHeaders: { "cache-control": "no-cache" } }, null],
  ["charset iso-8859-1 declared", { ...ok, resHeaders: { "content-type": "application/javascript; charset=iso-8859-1" } }, "non-utf8-charset-declared"],
  ["charset utf-8 declared is fine", { ...ok, resHeaders: { "content-type": "application/javascript; charset=UTF-8" } }, null],
  ["charset utf-16 declared", { ...ok, resHeaders: { "content-type": "text/css;charset=utf-16" } }, "non-utf8-charset-declared"],
  ["missing request extra info fails closed", { ...ok, reqHeaders: null }, "headers-incomplete"],
  ["missing response extra info fails closed", { ...ok, resHeaders: null }, "headers-incomplete"],
];
for (const [name, rec, want] of cases) test(name, () => assert.equal(ineligibleReason(rec), want));
