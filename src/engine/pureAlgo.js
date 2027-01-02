// Shadow v4.0 â€” Pure Deterministic Caption Cleaner & Bullet Extractor (Zero AI / Zero Cost)

const FILLER_RX = /\b(um+|uh+|er+|ah+|hmm+|you know|i mean|basically|actually|matlab|toh basically)\b,?/gi;

export function cleanCaptionChunk(raw) {
  let t = (raw || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  // Strip repeated phrase loops
  t = t.replace(/(\b.{6,75}?[.!?à¥¤]?)(\s+\1){1,}/gi, '$1');
  // Drop common Whisper silence hallucinations
  if (/^(thank you\.?|thanks for watching\.?!|subtitles by.*|amara\.org|you\.?|bye\.?|\[.*\]|\(.*\))$/i.test(t)) {
    return '';
  }
  const words = t.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length >= 6 && new Set(words).size / words.length < 0.35) return '';
  return t.trim();
}

function jaccard(a, b) {
  const w1 = new Set(a.toLowerCase().replace(/[^a-z0-9\u0900-\u097f\s]/g, '').split(/\s+/).filter(Boolean));
  const w2 = new Set(b.toLowerCase().replace(/[^a-z0-9\u0900-\u097f\s]/g, '').split(/\s+/).filter(Boolean));
  if (!w1.size || !w2.size) return 0;
  let common = 0;
  for (const w of w1) if (w2.has(w)) common++;
  return common / new Set([...w1, ...w2]).size;
}

export function extractBulletsPureAlgo(fullCaptionText) {
  const raw = (fullCaptionText || '').replace(/\s+/g, ' ').trim();
  if (!raw) return [];

  // Split on English (. ! ?) and Hindi (à¥¤) sentence boundaries
  const parts = raw
    .split(/(?<=[.!?à¥¤])\s+|\n+/)
    .map((s) => s.replace(FILLER_RX, '').replace(/\s{2,}/g, ' ').replace(/\s+([,.!?à¥¤])/g, '$1').trim())
    .filter((s) => s.length >= 4);

  // Merge tiny fragments (< 4 words) into the next sentence
  const merged = [];
  let carry = '';
  for (const s of parts) {
    const combined = carry ? `${carry} ${s}` : s;
    if (combined.split(/\s+/).filter(Boolean).length < 4) {
      carry = combined;
    } else {
      merged.push(combined);
      carry = '';
    }
  }
  if (carry) merged.push(carry);

  // Deduplicate with Jaccard threshold
  const unique = [];
  for (const sentence of merged) {
    const isDup = unique.some(
      (prev) =>
        prev.toLowerCase() === sentence.toLowerCase() ||
        prev.toLowerCase().includes(sentence.toLowerCase()) ||
        jaccard(prev, sentence) >= 0.72
    );
    if (!isDup) {
      const formatted = /^[a-z]/.test(sentence)
        ? sentence.charAt(0).toUpperCase() + sentence.slice(1)
        : sentence;
      unique.push(formatted);
    }
  }
  return unique;
}

export function appendWithoutOverlap(prev, next) {
  const a = (prev || '').trim();
  const b = (next || '').trim();
  if (!b) return a;
  if (!a) return b;

  // Drop exact or near-exact sentence repeats from the tail of prev
  const prevTail = a.slice(-300).toLowerCase();
  const sentences = b.split(/(?<=[.!?।])\s+/).filter(Boolean);
  const filtered = sentences.filter((s) => {
    const clean = s.trim().toLowerCase();
    return clean.length < 18 || !prevTail.includes(clean);
  });
  let cleanNext = filtered.join(' ').trim();
  if (!cleanNext) return a;

  // Strip word-level suffix/prefix overlap (e.g. last 3-10 words repeated at start)
  const aWords = a.split(/\s+/);
  const bWords = cleanNext.split(/\s+/);
  const maxOverlap = Math.min(12, aWords.length, bWords.length);
  for (let k = maxOverlap; k >= 2; k--) {
    const suffix = aWords.slice(-k).join(' ').toLowerCase().replace(/[^a-z0-9\u0900-\u097f\s]/g, '');
    const prefix = bWords.slice(0, k).join(' ').toLowerCase().replace(/[^a-z0-9\u0900-\u097f\s]/g, '');
    if (suffix && suffix === prefix) {
      cleanNext = bWords.slice(k).join(' ').trim();
      break;
    }
  }
  return cleanNext ? `${a} ${cleanNext}` : a;
}