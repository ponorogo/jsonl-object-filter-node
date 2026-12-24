// JSONL object filter — Node 22, standard library only.
//
// Reads the file named by the single command-line argument, splits it into
// lines on LF (0x0A) bytes only, and writes back, byte for byte plus a
// trailing \n, every line that is exactly one RFC 8259 JSON value whose
// top level is an object. Everything else is dropped. Exit code 0.
//
// The validator is a hand-rolled iterative RFC 8259 checker over raw bytes:
// no JSON.parse (which would accept invalid UTF-8 after lossy decoding and
// can stack-overflow on deeply nested values), no decoding at all, so what
// passes is the original bytes untouched. CR is ordinary JSON whitespace,
// so CRLF lines keep their CR. A UTF-8 BOM is not JSON whitespace and a
// line starting with one is dropped. Duplicate keys and out-of-range
// numbers are grammar-valid and pass.

import { readFileSync } from "node:fs";

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const LBRACE = 0x7b;
const RBRACE = 0x7d;
const LBRACKET = 0x5b;
const RBRACKET = 0x5d;
const COLON = 0x3a;
const COMMA = 0x2c;
const MINUS = 0x2d;
const PLUS = 0x2b;
const DOT = 0x2e;

// String starting at buf[i] === '"'. Returns index past the closing
// quote, or -1 if the string is not valid RFC 8259.
function scanString(buf, i, e) {
  i++; // opening quote
  while (i < e) {
    const c = buf[i];
    if (c === QUOTE) return i + 1;
    if (c === BACKSLASH) {
      i++;
      if (i >= e) return -1;
      const esc = buf[i];
      if (
        esc === QUOTE || esc === BACKSLASH || esc === 0x2f || // " \ /
        esc === 0x62 || esc === 0x66 || esc === 0x6e || // b f n
        esc === 0x72 || esc === 0x74 // r t
      ) {
        i++;
      } else if (esc === 0x75) {
        // uXXXX — any four hex digits, lone surrogates included:
        // the RFC 8259 grammar permits them.
        if (i + 4 >= e) return -1;
        for (let k = 1; k <= 4; k++) {
          const h = buf[i + k];
          const hex =
            (h >= 0x30 && h <= 0x39) ||
            (h >= 0x41 && h <= 0x46) ||
            (h >= 0x61 && h <= 0x66);
          if (!hex) return -1;
        }
        i += 5;
      } else {
        return -1;
      }
      continue;
    }
    if (c < 0x20) return -1; // raw control character
    if (c < 0x80) {
      i++;
      continue;
    }
    // Multi-byte UTF-8: strict validation (no overlong forms, no
    // UTF-8-encoded surrogates, nothing above U+10FFFF, no truncation).
    let cont;
    let lo = 0x80;
    let hi = 0xbf;
    if (c >= 0xc2 && c <= 0xdf) {
      cont = 1;
    } else if (c === 0xe0) {
      cont = 2; lo = 0xa0;
    } else if (c >= 0xe1 && c <= 0xec) {
      cont = 2;
    } else if (c === 0xed) {
      cont = 2; hi = 0x9f;
    } else if (c >= 0xee && c <= 0xef) {
      cont = 2;
    } else if (c === 0xf0) {
      cont = 3; lo = 0x90;
    } else if (c >= 0xf1 && c <= 0xf3) {
      cont = 3;
    } else if (c === 0xf4) {
      cont = 3; hi = 0x8f;
    } else {
      return -1; // 0x80-0xc1 or 0xf5-0xff can never lead
    }
    if (i + cont >= e) return -1;
    const c1 = buf[i + 1];
    if (c1 < lo || c1 > hi) return -1;
    for (let k = 2; k <= cont; k++) {
      const ck = buf[i + k];
      if (ck < 0x80 || ck > 0xbf) return -1;
    }
    i += cont + 1;
  }
  return -1; // unterminated string
}

// Number grammar: -?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?
// Magnitude is irrelevant; only the grammar decides.
function scanNumber(buf, i, e) {
  if (buf[i] === MINUS) i++;
  if (i >= e) return -1;
  const c = buf[i];
  if (c === 0x30) {
    i++;
  } else if (c >= 0x31 && c <= 0x39) {
    i++;
    while (i < e && buf[i] >= 0x30 && buf[i] <= 0x39) i++;
  } else {
    return -1;
  }
  if (i < e && buf[i] === DOT) {
    i++;
    if (i >= e || buf[i] < 0x30 || buf[i] > 0x39) return -1;
    while (i < e && buf[i] >= 0x30 && buf[i] <= 0x39) i++;
  }
  if (i < e && (buf[i] === 0x65 || buf[i] === 0x45)) {
    i++;
    if (i < e && (buf[i] === PLUS || buf[i] === MINUS)) i++;
    if (i >= e || buf[i] < 0x30 || buf[i] > 0x39) return -1;
    while (i < e && buf[i] >= 0x30 && buf[i] <= 0x39) i++;
  }
  return i;
}

function scanLiteral(buf, i, e, word) {
  if (i + word.length > e) return -1;
  for (let k = 0; k < word.length; k++) {
    if (buf[i + k] !== word.charCodeAt(k)) return -1;
  }
  return i + word.length;
}

// What the innermost container expects next.
const KEY_OR_END = 0;
const KEY = 1;
const COLON_MODE = 2;
const VALUE = 3;
const VALUE_OR_END = 4;
const COMMA_OR_END = 5;

// Shared container stack (closing byte per open container), grown by
// doubling; a typed array + depth index beats Array push/pop when a
// line nests millions deep. Reset per line via depth = 0.
let stack = new Uint8Array(1024);

// Validate one line buf[s..e). Returns true iff it is ws* object ws*.
function isObjectLine(buf, s, e) {
  let i = s;
  while (i < e) {
    const c = buf[i];
    if (c === 0x20 || c === 0x09 || c === 0x0d) i++;
    else break;
  }
  if (i >= e || buf[i] !== LBRACE) return false;

  // Iterative container walk, so nesting depth is bounded only by
  // line size, never by the JS call stack.
  let depth = 0;
  stack[depth++] = RBRACE;
  let mode = KEY_OR_END;
  i++; // consume '{'

  for (;;) {
    while (i < e) {
      const c = buf[i];
      if (c === 0x20 || c === 0x09 || c === 0x0d) i++;
      else break;
    }
    if (i >= e) return false;
    const c = buf[i];

    if (mode === KEY_OR_END || mode === KEY) {
      if (c === RBRACE && mode === KEY_OR_END) {
        i++;
        if (--depth === 0) break;
        mode = COMMA_OR_END;
        continue;
      }
      if (c !== QUOTE) return false;
      i = scanString(buf, i, e);
      if (i < 0) return false;
      mode = COLON_MODE;
      continue;
    }

    if (mode === COLON_MODE) {
      if (c !== COLON) return false;
      i++;
      mode = VALUE;
      continue;
    }

    if (mode === COMMA_OR_END) {
      if (c === COMMA) {
        i++;
        mode = stack[depth - 1] === RBRACE ? KEY : VALUE;
        continue;
      }
      if (c === stack[depth - 1]) {
        i++;
        if (--depth === 0) break;
        continue; // still COMMA_OR_END in the parent
      }
      return false;
    }

    // mode === VALUE or VALUE_OR_END
    if (c === RBRACKET && mode === VALUE_OR_END) {
      i++;
      if (--depth === 0) break;
      mode = COMMA_OR_END;
      continue;
    }
    if (c === LBRACE) {
      i++;
      if (depth === stack.length) {
        const grown = new Uint8Array(depth * 2);
        grown.set(stack);
        stack = grown;
      }
      stack[depth++] = RBRACE;
      mode = KEY_OR_END;
      continue;
    }
    if (c === LBRACKET) {
      i++;
      if (depth === stack.length) {
        const grown = new Uint8Array(depth * 2);
        grown.set(stack);
        stack = grown;
      }
      stack[depth++] = RBRACKET;
      mode = VALUE_OR_END;
      continue;
    }
    if (c === QUOTE) {
      i = scanString(buf, i, e);
    } else if (c === 0x74) { // t
      i = scanLiteral(buf, i, e, "true");
    } else if (c === 0x66) { // f
      i = scanLiteral(buf, i, e, "false");
    } else if (c === 0x6e) { // n
      i = scanLiteral(buf, i, e, "null");
    } else if (c === MINUS || (c >= 0x30 && c <= 0x39)) {
      i = scanNumber(buf, i, e);
    } else {
      return false;
    }
    if (i < 0) return false;
    mode = COMMA_OR_END;
  }

  while (i < e) {
    const c = buf[i];
    if (c === 0x20 || c === 0x09 || c === 0x0d) i++;
    else break;
  }
  return i === e;
}

function main() {
  let data;
  try {
    data = readFileSync(process.argv[2]);
  } catch {
    return; // unreadable input: no output, still exit 0
  }

  // Collect passing [start, end) ranges, then copy them into one buffer.
  const ranges = [];
  let total = 0;
  let start = 0;
  for (;;) {
    let idx = data.indexOf(0x0a, start);
    const last = idx === -1;
    if (last) idx = data.length;
    if (idx > start && isObjectLine(data, start, idx)) {
      total += idx - start + 1;
      if (ranges.length && ranges[ranges.length - 1] === start - 1) {
        // Previous passing line ended at the LF right before this
        // line, so that LF is already the output separator: extend
        // the previous range over both lines (and the LF between)
        // instead of copying line by line. A file of millions of
        // tiny objects then copies as one range.
        ranges[ranges.length - 1] = idx;
      } else {
        ranges.push(start, idx);
      }
    }
    if (last) break;
    start = idx + 1;
  }
  if (ranges.length === 0) return;
  const out = Buffer.allocUnsafe(total);
  let pos = 0;
  for (let r = 0; r < ranges.length; r += 2) {
    const s = ranges[r];
    const e = ranges[r + 1];
    data.copy(out, pos, s, e);
    pos += e - s;
    out[pos++] = 0x0a;
  }
  process.stdout.write(out);
}

main();
