/**
 * Pure inline SVG vector icon paths for GitReceipt cards (zero Unicode glyphs or external assets).
 */

const GITHUB_STAR_PATH =
  'M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z';

const GEOMETRIC_STAR_PATH =
  'M6 0.75L7.55 4.15L11.25 4.6L8.5 7.15L9.2 10.85L6 9.05L2.8 10.85L3.5 7.15L0.75 4.6L4.45 4.15Z';

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '');
}

/**
 * GitHub 16x16 Octicon star `<path>` scaled cleanly to `size` px.
 */
export function renderGithubStarIcon(x: number, y: number, size: number, fill: string): string {
  const scale = size / 16;
  return `<g transform="translate(${fmt(x)}, ${fmt(y)}) scale(${scale.toFixed(4)})" fill="${fill}"><path d="${GITHUB_STAR_PATH}"/></g>`;
}

/**
 * Uniform geometric 5-point star `<path>` (12x12 coordinate grid) scaled cleanly to `size` px.
 */
export function renderGeometricStarIcon(x: number, y: number, size: number, fill: string): string {
  const scale = size / 12;
  return `<g transform="translate(${fmt(x)}, ${fmt(y)}) scale(${scale.toFixed(4)})" fill="${fill}"><path d="${GEOMETRIC_STAR_PATH}"/></g>`;
}
