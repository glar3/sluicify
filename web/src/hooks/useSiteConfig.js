import { useEffect, useState } from "react";

// Public settings from the server (contact email); empty until configured.
export function useSiteConfig() {
  const [cfg, setCfg] = useState({});
  useEffect(() => {
    fetch("/api/config")
      .then((r) => (r.ok ? r.json() : {}))
      .then(setCfg)
      .catch(() => {});
  }, []);
  return cfg;
}
