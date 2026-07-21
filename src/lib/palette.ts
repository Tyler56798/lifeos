// Shared UI palette. Lives in a plain module (NOT "use client") so BOTH server
// components and client components get real values — importing a client
// module's exports into a server component silently yields undefined, which
// once rendered every server-side `background: HU.x` invisible.
export const HU = {
  ink: "#0c0d0e",
  sub: "#4a4e52",
  faint: "#8b9095",
  hairline: "#e9e9e9",
  accent: "#ee5f33", // coral orange — chevrons, CTAs
  teal: "#3aa3bd", // in-range result bar
  tealWash: "#bcd8e0", // out-of-range washed bar
  optimal: "#189a5c",
  normal: "#2d7f9d",
  out: "#d64848",
  tan: "#c9a24b",
};
