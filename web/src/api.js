export async function scan(url) {
  const res = await fetch("/api/scan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });

  const data = await res.json();

  if (!res.ok) {
    const msg = data?.error ?? "Scan failed";
    throw new Error(msg);
  }

  return data;
}
