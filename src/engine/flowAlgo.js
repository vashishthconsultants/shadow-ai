// Shadow v4.0 — Pure Deterministic Wispr Flow Dictation Engine (Zero AI Required)

const FILLER_RX = /\b(um+|uh+|er+|ah+|hmm+|you know|i mean|basically|actually|arre yaar|ek second|yeh mat likhna|don't type this)\b,?/gi;

export const DEFAULT_DICTIONARY = [
  { spoken: 'washist', exact: 'Vashishth' },
  { spoken: 'vashist', exact: 'Vashishth' },
  { spoken: 'whats app', exact: 'WhatsApp' },
  { spoken: 'linked in', exact: 'LinkedIn' },
];

export const DEFAULT_SNIPPETS = [
  { trigger: 'my email', expand: 'vashishthconsultants@gmail.com' },
  { trigger: 'my intro', expand: 'Hi, I am Paarth Vashishth, Founder of Shadow.' },
];

function escapeRx(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function applySpokenFormatting(raw, dictionary = [], snippets = []) {
  let t = (raw || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  if (/^(thank you\.?|thanks for watching\.?!|subtitles by.*|amara\.org|\[.*\]|\(.*\))$/i.test(t)) return '';
  t = t.replace(/(\b.{6,60}?[.!?।]?)(\s+\1){1,}/gi, '$1');

  // Mid-sentence self-correction ("kal subah nahi nahi shaam ko" / "Rahul backspace Rohit")
  t = t.replace(/\b\S+\s+(?:backspace|pichla word hatao)\b/gi, '');
  const selfCorrectRx = /^.*?\b(?:nahi nahi|no no|wait actually|sorry actually)\b[,.]?\s*/i;
  if (selfCorrectRx.test(t)) t = t.replace(selfCorrectRx, '');

  // Strip fillers & stutters ("main main" -> "main")
  t = t.replace(FILLER_RX, '');
  t = t.replace(/\b([a-zA-Z]+)(?:\s+\1\b)+/gi, '$1');

  // Spoken punctuation & symbols
  const symRules = [
    [/\b(new paragraph|naya paragraph)\b/gi, '\n\n'],
    [/\b(new line|nayi line)\b/gi, '\n'],
    [/\b(full stop|period)\b/gi, '.'],
    [/\b(comma)\b/gi, ','],
    [/\b(question mark)\b/gi, '?'],
    [/\b(exclamation mark)\b/gi, '!'],
    [/\b(colon)\b/gi, ':'],
    [/\s*\b(at the rate)\b\s*/gi, '@'],
    [/\s*\b(underscore)\b\s*/gi, '_'],
  ];
  for (const [rx, rep] of symRules) t = t.replace(rx, rep);

  // Voice Snippets
  for (const sn of snippets) {
    if (sn.trigger?.trim() && sn.expand?.trim()) {
      t = t.replace(new RegExp(`\\b${escapeRx(sn.trigger.trim())}\\b`, 'gi'), sn.expand.trim());
    }
  }

  // Personal Dictionary
  for (const d of dictionary) {
    if (d.spoken?.trim() && d.exact?.trim()) {
      t = t.replace(new RegExp(`\\b${escapeRx(d.spoken.trim())}\\b`, 'gi'), d.exact.trim());
    }
  }

  t = t.replace(/[ \t]{2,}/g, ' ').replace(/\s+([,.!?:])/g, '$1').trim();
  if (t.length > 0 && /^[a-z]/.test(t)) t = t.charAt(0).toUpperCase() + t.slice(1);
  return t;
}

export function applyFlowVoiceInput(currentText, rawSpeech, historyStack, dictionary, snippets) {
  const lower = (rawSpeech || '').toLowerCase().trim().replace(/[.!?।]+$/, '');
  if (!lower) return { text: currentText, history: historyStack, badge: '' };

  if (/^(undo|wapas lao|revert)$/.test(lower)) {
    if (!historyStack.length) return { text: currentText, history: historyStack, badge: 'Nothing to undo' };
    return { text: historyStack[historyStack.length - 1], history: historyStack.slice(0, -1), badge: 'Undone' };
  }

  if (/^(clear all|sab delete karo|sab hatao|delete all)$/.test(lower)) {
    return { text: '', history: [...historyStack, currentText], badge: 'Cleared' };
  }

  const delNMatch = lower.match(/^(?:delete last|pichle)\s+(\d+|two|three|four|five|do|teen|char|paanch)\s+(?:words?|shabd)/);
  if (delNMatch) {
    const map = { two: 2, three: 3, four: 4, five: 5, do: 2, teen: 3, char: 4, paanch: 5 };
    const n = Number(delNMatch[1]) || map[delNMatch[1]] || 1;
    const parts = currentText.trim().split(/\s+/);
    return { text: parts.slice(0, Math.max(0, parts.length - n)).join(' '), history: [...historyStack, currentText], badge: `Deleted ${n} words` };
  }

  if (/^(backspace|delete last word|pichla word hatao|ek word hatao)$/.test(lower)) {
    const parts = currentText.trim().split(/\s+/);
    return { text: parts.slice(0, Math.max(0, parts.length - 1)).join(' '), history: [...historyStack, currentText], badge: 'Backspace' };
  }

  if (/^(delete last sentence|pichli line hatao|last line hatao)$/.test(lower)) {
    const next = currentText.trim().replace(/[^.!?\n]+[.!?]?\s*$/, '').trim();
    return { text: next, history: [...historyStack, currentText], badge: 'Deleted line' };
  }

  const formatted = applySpokenFormatting(rawSpeech, dictionary, snippets);
  if (!formatted) return { text: currentText, history: historyStack, badge: '' };

  const sep = !currentText ? '' : formatted.startsWith('\n') ? '' : ' ';
  return {
    text: `${currentText}${sep}${formatted}`,
    history: [...historyStack.slice(-25), currentText],
    badge: 'Typed',
  };
}
