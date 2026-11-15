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
  return { me, reload };
}
