/**
 * Strict XML escaping, control/bidi character stripping, and CJK/Emoji
 * display-width-aware truncation for self-contained SVG rendering.
 *
 * Pure ES2023 TypeScript with zero Node or external dependencies.
 */

const XML_ENTITY_MAP: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/**
 * Check whether a Unicode code point is an ASCII/C1 control char,
 * Unicode bidi override/isolate/mark, BOM, lone surrogate, or XML non-character.
 */
function isForbiddenCodePoint(cp: number): boolean {
  // ASCII controls (0x00-0x1F) and DEL (0x7F)
  if (cp <= 0x1f || cp === 0x7f) {
    return true;
  }
  // C1 controls (0x80-0x9F)
  if (cp >= 0x80 && cp <= 0x9f) {
    return true;
  }
  // Arabic Letter Mark (U+061C)
  if (cp === 0x061c) {
    return true;
  }
  // LRM / RLM (U+200E-U+200F)
  if (cp === 0x200e || cp === 0x200f) {
    return true;
  }
  // Line / Paragraph separators (U+2028-U+2029) & Bidi embeddings/overrides (U+202A-U+202E)
  if (cp >= 0x2028 && cp <= 0x202e) {
    return true;
  }
  // Bidi isolates (U+2066-U+2069)
  if (cp >= 0x2066 && cp <= 0x2069) {
    return true;
  }
  // Unpaired UTF-16 surrogates (illegal in XML 1.0)
  if (cp >= 0xd800 && cp <= 0xdfff) {
    return true;
  }
  // BOM / ZWNBSP (U+FEFF) and XML 1.0 non-characters (U+FFFE-U+FFFF)
  if (cp === 0xfeff || cp === 0xfffe || cp === 0xffff) {
    return true;
  }
  return false;
}

/**
 * Strip ASCII/C1 control characters, Unicode bidirectional overrides/isolates/marks,
 * lone surrogates, and XML non-characters. Normalizes tabs/newlines into single spaces.
 */
export function sanitizeText(raw: string): string {
  let out = '';
  let prevWasSpace = false;

  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);

    // Handle UTF-16 surrogate pairs explicitly so lone surrogates are dropped cleanly.
    let cp: number;
    let charStr: string;
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < raw.length ? raw.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        cp = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        charStr = raw.slice(i, i + 2);
        i += 1;
      } else {
        // Lone high surrogate — strip
        continue;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      // Lone low surrogate — strip
      continue;
    } else {
      cp = code;
      charStr = raw.charAt(i);
    }

    // Collapse whitespace controls (\t, \n, \r) and spaces into single ASCII space
    if (cp === 0x09 || cp === 0x0a || cp === 0x0d || cp === 0x20) {
      if (!prevWasSpace && out.length > 0) {
        out += ' ';
        prevWasSpace = true;
      }
      continue;
    }

    if (isForbiddenCodePoint(cp)) {
      continue;
    }

    out += charStr;
    prevWasSpace = false;
  }

  return prevWasSpace ? out.slice(0, -1) : out;
}

/**
 * Strictly escape XML special characters (`&`, `<`, `>`, `"`, `'`).
 * Also guarantees `]]>` becomes `]]&gt;`, preventing CDATA breakout.
 */
export function escapeXml(raw: string): string {
  return raw.replace(/[&<>"']/g, (ch) => XML_ENTITY_MAP[ch] ?? ch);
}

function isCombiningOrZeroWidth(cp: number): boolean {
  return (
    (cp >= 0x0300 && cp <= 0x036f) || // Combining Diacritical Marks
    (cp >= 0x1ab0 && cp <= 0x1aff) || // Combining Diacritical Marks Extended
    (cp >= 0x1dc0 && cp <= 0x1dff) || // Combining Diacritical Marks Supplement
    (cp >= 0x20d0 && cp <= 0x20ff) || // Combining Diacritical Marks for Symbols
    (cp >= 0xfe00 && cp <= 0xfe0f) || // Variation Selectors
    (cp >= 0xfe20 && cp <= 0xfe2f) || // Combining Half Marks
    (cp >= 0xe0100 && cp <= 0xe01ef) || // Variation Selectors Supplement
    cp === 0x200b || // Zero Width Space
    cp === 0x200c || // Zero Width Non-Joiner
    cp === 0x200d // Zero Width Joiner
  );
}

function isSkinToneModifier(cp: number): boolean {
  return cp >= 0x1f3fb && cp <= 0x1f3ff;
}

function isRegionalIndicator(cp: number): boolean {
  return cp >= 0x1f1e6 && cp <= 0x1f1ff;
}

function isWideCodePoint(cp: number): boolean {
  return (
    // Hangul Jamo
    (cp >= 0x1100 && cp <= 0x115f) ||
    cp === 0x2329 ||
    cp === 0x232a ||
    // CJK Radicals, Kangxi, Symbols, Hiragana, Katakana, Bopomofo, Kanbun, CJK Compat
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3040 && cp <= 0x33ff) ||
    // CJK Unified Ideographs Extension A & main block
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    // Yi & Hangul
    (cp >= 0xa000 && cp <= 0xa4cf) ||
    (cp >= 0xa960 && cp <= 0xa97f) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    // CJK Compatibility Ideographs & Forms
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    // Fullwidth ASCII & punctuation
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    // CJK Extensions B–G
    (cp >= 0x20000 && cp <= 0x2fffd) ||
    (cp >= 0x30000 && cp <= 0x3fffd) ||
    // Emoji & Pictographs
    (cp >= 0x1f000 && cp <= 0x1faff) ||
    (cp >= 0x231a && cp <= 0x231b) ||
    (cp >= 0x23e9 && cp <= 0x23f3) ||
    (cp >= 0x23f8 && cp <= 0x23fa) ||
    (cp >= 0x25fd && cp <= 0x25fe) ||
    (cp >= 0x2614 && cp <= 0x2615) ||
    (cp >= 0x2648 && cp <= 0x2653) ||
    cp === 0x267f ||
    cp === 0x2693 ||
    cp === 0x26a1 ||
    (cp >= 0x26aa && cp <= 0x26ab) ||
    (cp >= 0x26bd && cp <= 0x26be) ||
    (cp >= 0x26c4 && cp <= 0x26c5) ||
    cp === 0x26ce ||
    cp === 0x26d4 ||
    cp === 0x26ea ||
    (cp >= 0x26f2 && cp <= 0x26f3) ||
    cp === 0x26f5 ||
    cp === 0x26fa ||
    cp === 0x26fd ||
    cp === 0x2705 ||
    (cp >= 0x270a && cp <= 0x270b) ||
    cp === 0x2728 ||
    cp === 0x274c ||
    cp === 0x274e ||
    (cp >= 0x2753 && cp <= 0x2755) ||
    cp === 0x2757 ||
    (cp >= 0x2795 && cp <= 0x2797) ||
    cp === 0x27b0 ||
    cp === 0x27bf ||
    cp === 0x2b50 ||
    cp === 0x2b55
  );
}

interface GraphemeUnit {
  readonly text: string;
  readonly width: number;
}

/**
 * Segment text into display-safe grapheme clusters (keeping ZWJ emoji sequences,
 * skin tone modifiers, variation selectors, combining marks, and flag pairs intact).
 */
function segmentClusters(text: string): GraphemeUnit[] {
  const codePoints: { str: string; cp: number }[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined) {
      codePoints.push({ str: ch, cp });
    }
  }

  const units: GraphemeUnit[] = [];
  let i = 0;

  while (i < codePoints.length) {
    const first = codePoints[i];
    if (first === undefined) {
      break;
    }

    let cluster = first.str;
    let width = isCombiningOrZeroWidth(first.cp) ? 0 : isWideCodePoint(first.cp) ? 2 : 1;
    i += 1;

    // Pair regional indicators (flag emojis)
    if (isRegionalIndicator(first.cp) && i < codePoints.length) {
      const next = codePoints[i];
      if (next !== undefined && isRegionalIndicator(next.cp)) {
        cluster += next.str;
        width = 2;
        i += 1;
      }
    }

    // Attach trailing modifiers, variation selectors, skin tones, and ZWJ chains
    while (i < codePoints.length) {
      const next = codePoints[i];
      if (next === undefined) {
        break;
      }

      if (next.cp === 0x200d) {
        // ZWJ joins the following code point into the same visual emoji cluster
        cluster += next.str;
        i += 1;
        if (i < codePoints.length) {
          const joined = codePoints[i];
          if (joined !== undefined) {
            cluster += joined.str;
            width = 2;
            i += 1;
          }
        }
        continue;
      }

      if (isSkinToneModifier(next.cp) || next.cp === 0xfe0f || next.cp === 0x20e3) {
        cluster += next.str;
        width = 2;
        i += 1;
        continue;
      }

      if (isCombiningOrZeroWidth(next.cp)) {
        cluster += next.str;
        i += 1;
        continue;
      }

      break;
    }

    units.push({ text: cluster, width });
  }

  return units;
}

/**
 * Measure approximate terminal/card column width (CJK & emoji = 2, ASCII = 1).
 */
export function measureDisplayWidth(text: string): number {
  let total = 0;
  for (const unit of segmentClusters(text)) {
    total += unit.width;
  }
  return total;
}

/**
 * Truncate text to at most `maxColumns` visual columns without splitting surrogate
 * pairs, combining sequences, or ZWJ emoji clusters. Appends `…` when truncated.
 */
export function truncateByDisplayWidth(text: string, maxColumns: number): string {
  if (maxColumns <= 0) {
    return '';
  }

  const units = segmentClusters(text);
  let totalWidth = 0;
  for (const u of units) {
    totalWidth += u.width;
  }

  if (totalWidth <= maxColumns) {
    return text;
  }

  if (maxColumns === 1) {
    return '…';
  }

  const budget = maxColumns - 1;
  let used = 0;
  let acc = '';

  for (const u of units) {
    if (used + u.width > budget) {
      break;
    }
    acc += u.text;
    used += u.width;
  }

  return `${acc.trimEnd()}…`;
}

/**
 * Full safe-text pipeline for SVG rendering:
 * 1. Strip control & bidi chars
 * 2. Display-width truncate BEFORE XML escaping (never splits entities)
 * 3. Strictly XML-escape
 */
export function formatSafeText(raw: string, maxColumns?: number): string {
  const cleaned = sanitizeText(raw);
  const sized =
    maxColumns !== undefined ? truncateByDisplayWidth(cleaned, maxColumns) : cleaned;
  return escapeXml(sized);
}
