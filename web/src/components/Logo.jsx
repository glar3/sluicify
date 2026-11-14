// The Sluicify mark ("Curious"): eyes that glance at the traffic and a smirk
// with a dimple flick. Same geometry as docs/assets/brand/sluicify-symbol.svg.
// It blinks now and then; while `busy` (a scan is running) the eyes dart
// side to side. Both stop for prefers-reduced-motion (see index.css).
export function Logo({ busy = false, className = "" }) {
  return (
    <svg
      viewBox="12 12 24 24"
      fill="none"
      className={`logo-mark text-cyan-200 ${busy ? "is-busy" : ""} ${className}`}
      aria-hidden="true"
    >
      <g className="logo-look">
        <g className="logo-eyes">
          <circle cx="19.5" cy="17.5" r="3" fill="currentColor" />
          <circle cx="30" cy="17.5" r="3" fill="currentColor" />
        </g>
      </g>
      <path
        d="M14.5 28C18.5 32.8 25.5 33 29.5 29.2C30.8 28 32.6 28 33.6 29.4"
        stroke="currentColor"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
