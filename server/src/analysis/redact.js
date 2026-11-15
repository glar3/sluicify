// What a scan may keep about each request. Applied before anything is sent
// to the browser or saved. Public share links get a much smaller copy
// (analysis/publicSnapshot.js).

// Request headers worth seeing (and enough for "Copy as cURL"). Everything
// else is dropped rather than guessed at: cookies, authorization, API keys
// and custom auth headers all fall out by not being here.
const KEPT_HEADERS = new Set([
  "accept",
  "accept-language",
  "content-type",
  "origin",
  "range",
  "referer",
  "sec-fetch-dest",
  "sec-fetch-mode",
  "sec-fetch-site",
  "user-agent",
]);

// Query parameters whose values are secrets often enough to always hide.
const SENSITIVE_PARAMS = new RegExp(
  "^(" +
    [
      "token",
      "access_token",
      "id_token",
      "refresh_token",
      "auth",
      "auth_token",
      "authorization",
      "code",
      "state",
      "nonce",
      "otp",
      "jwt",
      "key",
      "api_key",
      "apikey",
      "client_secret",
      "secret",
      "password",
      "passwd",
      "pwd",
      "session",
      "session_id",
      "sessionid",
      "sid",
      "sig",
      "signature",
      "hmac",
      "ticket",
      "credential",
      "x-amz-signature",
      "x-amz-credential",
      "x-amz-security-token",
      "x-goog-signature",
      "x-goog-credential",
      "policy",
      "key-pair-id",
    ].join("|") +
    ")$",
  "i",
);

export function redactHeaders(headers = {}) {
  const kept = {};
  for (const [header, value] of Object.entries(headers)) {
    const name = header.toLowerCase();
    if (!KEPT_HEADERS.has(name) || typeof value !== "string") continue;
    kept[name] = name === "referer" ? redactUrl(value) : value.slice(0, 1000);
  }
  return kept;
}

// Hide sensitive query values, and drop the #fragment entirely: it never
// reaches the server and often holds tokens (#access_token=…).
export function redactUrl(raw) {
  try {
    const url = new URL(raw);
    for (const param of [...url.searchParams.keys()]) {
      if (SENSITIVE_PARAMS.test(param)) url.searchParams.set(param, "[redacted]");
    }
    url.hash = "";
    return url.toString();
  } catch {
    return String(raw).slice(0, 100);
  }
}
