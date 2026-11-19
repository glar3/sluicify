// Stands in for Playwright: returns a fixed capture and counts calls.
// A tiny but valid JPEG header, so it passes the screenshot check.
export const JPEG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]).toString("base64")}`;

// bodies: (targetUrl) => response-text bodies to hand back when the scan asks for capture (the validated shape the real
// scanner client returns). The scanner client's answer always carries bodies and bodiesStatus, so does this one.
export function fakeScanner({ delayMs = 0, screenshot = JPEG, bodies, status, entries } = {}) {
  const scanner = async (targetUrl, opts = {}) => {
    scanner.calls++;
    scanner.lastOpts = opts;
    scanner.allOpts.push(opts);
    if (delayMs || scanner.delay) await new Promise((r) => setTimeout(r, delayMs || scanner.delay));
    const kept = opts.capture === true && bodies ? bodies(targetUrl) : [];
    return {
      bodies: kept,
      bodiesStatus: opts.capture === true ? (status ? status(targetUrl) : { state: "captured", reason: null, skipped: {}, requests: [] }) : { state: "off", reason: "not-requested", skipped: {}, requests: [] },
      finalUrl: targetUrl.href,
      screenshot,
      cookies: [{ name: "sid", value: "SECRET-COOKIE-VALUE", domain: ".tracker.example", path: "/", expires: -1 }],
      entries: entries ? entries(targetUrl) : [
        {
          url: `${targetUrl.origin}/api/me?token=SECRET-TOKEN&page=2#access_token=SECRET-FRAGMENT`,
          method: "GET",
          type: "fetch",
          status: 200,
          contentType: "application/json; charset=utf-8",
          size: 120,
          error: null,
          blocked: false,
          headers: {
            cookie: "sid=SECRET-COOKIE-VALUE",
            authorization: "Bearer SECRET-BEARER",
            "x-custom-auth": "SECRET-CUSTOM",
            accept: "application/json",
            referer: `${targetUrl.origin}/?session=SECRET-SESSION`,
          },
        },
        {
          url: "https://cdn.example/images/2f9a7c3e1b4d6f80a1c2e3d4/photo.jpg?X-Amz-Signature=SECRET-SIG",
          method: "GET",
          type: "image",
          status: 200,
          contentType: "image/jpeg",
          size: 5000,
          error: null,
          blocked: false,
          headers: { accept: "image/*" },
        },
      ],
    };
  };
  scanner.calls = 0;
  scanner.allOpts = [];
  return scanner;
}
