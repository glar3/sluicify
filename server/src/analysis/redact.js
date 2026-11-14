const SENSITIVE_HEADERS = new Set([
  "cookie",
  "set-cookie",
  "authorization",
  "proxy-authorization",
  "x-api-key",
  "x-auth-token",
  "x-csrf-token",
]);

const SENSITIVE_PARAMS =
  /^(token|access_token|id_token|key|api_key|apikey|auth|sig|signature|session|sid|password|secret)$/i;

export function redactHeaders(headers = {}) {
  const leaveOut = {};
  for (const [header, data] of Object.entries(headers)) {
    const name = header.toLowerCase();
    leaveOut[header] = SENSITIVE_HEADERS.has(name)
      ? "[redacted]"
      : name === "referer"
        ? redactUrl(data)
        : data;
  }
  return leaveOut;
}

export function redactUrl(raw) {
  try {
    const url = new URL(raw);
    for (const param of [...url.searchParams.keys()]) {
      if (SENSITIVE_PARAMS.test(param))
        url.searchParams.set(param, "[redacted]");
    }
    return url.toString();
  } catch {
    return raw;
  }
}
