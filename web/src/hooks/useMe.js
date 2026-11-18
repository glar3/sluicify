import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { switchLocalUser } from "../lib.js";

// Who's signed in. `me` is undefined while loading, then
// { user: null | {...}, signIn: { available }, settingsBounds }.
export function useMe() {
  const [me, setMe] = useState(undefined);
  const reload = useCallback(() => {
    api
      .me()
      .then((data) => {
        switchLocalUser(data.user); // drop another account's offline copies
        setMe(data);
      })
      .catch(() => setMe({ user: null, signIn: { available: [] }, offline: true }));
  }, []);
  useEffect(reload, [reload]);

  // The session is checked by the server, not remembered by the page: refetch when any call says the
  // session ended (401), and when the tab comes back after a while, so a stale avatar cannot linger.
  useEffect(() => {
    let hiddenAt = 0;
    const onVisible = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 60_000) reload();
    };
    window.addEventListener("sluicify:session-ended", reload);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("sluicify:session-ended", reload);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [reload]);
  return { me, reload };
}
