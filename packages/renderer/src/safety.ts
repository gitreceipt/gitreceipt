import type { SvgSafetyResult } from './types.js';

const FORBIDDEN_TAGS = new Set<string>([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'applet',
  'audio',
  'video',
  'image',
  'feimage',
  'use',
  'a',
  'link',
  'meta',
  'base',
  'animate',
  'animatemotion',
  'animatetransform',
  'set',
  'mpath',
  'handler',
  'listener',
]);

const FORBIDDEN_ATTR_NAMES = new Set<string>([
  'href',
  'xlink:href',
  'src',
  'action',
  'formaction',
  'poster',
  'data',
]);

const SVG_XMLNS = 'http://www.w3.org/2000/svg';

const VALID_ENTITY_PATTERN = /^&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/;
const XML_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_.:-]*$/;
const EVENT_HANDLER_ATTR_PATTERN = /^on[a-z0-9_-]*$/i;

function decodeNumericAndNamedEntities(raw: string): string {
  return raw.replace(
    /&(?:(amp|lt|gt|quot|apos)|#(\d+)|#x([0-9a-fA-F]+));/g,
    (_m, named: string | undefined, dec: string | undefined, hex: string | undefined) => {
      if (named !== undefined) {
        switch (named) {
          case 'amp':
            return '&';
          case 'lt':
            return '<';
          case 'gt':
            return '>';
          case 'quot':
            return '"';
          case 'apos':
            return "'";
          default:
            return '';
        }
      }
      const code = dec !== undefined ? Number.parseInt(dec, 10) : Number.parseInt(hex ?? '0', 16);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) {
        return '';
      }
      try {
        return String.fromCodePoint(code);
      } catch {
        return '';
      }
    },
  );
}

function checkEntities(text: string, context: string, errors: string[]): void {
  let idx = text.indexOf('&');
  while (idx !== -1) {
    const slice = text.slice(idx);
    if (!VALID_ENTITY_PATTERN.test(slice)) {
      errors.push(`Unescaped or invalid XML entity in ${context}`);
      return;
    }
    idx = text.indexOf('&', idx + 1);
  }
}

function checkForbiddenChars(svg: string, errors: string[]): void {
  for (let i = 0; i < svg.length; i += 1) {
    const code = svg.charCodeAt(i);
    // Check for unpaired UTF-16 surrogates
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < svg.length ? svg.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
        continue;
      }
      errors.push('SVG contains an unpaired UTF-16 high surrogate');
      return;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      errors.push('SVG contains an unpaired UTF-16 low surrogate');
      return;
    }
    // Disallow ASCII control characters (except \t, \n, \r) and DEL
    if ((code <= 0x1f && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f) {
      errors.push(`SVG contains forbidden ASCII control character U+${code.toString(16).toUpperCase().padStart(4, '0')}`);
      return;
    }
    // Disallow C1 controls
    if (code >= 0x80 && code <= 0x9f) {
      errors.push(`SVG contains forbidden C1 control character U+${code.toString(16).toUpperCase().padStart(4, '0')}`);
      return;
    }
    // Disallow Unicode bidi control / override characters
    if (
      code === 0x061c ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      errors.push(`SVG contains forbidden bidi control character U+${code.toString(16).toUpperCase().padStart(4, '0')}`);
      return;
    }
  }
}

function checkStyleContent(css: string, errors: string[]): void {
  const normalized = css.replace(/\/\*[\s\S]*?\*\//g, '').toLowerCase();
  if (normalized.includes('@import')) {
    errors.push('Forbidden CSS @import directive detected');
  }
  if (/(?:https?:|javascript:|vbscript:|data:)/i.test(normalized)) {
    errors.push('Forbidden external or script URI scheme detected in CSS');
  }
  if (/expression\s*\(|behavior\s*:/i.test(normalized)) {
    errors.push('Forbidden CSS expression/behavior directive detected');
  }
  const urlMatches = normalized.matchAll(/url\s*\(([^)]*)\)/gi);
  for (const m of urlMatches) {
    const target = (m[1] ?? '').trim().replace(/^['"]|['"]$/g, '').trim();
    if (!target.startsWith('#')) {
      errors.push(`Forbidden non-local CSS url(${target}) detected`);
    }
  }
}

function checkAttributeSafety(
  tagNameLower: string,
  attrName: string,
  rawAttrValue: string,
  errors: string[],
): void {
  const attrLower = attrName.toLowerCase();

  if (EVENT_HANDLER_ATTR_PATTERN.test(attrLower)) {
    errors.push(`Forbidden event handler attribute "${attrName}" on <${tagNameLower}>`);
    return;
  }

  if (FORBIDDEN_ATTR_NAMES.has(attrLower)) {
    errors.push(`Forbidden external reference attribute "${attrName}" on <${tagNameLower}>`);
    return;
  }

  checkEntities(rawAttrValue, `attribute ${attrName} on <${tagNameLower}>`, errors);

  const decoded = decodeNumericAndNamedEntities(rawAttrValue);
  const compact = decoded.replace(/[\s\u0000-\u001f]+/g, '').toLowerCase();

  if (
    compact.includes('javascript:') ||
    compact.includes('vbscript:') ||
    compact.includes('data:')
  ) {
    errors.push(`Forbidden script/data URI in attribute "${attrName}" on <${tagNameLower}>`);
    return;
  }

  // Allow ONLY the standard SVG namespace URI on `<svg xmlns="...">`
  if (attrLower === 'xmlns' && tagNameLower === 'svg' && decoded === SVG_XMLNS) {
    return;
  }

  if (/https?:\/\//i.test(decoded) || /(^|[\s(])\/\//.test(decoded)) {
    errors.push(`Forbidden external URL in attribute "${attrName}" on <${tagNameLower}>`);
  }

  if (attrLower === 'style') {
    checkStyleContent(decoded, errors);
  }

  const urlMatches = decoded.matchAll(/url\s*\(([^)]*)\)/gi);
  for (const m of urlMatches) {
    const target = (m[1] ?? '').trim().replace(/^['"]|['"]$/g, '').trim();
    if (!target.startsWith('#')) {
      errors.push(`Forbidden non-local url() reference in attribute "${attrName}"`);
    }
  }
}

/**
 * Strictly validate that an SVG string is well-formed, self-contained, and free of
 * scripts, foreignObject, event handlers, external URLs, CSS @import, DTD/CDATA,
 * control characters, and Unicode bidi overrides.
 */
export function validateSvgSafety(svg: string): SvgSafetyResult {
  const errors: string[] = [];

  if (typeof svg !== 'string' || svg.trim().length === 0) {
    return { ok: false, errors: ['SVG content must be a non-empty string'] };
  }

  const trimmed = svg.trim();

  if (!/^<svg(?:\s|>)/.test(trimmed) || !trimmed.endsWith('</svg>')) {
    errors.push('SVG must start with <svg ...> and end with </svg>');
  }

  checkForbiddenChars(trimmed, errors);

  if (/<!(?:doctype|entity)\b/i.test(trimmed)) {
    errors.push('Forbidden XML DTD/ENTITY declaration detected');
  }
  if (trimmed.includes('<![CDATA[') || trimmed.includes(']]>')) {
    errors.push('Forbidden CDATA section or ]]> sequence detected');
  }
  if (trimmed.includes('<?')) {
    errors.push('Forbidden XML processing instruction detected');
  }

  const stack: string[] = [];
  let svgRootCount = 0;
  let rootHasValidXmlns = false;
  let rootClosed = false;
  let i = 0;
  const len = trimmed.length;

  while (i < len) {
    const ch = trimmed.charAt(i);

    if (ch !== '<') {
      const nextTag = trimmed.indexOf('<', i);
      const textChunk = nextTag === -1 ? trimmed.slice(i) : trimmed.slice(i, nextTag);
      if (textChunk.includes('>')) {
        errors.push('Unescaped ">" found in XML text node');
      }
      if (stack.length === 0 && textChunk.trim().length > 0) {
        errors.push('Unexpected text content outside root <svg> element');
      }
      checkEntities(textChunk, 'text node', errors);
      const currentParent = stack[stack.length - 1];
      if (currentParent !== undefined && currentParent.toLowerCase() === 'style') {
        checkStyleContent(decodeNumericAndNamedEntities(textChunk), errors);
      }
      i = nextTag === -1 ? len : nextTag;
      continue;
    }

    // XML comment <!-- ... -->
    if (trimmed.startsWith('<!--', i)) {
      const endComment = trimmed.indexOf('-->', i + 4);
      if (endComment === -1) {
        errors.push('Unclosed XML comment');
        break;
      }
      const body = trimmed.slice(i + 4, endComment);
      if (body.includes('--')) {
        errors.push('Invalid "--" inside XML comment');
      }
      i = endComment + 3;
      continue;
    }

    // Closing tag </name>
    if (trimmed.startsWith('</', i)) {
      const closeEnd = trimmed.indexOf('>', i + 2);
      if (closeEnd === -1) {
        errors.push('Unclosed closing tag');
        break;
      }
      const closeName = trimmed.slice(i + 2, closeEnd).trim();
      if (!XML_NAME_PATTERN.test(closeName)) {
        errors.push(`Malformed closing tag "</${closeName}>"`);
      } else {
        const expected = stack.pop();
        if (expected !== closeName) {
          errors.push(
            `Mismatched closing tag "</${closeName}>" (expected ${expected === undefined ? 'none' : `"</${expected}>"`})`,
          );
        }
        if (stack.length === 0) {
          rootClosed = true;
        }
      }
      i = closeEnd + 1;
      continue;
    }

    // Opening or self-closing tag
    if (rootClosed) {
      errors.push('Unexpected element after closing </svg> tag');
      break;
    }

    // Parse tag name
    let cursor = i + 1;
    while (cursor < len && !/[\s/>]/.test(trimmed.charAt(cursor))) {
      cursor += 1;
    }
    const tagName = trimmed.slice(i + 1, cursor);
    if (!XML_NAME_PATTERN.test(tagName)) {
      errors.push(`Malformed opening tag name "${tagName}"`);
      break;
    }

    const tagNameLower = tagName.toLowerCase();
    if (FORBIDDEN_TAGS.has(tagNameLower)) {
      errors.push(`Forbidden SVG/HTML element <${tagName}> detected`);
    }

    if (stack.length === 0 && tagName !== 'svg') {
      errors.push(`Root element must be <svg>, found <${tagName}>`);
    }
    if (tagNameLower === 'svg') {
      svgRootCount += 1;
      if (svgRootCount > 1) {
        errors.push('Nested or multiple <svg> elements are not permitted');
      }
    }

    // Parse attributes until '>' or '/>'
    const seenAttrs = new Set<string>();
    let selfClosing = false;
    let tagFinished = false;

    while (cursor < len) {
      while (cursor < len && /\s/.test(trimmed.charAt(cursor))) {
        cursor += 1;
      }
      if (cursor >= len) {
        errors.push(`Unclosed opening tag <${tagName}>`);
        break;
      }

      if (trimmed.charAt(cursor) === '>') {
        cursor += 1;
        tagFinished = true;
        break;
      }
      if (trimmed.startsWith('/>', cursor)) {
        selfClosing = true;
        cursor += 2;
        tagFinished = true;
        break;
      }

      // Attribute name
      const attrStart = cursor;
      while (cursor < len && !/[\s=/>]/.test(trimmed.charAt(cursor))) {
        cursor += 1;
      }
      const attrName = trimmed.slice(attrStart, cursor);
      if (!XML_NAME_PATTERN.test(attrName)) {
        errors.push(`Malformed attribute name "${attrName}" on <${tagName}>`);
        break;
      }
      if (seenAttrs.has(attrName)) {
        errors.push(`Duplicate attribute "${attrName}" on <${tagName}>`);
      }
      seenAttrs.add(attrName);

      while (cursor < len && /\s/.test(trimmed.charAt(cursor))) {
        cursor += 1;
      }
      if (trimmed.charAt(cursor) !== '=') {
        errors.push(`Attribute "${attrName}" on <${tagName}> is missing "="`);
        break;
      }
      cursor += 1;

      while (cursor < len && /\s/.test(trimmed.charAt(cursor))) {
        cursor += 1;
      }
      const quote = trimmed.charAt(cursor);
      if (quote !== '"' && quote !== "'") {
        errors.push(`Attribute "${attrName}" on <${tagName}> must be quoted`);
        break;
      }
      cursor += 1;

      const valStart = cursor;
      const valEnd = trimmed.indexOf(quote, valStart);
      if (valEnd === -1) {
        errors.push(`Unclosed quote for attribute "${attrName}" on <${tagName}>`);
        break;
      }
      const rawVal = trimmed.slice(valStart, valEnd);
      if (rawVal.includes('<')) {
        errors.push(`Unescaped "<" in attribute "${attrName}" on <${tagName}>`);
      }

      if (tagName === 'svg' && attrName === 'xmlns' && rawVal === SVG_XMLNS) {
        rootHasValidXmlns = true;
      }

      checkAttributeSafety(tagNameLower, attrName, rawVal, errors);
      cursor = valEnd + 1;
    }

    if (!tagFinished) {
      break;
    }

    if (!selfClosing) {
      stack.push(tagName);
    } else if (stack.length === 0) {
      rootClosed = true;
    }

    i = cursor;
  }

  if (stack.length > 0) {
    errors.push(`Unclosed SVG element(s): ${stack.map((t) => `<${t}>`).join(', ')}`);
  }

  if (svgRootCount !== 1) {
    errors.push(`Expected exactly 1 <svg> root element, found ${svgRootCount}`);
  }

  if (!rootHasValidXmlns) {
    errors.push(`Root <svg> element must declare xmlns="${SVG_XMLNS}"`);
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true };
}
