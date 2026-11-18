import { useCallback, useEffect, useRef, useState } from "react";

// copy(text, key) -> `copied` equals key for 1.5s, so the button can say "Copied". Resolves to whether it worked.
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
      return true;
    } catch {
      return false; // clipboard blocked (insecure context / permissions): the caller offers a fallback
    }
  }, []);

  return { copied, copy };
}
