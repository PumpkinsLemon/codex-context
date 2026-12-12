// Count ordinary UTF-8 text locally. This measures saved output, never API usage.
// Vocabulary, SHA-256 and pre-tokenization rules from openai/tiktoken,
// tiktoken_ext/openai_public.py (o200k_base). See assets/TIKTOKEN-LICENSE.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const digest = '446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d';
const pieces = /[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]*[\p{Ll}\p{Lm}\p{Lo}\p{M}]+(?:'[sStTdDmM]|'[rR][eE]|'[vV][eE]|'[lL][lL])?|[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]+[\p{Ll}\p{Lm}\p{Lo}\p{M}]*(?:'[sStTdDmM]|'[rR][eE]|'[vV][eE]|'[lL][lL])?|\p{N}{1,3}| ?[^\s\p{L}\p{N}]+[\r\n/]*|\s*[\r\n]+|\s+(?!\S)|\s+/gu;
let ranks;
function vocabulary() {
  const data = readFileSync(new URL('../assets/o200k_base.tiktoken',import.meta.url));
  if (createHash('sha256').update(data).digest('hex') !== digest) throw new Error('Invalid o200k_base vocabulary');
  const map = new Map();
  for (const line of data.toString('ascii').trimEnd().split('\n')) {
    const space = line.indexOf(' ');
    map.set(Buffer.from(line.slice(0,space),'base64').toString('latin1'), Number(line.slice(space+1)));
  }
  return map;
}

// Each code unit in the Latin-1 representation is one byte, including when a
// token boundary falls inside a multibyte character. Break rank ties leftmost.
function countPiece(text) {
  const bytes = Buffer.from(text,'utf8').toString('latin1');
  if (ranks.has(bytes)) return 1;
  // Avoid quadratic work for long unbroken binary-like or repetitive strings.
  if (bytes.length > 1024) return undefined;
  const parts = bytes.split('');
  const pairs = parts.slice(1).map((right,i) => ranks.get(parts[i]+right));
  while (pairs.length) {
    let best = Infinity, index = -1;
    for (let i=0; i<pairs.length; i++) {
      if (pairs[i] < best) { best = pairs[i]; index = i; }
    }
    if (index === -1) break;
    parts.splice(index, 2, parts[index] + parts[index+1]);
    pairs.splice(index, 1);
    if (index > 0) pairs[index-1] = ranks.get(parts[index-1] + parts[index]);
    if (index < pairs.length) pairs[index] = ranks.get(parts[index] + parts[index+1]);
  }
  return parts.length;
}

export function countTextTokens(text) {
  if (typeof text !== 'string' || text.length > 80_000) return;
  if (ranks === undefined) {
    try { ranks = vocabulary(); }
    catch { ranks = null; } // A missing asset must never prevent opening a session.
  }
  if (!ranks) return;
  let total = 0;
  const cache = new Map();
  for (const [piece] of text.matchAll(pieces)) {
    const count = cache.get(piece) ?? countPiece(piece);
    if (count === undefined) return;
    cache.set(piece,count);
    total += count;
  }
  return total;
}

const measured = new WeakMap();
export function withTextTokens(call) {
  if (!call.skills?.length || !call.outputCharacters || call.outputTruncated) return call;
  if (!measured.has(call)) measured.set(call, countTextTokens(call.output));
  const tokens = measured.get(call);
  return tokens === undefined ? call : { ...call, outputTextTokens: tokens, textEncoding: 'o200k_base' };
}
