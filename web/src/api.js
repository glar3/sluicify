// fresh: skip the server's cache of recent results and really scan again.
export async function scan(url, { fresh = false } = {}) {
  const res = await fetch("/api/scan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(fresh ? { url, fresh } : { url }),
  });

  const data = await res.json();

  if (!res.ok) {
    const msg = data?.error ?? "Scan failed";
    throw new Error(msg);
  }

  return data;
}
