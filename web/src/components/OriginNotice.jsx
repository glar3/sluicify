// Sign-in and share links are built for one address (the server's PUBLIC_URL), and the browser only
// accepts the sign-in cookie and the page's changes from that address. Opened anywhere else (say
// localhost while the server is set up for a tunnel), sign-in lands on the wrong site and changes
// are refused. This says so, plainly, instead of failing with a provider error.
export function originMismatch(signIn) {
  const origin = signIn?.origin;
  return origin && origin !== window.location.origin ? origin : null;
}

export function OriginNotice({ signIn }) {
  const origin = originMismatch(signIn);
  if (!origin) return null;
  return (
    <p role="status" className="mb-4 rounded-lg border border-border bg-raised p-3 text-sm text-ink">
      This copy of Sluicify is set up for <span className="font-mono">{origin}</span>, but you opened it at <span className="font-mono">{window.location.origin}</span>. Sign-in and sharing only work at the first address, so changes here may be refused.{" "}
      <a href={`${origin}${window.location.pathname}`} className="text-accent underline underline-offset-2 hover:text-accent-hover">
        Open it there
      </a>
    </p>
  );
}
