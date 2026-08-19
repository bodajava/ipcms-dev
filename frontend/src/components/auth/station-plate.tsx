"use client";

/**
 * The login backdrop: a site monitoring plan.
 *
 * Pest control is not a look, it is a discipline — numbered bait stations and
 * monitors placed to a plan, walked in a fixed route, checked on a cycle. That
 * drawing is the trade's own artifact, so it is what sits behind the sign-in
 * card rather than an abstract gradient that could belong to any product.
 *
 * The stations check in one at a time along the route. A route genuinely is a
 * sequence, so the staggered reveal encodes something true instead of
 * decorating. It plays once and stops: someone is typing a password in front
 * of it. Under prefers-reduced-motion the whole plan is simply drawn.
 *
 * Decorative — hidden from assistive tech.
 */

// Placed by hand rather than generated: real plans cluster stations at doors,
// along walls and around the kitchen, not on an even lattice.
const STATIONS: { x: number; y: number; n: number }[] = [
  { x: 78, y: 104, n: 1 },
  { x: 150, y: 70, n: 2 },
  { x: 228, y: 70, n: 3 },
  { x: 300, y: 70, n: 4 },
  { x: 370, y: 178, n: 5 },
  { x: 288, y: 180, n: 6 },
  { x: 288, y: 300, n: 7 },
  { x: 150, y: 262, n: 8 },
];

const ROUTE = STATIONS.map((s) => `${s.x},${s.y}`).join(" ");

export function StationPlate() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 430 370"
      className="station-plate h-full w-full"
      fill="none"
    >
      <defs>
        {/* The plan grid. Low contrast on purpose — it is a ground, not a subject. */}
        <pattern id="plan-grid" width="24" height="24" patternUnits="userSpaceOnUse">
          <path
            d="M24 0H0V24"
            stroke="currentColor"
            strokeWidth="0.5"
            className="text-border"
          />
        </pattern>
      </defs>

      <rect width="430" height="370" fill="url(#plan-grid)" opacity="0.7" />

      {/* The floor plate: an irregular outline, the way a real building is. */}
      <path
        d="M60 70 H300 L370 140 V300 H150 L60 240 Z"
        className="plate-outline stroke-muted-foreground/50"
        strokeWidth="1.5"
      />
      <path
        d="M150 70 V180 H370 M150 180 V300"
        className="plate-outline stroke-border"
        strokeWidth="1"
        strokeDasharray="4 6"
      />

      {/* The route between stations, drawn on as the walk proceeds. */}
      <polyline
        points={ROUTE}
        className="route-line stroke-primary"
        strokeWidth="1"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="3 5"
        opacity="0.5"
      />

      {STATIONS.map((s, i) => (
        <g
          key={s.n}
          className="station"
          style={{ ["--i" as string]: i }}
        >
          {/* A station is a marked point on a drawing: a ring on the wall
              with a filled centre, not a glow. */}
          <circle
            cx={s.x}
            cy={s.y}
            r="6.5"
            className="fill-background stroke-primary"
            strokeWidth="1.5"
          />
          <circle cx={s.x} cy={s.y} r="2.5" className="fill-primary" />
          <text
            x={s.x}
            y={s.y - 14}
            textAnchor="middle"
            className="fill-muted-foreground font-mono"
            style={{ fontSize: "10px" }}
          >
            {String(s.n).padStart(2, "0")}
          </text>
        </g>
      ))}
    </svg>
  );
}
