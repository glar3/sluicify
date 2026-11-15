// A desk window: a title bar (tiny Curious, title, optional right side) and a body.
export function MiniFace({ className = "size-4 text-cyan-200" }) {
  return (
    <svg viewBox="12 12 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
      <circle cx="19.5" cy="17.5" r="3" fill="currentColor" />
      <circle cx="30" cy="17.5" r="3" fill="currentColor" />
      <path d="M14.5 28C18.5 32.8 25.5 33 29.5 29.2C30.8 28 32.6 28 33.6 29.4" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Window({ title, right, children, className = "", bodyClassName = "", tilt = 0, ...rest }) {
  return (
    <section className={`win ${className}`} style={tilt ? { transform: `rotate(${tilt}deg)` } : undefined} {...rest}>
      <div className="win-bar">
        <MiniFace />
        <span className="truncate">{title}</span>
        {right && <span className="ml-auto shrink-0 text-zinc-500">{right}</span>}
      </div>
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}
