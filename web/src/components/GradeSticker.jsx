import { useId } from "react";

// The grade stickers: one die-cut shape per grade, with the letter drawn as
// part of Curious. Motion (slap-on, the F's drips, the A's foil sheen) lives in
// index.css and is switched off for prefers-reduced-motion.
// This file is the source of the drawings: edit the paths here.

const CREAM = "#f6f1e6";

const ROSETTE =
  "M192.0 100.0 Q208.5 117.4 187.1 128.0 Q196.6 150.0 172.8 152.7 Q174.3 176.6 151.0 171.0 Q144.2 194.0 124.2 180.8 Q110.0 200.0 95.8 180.8 Q75.8 194.0 69.0 171.0 Q45.7 176.6 47.2 152.7 Q23.4 150.0 32.9 128.0 Q11.5 117.4 28.0 100.0 Q11.5 82.6 32.9 72.0 Q23.4 50.0 47.2 47.3 Q45.7 23.4 69.0 29.0 Q75.8 6.0 95.8 19.2 Q110.0 0.0 124.2 19.2 Q144.2 6.0 151.0 29.0 Q174.3 23.4 172.8 47.3 Q196.6 50.0 187.1 72.0 Q208.5 82.6 192.0 100.0 Z";
const STAR =
  "M110.0 16.0 L132.9 37.6 L164.1 33.6 L169.9 64.5 L197.5 79.6 L184.0 108.0 L197.5 136.4 L169.9 151.5 L164.1 182.4 L132.9 178.4 L110.0 200.0 L87.1 178.4 L55.9 182.4 L50.1 151.5 L22.5 136.4 L36.0 108.0 L22.5 79.6 L50.1 64.5 L55.9 33.6 L87.1 37.6 Z";
const TORN =
  "M36.0 38.4 L45.0 36.9 L54.0 41.4 L63.0 36.2 L72.0 40.3 L81.0 38.8 L90.0 36.0 L99.0 40.1 L108.0 35.8 L117.0 39.4 L126.0 36.1 L135.0 36.3 L144.0 39.3 L153.0 42.9 L162.0 36.6 L171.0 37.5 L180.0 41.1 L188.0 40.0 L184.7 49.0 L183.1 58.0 L188.3 67.0 L179.9 76.0 L187.2 85.0 L182.1 94.0 L180.8 103.0 L180.6 112.0 L182.3 121.0 L186.8 130.0 L181.1 139.0 L184.7 148.0 L185.3 157.0 L182.9 166.0 L184.4 175.0 L180.1 184.0 L184.0 182.0 L175.0 183.4 L166.0 187.6 L157.0 185.3 L148.0 184.3 L139.0 186.8 L130.0 185.6 L121.0 184.2 L112.0 188.6 L103.0 187.8 L94.0 183.7 L85.0 186.7 L76.0 186.2 L67.0 189.4 L58.0 188.1 L49.0 184.1 L40.0 190.3 L32.6 186.0 L35.3 177.0 L38.3 168.0 L32.9 159.0 L35.9 150.0 L31.9 141.0 L37.5 132.0 L38.4 123.0 L36.7 114.0 L39.4 105.0 L34.3 96.0 L37.8 87.0 L36.8 78.0 L36.7 69.0 L35.6 60.0 L39.1 51.0 L40.0 42.0 Z";
const SPIRALS = [
  "M142.6 128.0 L142.7 128.2 L142.8 128.4 L142.8 128.7 L142.6 129.0 L142.4 129.3 L142.1 129.5 L141.7 129.6 L141.2 129.6 L140.8 129.5 L140.3 129.2 L139.9 128.8 L139.6 128.3 L139.5 127.7 L139.5 127.0 L139.7 126.3 L140.1 125.7 L140.7 125.1 L141.4 124.8 L142.2 124.6 L143.1 124.6 L144.0 124.8 L144.8 125.3 L145.5 126.0 L146.1 127.0 L146.3 128.0 L146.4 129.1 L146.1 130.2 L145.5 131.3 L144.7 132.2 L143.6 132.9 L142.3 133.2 L141.0 133.3 L139.6 133.0 L138.4 132.4 L137.3 131.4 L136.4 130.2 L135.9 128.8 L135.7 127.2 L136.0 125.6 L136.7 124.1 L137.7 122.8 L139.1 121.8 L140.7 121.1 L142.5 120.8 L144.3 121.0 L146.0 121.7 L147.6 122.8 L148.8 124.2 L149.7 126.0 L150.1 128.0 L150.0 130.1 L149.4 132.0 L148.2 133.9 L146.7 135.3 L144.7 136.4 L142.6 137.0 L140.3 137.0 L138.0 136.4 L136.0 135.3 L134.2 133.6",
  "M168.6 128.0 L168.7 128.2 L168.8 128.4 L168.8 128.7 L168.6 129.0 L168.4 129.3 L168.1 129.5 L167.7 129.6 L167.2 129.6 L166.8 129.5 L166.3 129.2 L165.9 128.8 L165.6 128.3 L165.5 127.7 L165.5 127.0 L165.7 126.3 L166.1 125.7 L166.7 125.1 L167.4 124.8 L168.2 124.6 L169.1 124.6 L170.0 124.8 L170.8 125.3 L171.5 126.0 L172.1 127.0 L172.3 128.0 L172.4 129.1 L172.1 130.2 L171.5 131.3 L170.7 132.2 L169.6 132.9 L168.3 133.2 L167.0 133.3 L165.6 133.0 L164.4 132.4 L163.3 131.4 L162.4 130.2 L161.9 128.8 L161.7 127.2 L162.0 125.6 L162.7 124.1 L163.7 122.8 L165.1 121.8 L166.7 121.1 L168.5 120.8 L170.3 121.0 L172.0 121.7 L173.6 122.8 L174.8 124.2 L175.7 126.0 L176.1 128.0 L176.0 130.1 L175.4 132.0 L174.2 133.9 L172.7 135.3 L170.7 136.4 L168.6 137.0 L166.3 137.0 L164.0 136.4 L162.0 135.3 L160.2 133.6",
];

const LABELS = {
  A: "Clean",
  B: "Light tracking",
  C: "Some tracking",
  D: "Heavy tracking",
  F: "Very heavy tracking",
};

const mono = { fontFamily: "JetBrains Mono, monospace", fontWeight: 700 };

function Die({ d, fill, width = 12 }) {
  return (
    <path d={d} fill={fill} stroke={CREAM} strokeWidth={width} strokeLinejoin="round" paintOrder="stroke" />
  );
}

function Sparkle({ x, y, s }) {
  return <path d={`M${x} ${y - s}Q${x} ${y} ${x + s} ${y}Q${x} ${y} ${x} ${y + s}Q${x} ${y} ${x - s} ${y}Q${x} ${y} ${x} ${y - s}Z`} fill="#fff" />;
}

function A({ id, text }) {
  const ink = "#053f2c";
  return (
    <>
      <defs>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#a7f3d0" />
          <stop offset=".55" stopColor="#34d399" />
          <stop offset="1" stopColor="#059669" />
        </linearGradient>
        <linearGradient id={`${id}h`} x1="0" y1="0" x2="1" y2=".6">
          <stop offset=".1" stopColor="#fff" stopOpacity="0" />
          <stop offset=".35" stopColor="#e0f2fe" stopOpacity=".6" />
          <stop offset=".45" stopColor="#fbcfe8" stopOpacity=".5" />
          <stop offset=".55" stopColor="#fef9c3" stopOpacity=".55" />
          <stop offset=".8" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`${id}c`}>
          <path d={ROSETTE} />
        </clipPath>
        <path id={`${id}a`} d="M42 100 A68 68 0 0 1 178 100" />
      </defs>
      {[
        "M78 150 L58 212 L74 202 L86 214 L102 158 Z",
        "M142 150 L162 212 L146 202 L134 214 L118 158 Z",
      ].map((d) => (
        <path key={d} d={d} fill="#0f766e" stroke={CREAM} strokeWidth="10" strokeLinejoin="round" paintOrder="stroke" />
      ))}
      <Die d={ROSETTE} fill={`url(#${id}g)`} />
      <g clipPath={`url(#${id}c)`}>
        <rect className="sticker-holo" x="-60" y="0" width="340" height="220" fill={`url(#${id}h)`} />
      </g>
      <circle cx="110" cy="100" r="72" fill="none" stroke={ink} strokeOpacity=".25" strokeWidth="2" strokeDasharray="3 5" />
      <text style={mono} fontSize="10.5" letterSpacing="2.2" fill={ink} opacity=".8">
        <textPath href={`#${id}a`} startOffset="50%" textAnchor="middle">
          {text}
        </textPath>
      </text>
      <path d="M72 150 L110 58 L148 150" fill="none" stroke={ink} strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M88 121 C99 136 121 136 132 121" fill="none" stroke={ink} strokeWidth="11" strokeLinecap="round" />
      <circle cx="102" cy="104" r="5" fill={ink} />
      <circle cx="118" cy="104" r="5" fill={ink} />
      <Sparkle x={160} y={46} s={9} />
      <Sparkle x={172} y={70} s={5} />
      <Sparkle x={52} y={140} s={6} />
    </>
  );
}

function B({ id, text }) {
  const ink = "#063b3a";
  return (
    <>
      <defs>
        <radialGradient id={`${id}g`} cx=".35" cy=".3" r=".8">
          <stop offset="0" stopColor="#99f6e4" />
          <stop offset="1" stopColor="#14b8a6" />
        </radialGradient>
      </defs>
      <Die d={STAR} fill={`url(#${id}g)`} width={16} />
      <g fill="none" stroke={ink} strokeWidth="12" strokeLinecap="round" strokeLinejoin="round">
        <path d="M86 58 V142" />
        <path d="M86 58 H106 C130 58 130 98 106 98 H86" />
        <path d="M86 98 H112 C138 98 138 142 112 142 H86" />
      </g>
      <circle cx="109" cy="78" r="6" fill={ink} />
      <circle cx="114" cy="120" r="6" fill={ink} />
      <text x="110" y="174" textAnchor="middle" style={mono} fontSize="9" letterSpacing="1.6" fill={ink} opacity=".75">
        {text}
      </text>
    </>
  );
}

function C({ id, text }) {
  const ink = "#4a2c03";
  return (
    <>
      <defs>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fde68a" />
          <stop offset="1" stopColor="#f59e0b" />
        </linearGradient>
      </defs>
      <g transform="rotate(-6 110 110)">
        <Die d="M30 58 H190 V98 A12 12 0 0 0 190 122 V162 H30 V122 A12 12 0 0 0 30 98 Z" fill={`url(#${id}g)`} />
        {Array.from({ length: 10 }, (_, i) => (
          <circle key={i} cx="158" cy={66 + i * 10} r="2.6" fill={ink} opacity=".45" />
        ))}
        <path d="M126 82 A34 34 0 1 0 126 138" fill="none" stroke={ink} strokeWidth="13" strokeLinecap="round" />
        <circle cx="92" cy="100" r="4.5" fill={ink} />
        <circle cx="108" cy="100" r="4.5" fill={ink} />
        <path d="M91 118 H109" stroke={ink} strokeWidth="5" strokeLinecap="round" />
        <text x="174" y="110" transform="rotate(90 174 110)" textAnchor="middle" style={mono} fontSize="9" letterSpacing="1.8" fill={ink} opacity=".75">
          {text}
        </text>
      </g>
    </>
  );
}

function D({ id, text }) {
  const ink = "#4a1c03";
  return (
    <>
      <defs>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fdba74" />
          <stop offset="1" stopColor="#ea580c" />
        </linearGradient>
      </defs>
      <g transform="rotate(8 120 115)">
        <Die d="M62 52 H150 L180 92 V178 H62 Z" fill={`url(#${id}g)`} />
        <circle cx="150" cy="72" r="7" fill="#08080a" stroke={ink} strokeOpacity=".4" strokeWidth="2" />
        <path d="M150 72 C176 40 196 46 206 24" fill="none" stroke={CREAM} strokeWidth="3" strokeLinecap="round" />
        <path d="M88 82 V156 H104 C142 156 142 82 104 82 Z" fill="none" stroke={ink} strokeWidth="12" strokeLinejoin="round" />
        <path d="M100 104 L110 108" stroke={ink} strokeWidth="4" strokeLinecap="round" />
        <path d="M126 108 L116 104" stroke={ink} strokeWidth="4" strokeLinecap="round" />
        <circle cx="106" cy="117" r="4" fill={ink} />
        <circle cx="120" cy="117" r="4" fill={ink} />
        <ellipse cx="113" cy="136" rx="5" ry="6" fill={ink} />
        <path
          className="sticker-drip"
          d="M152 112 C152 112 144 124 144 129 A8 8 0 0 0 160 129 C160 124 152 112 152 112 Z"
          fill="#a5f3fc"
          stroke="#0e7490"
          strokeWidth="2"
        />
        <text x="121" y="172" textAnchor="middle" style={mono} fontSize="9" letterSpacing="1.8" fill={ink} opacity=".75">
          {text}
        </text>
      </g>
    </>
  );
}

function F({ id, text }) {
  const paper = "#fff1f2";
  const ink = "#3b0613";
  return (
    <>
      <defs>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fb7185" />
          <stop offset="1" stopColor="#be123c" />
        </linearGradient>
        <clipPath id={`${id}c`}>
          <path d={TORN} />
        </clipPath>
        <pattern id={`${id}p`} width="18" height="18" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="9" height="18" fill={ink} />
        </pattern>
      </defs>
      <g transform="rotate(-5 110 113)">
        <Die d={TORN} fill={`url(#${id}g)`} />
        <g clipPath={`url(#${id}c)`}>
          <rect x="20" y="156" width="190" height="40" fill={`url(#${id}p)`} />
        </g>
        <rect x="64" y="160" width="92" height="20" rx="4" fill={paper} />
        <text x="110" y="174" textAnchor="middle" style={mono} fontSize="10.5" letterSpacing="1.2" fill={ink}>
          {text}
        </text>
        <g fill="none" stroke={paper} strokeWidth="16" strokeLinecap="round" strokeLinejoin="round">
          <path d="M66 128 V60 H136" />
          <path d="M66 94 H108" />
        </g>
        <g fill={paper}>
          <path className="sticker-drip" d="M124 60 h20 v6 c0 6 -3 9 -3 16 c0 4 2 7 2 11 a7 7 0 0 1 -14 0 c0 -4 2 -7 2 -11 c0 -7 -7 -10 -7 -16z" />
          <path
            className="sticker-drip sticker-drip-slow"
            d="M90 94 h18 v8 c0 7 -2 11 -2 19 c0 4 2 6 2 10 a7.5 7.5 0 0 1 -15 0 c0 -4 2 -6 2 -10 c0 -8 -5 -12 -5 -19z"
          />
          <path className="sticker-drip" d="M58 124 h16 v10 c0 6 -2 9 -2 15 a6 6 0 0 1 -12 0 c0 -6 -2 -9 -2 -15z" />
          <circle cx="134" cy="112" r="3.5" />
          <circle cx="99" cy="146" r="3" />
        </g>
        {SPIRALS.map((d) => (
          <path key={d} d={d} fill="none" stroke={paper} strokeWidth="3" strokeLinecap="round" />
        ))}
        <path d="M128 152 C133 145 138 145 143 152 S153 159 158 152 S166 146 172 150" fill="none" stroke={paper} strokeWidth="5" strokeLinecap="round" />
      </g>
      <g transform="rotate(-7 114 35)">
        <rect x="86" y="22" width="56" height="26" rx="2" fill="#e7e2d3" opacity=".82" />
        <rect x="86" y="22" width="56" height="26" rx="2" fill="none" stroke="#fff" strokeOpacity=".3" />
      </g>
    </>
  );
}

const SHAPES = { A, B, C, D, F };

/**
 * <GradeSticker grade="F" trackers={47} />  · `tilt` is the resting angle in degrees.
 * `animate` plays the slap-on when it first appears.
 */
export function GradeSticker({ grade, trackers = 0, tilt = 0, animate = true, className = "" }) {
  const id = `s${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const Shape = SHAPES[grade] ?? SHAPES.C;
  const text = trackers > 0 ? `${trackers} WATCHING` : "NOBODY WATCHING";
  return (
    <div className={`sticker ${animate ? "sticker-slap" : ""} ${className}`} style={{ "--tilt": `${tilt}deg` }}>
      <svg viewBox="0 0 220 220" role="img" aria-label={`Grade ${grade}: ${LABELS[grade] ?? ""}, ${text.toLowerCase()}`}>
        <Shape id={id} text={text} />
      </svg>
    </div>
  );
}

export const GRADE_LABELS = LABELS;
