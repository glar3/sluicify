// Synthetic fixture content for the response-capture tests, the UI end-to-end test and the local demo. Everything here is
// invented: the "secrets" are FAKE, the host is a reserved .test name, and the text contains markup on purpose so that
// "captured text never renders or runs" has something hostile to prove it against.

export const HOST = "fx.test";
export const SECRETS = {
  apiKey: "hunter2hunter2-FAKE",
  aws: "AKIAFAKEFAKEFAKE1234",
  email: "fake.person@fixture.test",
  jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlLXVzZXIifQ.c2lnbmF0dXJlLWZha2U",
};

const filler = Array.from({ length: 40 }, (_, i) => `function helper${i}(value) { return value + ${i}; } // line ${i + 12}`).join("\n");

// version: "A" is what the page served when it was scanned; "B" is what it serves later (the demo changes it AFTER the
// scan to show that the saved text does not change and nothing is fetched again).
export const appJs = (version) => `// app.js, version ${version}
const config = { apiKey: "${SECRETS.apiKey}", region: "eu-west-1" };
const awsKey = "${SECRETS.aws}";
const owner = "${SECRETS.email}";
const token = "${SECRETS.jwt}";
window.__version = "${version}";
/* </script><script>window.pwned = "script"</script> */
const note = "<img src=x onerror=window.pwned='img'>";
function greet(name) { return "hello " + name; }
${filler}
`;

export const styleCss = (version) => `/* style.css, version ${version} */
body { background: url("javascript:window.pwned='css'"); color: #123; }
.banner::after { content: "<style>body{display:none}</style>"; }
`;

export const fixtureEntries = (target) => {
  const base = { method: "GET", error: null, blocked: false, headers: { accept: "*/*" } };
  return [
    { ...base, url: target.href, type: "document", status: 200, contentType: "text/html", size: 900 },
    { ...base, url: `https://${HOST}/app.js`, type: "script", status: 200, contentType: "application/javascript", size: 4000 },
    { ...base, url: `https://${HOST}/style.css`, type: "stylesheet", status: 200, contentType: "text/css", size: 300 },
    { ...base, url: `https://${HOST}/cookie.js`, type: "script", status: 200, contentType: "application/javascript", size: 90 },
    { ...base, url: `https://${HOST}/logo.png`, type: "image", status: 200, contentType: "image/png", size: 5000 },
  ];
};

const body = (url, text, type, mime) => ({ url, type, mime, bytes: Buffer.byteLength(text), text });
export const fixtureBodies = (version) => [
  body(`https://${HOST}/app.js`, appJs(version), "script", "application/javascript"),
  body(`https://${HOST}/style.css`, styleCss(version), "stylesheet", "text/css"),
];

// What the scanner reports besides the bodies: the cookie-setting script was seen and skipped.
export const fixtureStatus = () => ({
  state: "captured",
  reason: null,
  skipped: { "set-cookie": 1 },
  requests: [{ url: `https://${HOST}/cookie.js`, reason: "set-cookie" }],
});
