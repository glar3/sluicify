// Every call to our own server. Writes always send JSON: the server refuses
// signed-in changes that aren't JSON from this origin (CSRF protection).
async function call(method, path, body, signal) {
  const init = { method, credentials: "same-origin", signal };
  if (body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch (err) {
    if (err.name === "AbortError") throw err; // we cancelled it ourselves
    throw Object.assign(new Error("Can't reach Sluicify. Check your connection."), { offline: true });
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  // 401 means the session itself is gone (not the 403 "sign in again recently" of a sensitive change):
  // tell the page, which re-asks the server who is signed in instead of trusting what it cached.
  if (res.status === 401) window.dispatchEvent(new Event("sluicify:session-ended"));
  if (!res.ok) {
    const fallback = res.status >= 500 ? "Something went wrong on our side." : "That didn't work.";
    throw Object.assign(new Error(data?.error ?? fallback), { status: res.status, data });
  }
  return data;
}

const id = (v) => encodeURIComponent(v);

export const api = {
  me: () => call("GET", "/api/me"),
  scan: (url, { rescan = false, signal } = {}) => call("POST", "/api/scan", rescan ? { url, rescan } : { url }, signal),
  scans: () => call("GET", "/api/scans"),
  getScan: (scanId) => call("GET", `/api/scans/${id(scanId)}`),
  deleteScan: (scanId) => call("DELETE", `/api/scans/${id(scanId)}`, {}),
  clearScans: () => call("DELETE", "/api/scans", { confirm: "clear" }),
  sharePreview: (scanId, opts) => call("POST", `/api/scans/${id(scanId)}/share-preview`, opts),
  createShare: (scanId, opts) => call("POST", `/api/scans/${id(scanId)}/shares`, opts),
  shares: () => call("GET", "/api/shares"),
  shortenShare: (shareId, expiresAt) => call("PATCH", `/api/shares/${id(shareId)}`, { expiresAt }),
  revokeShare: (shareId) => call("POST", `/api/shares/${id(shareId)}/revoke`, {}),
  deleteShare: (shareId) => call("DELETE", `/api/shares/${id(shareId)}`, {}),
  viewShare: (shareId) => call("POST", "/api/shared", { id: shareId }),
  updateSettings: (patch) => call("PATCH", "/api/me/settings", patch),
  updateProfile: (displayName) => call("PATCH", "/api/me/profile", { displayName }),
  updatePrefs: (patch) => call("PATCH", "/api/me/prefs", patch),
  saveOnboarding: (body) => call("PUT", "/api/me/onboarding", body),
  unlink: (provider) => call("DELETE", `/api/me/identities/${id(provider)}`, {}),
  logout: () => call("POST", "/auth/logout", {}),
  logoutAll: () => call("POST", "/auth/logout-all", {}),
  // { scans, liveShares, signIns, sessions, recoveryDays, recentSignIn }
  deletePreview: () => call("GET", "/api/me/delete-preview"),
  // Needs a sign-in in the last 10 minutes, else 403 with data.reauth = true.
  deleteAccount: ({ recoverable = false } = {}) => call("DELETE", "/api/me", { confirm: "delete", recoverable }),
};

// Sign in again (to confirm it's you), then come back to `then`, one of our own pages.
export const reauthUrl = (provider, then = "/settings/delete") =>
  `/auth/${encodeURIComponent(provider)}/start?then=${encodeURIComponent(then)}`;
