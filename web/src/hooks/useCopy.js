import { useCallback, useEffect, useRef, useState } from "react";

// copy(text, key) -> `copied` equals key for 1.5s, so the button can say "Copied".
export function useCopy() {
  const [copied, setCopied] = useState(null);
  const timer = useRef();

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = useCallback(async (text, key) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(null), 1500);
    } catch {
      // clipboard blocked (insecure context / permissions); nothing to do
    }
  }, []);

  return { copied, copy };
}
