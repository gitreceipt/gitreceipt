/**
 * Authored inline SVG icons — consistent 16x16 Octicon-compatible geometry.
 * Strictly zero Unicode symbols or emoji standing in for UI icons.
 */

export type IconName =
  | 'receipt-mark'
  | 'merge'
  | 'star'
  | 'check-circle'
  | 'warn-triangle'
  | 'x-circle'
  | 'clock'
  | 'info'
  | 'help-circle'
  | 'spinner'
  | 'shield'
  | 'key'
  | 'merkle'
  | 'bitcoin'
  | 'gpg'
  | 'repo'
  | 'upload'
  | 'search'
  | 'copy'
  | 'check'
  | 'external'
  | 'chevron-down'
  | 'sun'
  | 'moon'
  | 'wifi-off'
  | 'wifi'
  | 'download'
  | 'reset'
  | 'arrow-left'
  | 'terminal'
  | 'code'
  | 'github';

const ICON_PATHS: Readonly<Record<IconName, string>> = {
  'receipt-mark':
    '<path d="M3 1.5l1.67 1.2L6.33 1.5 8 2.7l1.67-1.2 1.66 1.2L13 1.5v13l-1.67-1.2-1.66 1.2L8 13.3l-1.67 1.2-1.66-1.2L3 14.5v-13z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M5.5 6h5M5.5 8.5h5M5.5 11h3" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"/>',
  merge:
    '<path fill="currentColor" d="M5.45 5.154A4.25 4.25 0 0 0 9.25 7.5h1.378a2.251 2.251 0 1 1 0 1.5H9.25A5.734 5.734 0 0 1 5 7.123v3.505a2.25 2.25 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.95-.218ZM4.25 13.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm8.5-4.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5ZM5 3.25a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Z"/>',
  star:
    '<path fill="currentColor" d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z"/>',
  'check-circle':
    '<circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.25 8.15l1.9 1.9 3.65-3.95" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/>',
  'warn-triangle':
    '<path d="M7.14 2.45a1 1 0 0 1 1.72 0l5.3 9.05A1 1 0 0 1 13.3 13H2.7a1 1 0 0 1-.86-1.5l5.3-9.05Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M8 5.75v3.25" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/><circle cx="8" cy="11" r="0.8" fill="currentColor"/>',
  'x-circle':
    '<circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.75 5.75l4.5 4.5M10.25 5.75l-4.5 4.5" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/>',
  clock:
    '<circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 4.5v3.6l2.4 1.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
  info:
    '<circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 7.25v3.75" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/><circle cx="8" cy="5.1" r="0.8" fill="currentColor"/>',
  'help-circle':
    '<circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6.35 6.15a1.75 1.75 0 0 1 3.35.65c0 1.05-1.1 1.3-1.5 1.8-.14.18-.2.4-.2.65" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/><circle cx="8" cy="11.35" r="0.8" fill="currentColor"/>',
  spinner:
    '<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-opacity="0.25" stroke-width="1.6"/><path d="M14 8a6 6 0 0 0-6-6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  shield:
    '<path d="M8 1.5l5.5 2v4.3c0 3.35-2.3 5.55-5.5 6.7-3.2-1.15-5.5-3.35-5.5-6.7V3.5L8 1.5Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
  key:
    '<circle cx="5.75" cy="6.25" r="3" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 8.5l5.5 5.5M11.25 11.75l1.5-1.5M13 13.5l1.25-1.25" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
  merkle:
    '<rect x="6.25" y="1.75" width="3.5" height="2.75" rx="0.5" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="2.25" y="11.25" width="3.5" height="2.75" rx="0.5" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="10.25" y="11.25" width="3.5" height="2.75" rx="0.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 4.5v3.25M4 11.25V7.75h8v3.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>',
  bitcoin:
    '<path d="M5 3.25h4.1a2.15 2.15 0 0 1 0 4.3H5V3.25Zm0 4.3h4.6a2.35 2.35 0 0 1 0 4.7H5V7.55Z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M6.75 1.75v1.5M9.25 1.75v1.5M6.75 12.25v2M9.25 12.25v2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
  gpg:
    '<rect x="2.25" y="3.25" width="11.5" height="9.5" rx="1.25" fill="none" stroke="currentColor" stroke-width="1.35"/><path d="M5 7h6M5 9.75h3.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
  repo:
    '<path d="M3 2.5A1.25 1.25 0 0 1 4.25 1.25h8.25v11.5H4.25A1.25 1.25 0 0 0 3 14V2.5Zm0 10.25h9.5v2H4.25A1.25 1.25 0 0 1 3 13.5v-.75Z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>',
  upload:
    '<path d="M8 10.25V2.75M5 5.5l3-3 3 3M2.5 11v1.75c0 .7.55 1.25 1.25 1.25h8.5c.7 0 1.25-.55 1.25-1.25V11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
  search:
    '<circle cx="7.25" cy="7.25" r="4.75" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.8 10.8l3.2 3.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
  copy:
    '<rect x="5.25" y="5.25" width="8.5" height="8.5" rx="1.25" fill="none" stroke="currentColor" stroke-width="1.35"/><path d="M10.75 5.25V3.5c0-.7-.55-1.25-1.25-1.25H3.5c-.7 0-1.25.55-1.25 1.25v6c0 .7.55 1.25 1.25 1.25h1.75" fill="none" stroke="currentColor" stroke-width="1.35"/>',
  check:
    '<path d="M3.25 8.25l3 3 6.5-6.75" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  external:
    '<path d="M9.5 2.5h4v4M13.5 2.5l-6 6M6.5 4.25H3.75c-.7 0-1.25.55-1.25 1.25v6.75c0 .7.55 1.25 1.25 1.25h6.75c.7 0 1.25-.55 1.25-1.25V9.5" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>',
  'chevron-down':
    '<path d="M4.25 6.25L8 10l3.75-3.75" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  sun:
    '<circle cx="8" cy="8" r="3" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.15 1.15M11.45 11.45l1.15 1.15M12.6 3.4l-1.15 1.15M4.55 11.45L3.4 12.6" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>',
  moon:
    '<path d="M13.2 10.1A5.75 5.75 0 0 1 5.9 2.8a5.75 5.75 0 1 0 7.3 7.3Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
  'wifi-off':
    '<path d="M2 2l12 12M5.2 5.2A8.5 8.5 0 0 1 14 6.5M2 6.5a8.4 8.4 0 0 1 1.6-1.1M4.7 9.3a5.2 5.2 0 0 1 3.3-1.15M11.3 9.3a5.2 5.2 0 0 0-1.1-.65" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/><circle cx="8" cy="12.5" r="1" fill="currentColor"/>',
  wifi:
    '<path d="M2 6.5a8.5 8.5 0 0 1 12 0M4.7 9.3a4.8 4.8 0 0 1 6.6 0" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="12.5" r="1" fill="currentColor"/>',
  download:
    '<path d="M8 2.5v7.5M5 7.25l3 3 3-3M2.5 11v1.75c0 .7.55 1.25 1.25 1.25h8.5c.7 0 1.25-.55 1.25-1.25V11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
  reset:
    '<path d="M3.25 8a4.75 4.75 0 1 1 1.1 3.05M3.25 4.25V8H7" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
  'arrow-left':
    '<path d="M12.5 8H3.75M7.25 4.25L3.5 8l3.75 3.75" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/>',
  terminal:
    '<rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.35"/><path d="M4.5 6.25L7 8.25l-2.5 2M8.25 10.25h3" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>',
  code:
    '<path d="M5.25 4.5L2 8l3.25 3.5M10.75 4.5L14 8l-3.25 3.5M9 3.25L7 12.75" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>',
  github:
    '<path fill="currentColor" d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/>',
};

export function icon(name: IconName, className = '', size = 16): string {
  const cls = className ? `icon ${className}` : 'icon';
  const spinClass = name === 'spinner' ? ' icon-spin' : '';
  return `<svg class="${cls}${spinClass}" width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true" focusable="false">${ICON_PATHS[name]}</svg>`;
}
