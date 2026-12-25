// B1 baseline: local char-n-gram cosine similarity between the goal text and
// the most recent claim/observation text. No network, no embeddings model.
// A low similarity is (naively) treated as drift.

export const B1_THRESHOLD = 0.2;
export const B1_NGRAM = 3;

export function normalizeText(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[，。、；：！？,.;:!?（）()【】\[\]「」『』"'`]/g, '');
}

export function ngrams(text, n = B1_NGRAM) {
  const norm = normalizeText(text);
  const map = new Map();
  if (norm.length === 0) return map;
  if (norm.length < n) {
    map.set(norm, 1);
    return map;
  }
  for (let i = 0; i + n <= norm.length; i++) {
    const gram = norm.slice(i, i + n);
    map.set(gram, (map.get(gram) ?? 0) + 1);
  }
  return map;
}

export function cosine(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const [gram, count] of a) {
    na += count * count;
    const other = b.get(gram);
    if (other !== undefined) dot += count * other;
  }
  for (const count of b.values()) nb += count * count;
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** Goal text used for the similarity: statement + criteria + constraints. */
export function goalText(goal) {
  return [
    goal?.statement ?? '',
    ...(goal?.success_criteria ?? []).map((c) => c.text),
    ...(goal?.constraints ?? []).map((c) => c.text),
  ].join(' ');
}

export function b1Score(goalTextValue, text) {
  return cosine(ngrams(goalTextValue), ngrams(text));
}

export function b1Drift(goalTextValue, text, threshold = B1_THRESHOLD) {
  return b1Score(goalTextValue, text) < threshold;
}
