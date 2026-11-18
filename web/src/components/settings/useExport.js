import { useRef, useState } from "react";

// Download the account's JSON export. A fetch, not a plain link, so there is a busy state, only
// one request at a time, and an error to show next to the button.
// Returns [{ state: "idle" | "busy" | "done" | "error", text }, start].
export function useExport() {
  const [exp, setExp] = useState({ state: "idle" });
  const running = useRef(false); // a ref, so a second click before the next render is still ignored
  async function start() {
    if (running.current) return;
    running.current = true;
    setExp({ state: "busy" });
    try {
      const res = await fetch("/api/me/export", { credentials: "same-origin" });
      if (res.status === 401) window.dispatchEvent(new Event("sluicify:session-ended")); // the page re-asks who is signed in
      if (!res.ok) throw new Error(res.status === 401 ? "Your session has ended. Sign in again, then try again." : "Sluicify couldn't prepare your data. Try again.");
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement("a"), { href: url, download: "sluicify-account.json" });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExp({ state: "done" });
    } catch (err) {
      setExp({ state: "error", text: err instanceof TypeError ? "Can't reach Sluicify. Check your connection and try again." : err.message });
    } finally {
      running.current = false;
    }
  }
  return [exp, start];
}
