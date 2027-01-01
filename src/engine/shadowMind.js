export function stripRepetitionLoops(raw) {
  let t = stripRepetitionLoops(raw);
  if (!t) return '';
  // Collapse repeated phrases inside a single utterance (e.g. "A. A. A." -> "A.")
  t = t.replace(/(\b.{8,80}?[.!?]?)(\s+\1){1,}/gi, '$1');
  // Drop if >60% words are duplicates of a single short phrase
  const words = t.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length >= 6) {
    const uniq = new Set(words);
    if (uniq.size / words.length < 0.35) return '';
  }
  return t.trim();
}

export function isNearDuplicate(a, b) {
  if (!a || !b) return false;
  const s1 = a.toLowerCase().replace(/[^a-z0-9\u0900-\u097f\s]/g, '').trim();
  const s2 = b.toLowerCase().replace(/[^a-z0-9\u0900-\u097f\s]/g, '').trim();
  if (!s1 || !s2) return false;
  if (s1 === s2 || s1.includes(s2) || s2.includes(s1)) return true;
  const w1 = new Set(s1.split(/\s+/));
  const w2 = new Set(s2.split(/\s+/));
  let overlap = 0;
  for (const w of w1) if (w2.has(w)) overlap++;
  return overlap / Math.max(w1.size, w2.size) >= 0.72;
}
// ShadowMind v2 - India-First On-Device AI (Hindi + Hinglish + English)
const STOP_WORDS = new Set([
  'the', 'is', 'at', 'which', 'on', 'a', 'an', 'and', 'or', 'for', 'to', 'of',
  'in', 'with', 'that', 'this', 'it', 'you', 'your', 'me', 'my', 'we', 'our',
  'can', 'could', 'would', 'should', 'do', 'does', 'did', 'have', 'has', 'had',
  'are', 'was', 'were', 'be', 'been', 'about', 'from', 'as', 'by', 'into', 'so',
  'just', 'really', 'very', 'like', 'know', 'think', 'going', 'gonna', 'want',
  'hai', 'hain', 'tha', 'thi', 'aur', 'par', 'mein', 'ko', 'ka', 'ki',
  'ke', 'se', 'ye', 'woh', 'toh', 'bhi', 'nahi', 'kar', 'kya', 'hum', 'aap'
]);

const INTENT_RULES = [
  {
    tag: 'ACTION',
    weight: 4.5,
    patterns: [
      /\b(i will|i'll|we will|we'll|we need to|need to|have to|make sure|follow up|send over|share the|schedule|set up|let's do|todo|action item|by tomorrow|by friday|next week|assign|deliver|prepare|review)\b/i,
      /\b(bhej dunga|bhej denge|kar dunga|karna hai|karna padega|kal tak|sham tak|share kar|send kar|schedule kar|milte hain)\b/i
    ]
  },
  {
    tag: 'DECISION',
    weight: 4.2,
    patterns: [
      /\b(decided|we agreed|let's go with|finalized|approved|confirmed|locked in|moving forward with|settled on|conclusion|official)\b/i,
      /\b(final hai|final kar|lock kar|done hai|theek hai done|agree karte|approve ho gaya|pakka hai)\b/i
    ]
  },
  {
    tag: 'RISK',
    weight: 4.0,
    patterns: [
      /\b(problem|issue|blocker|blocked|delay|delayed|risk|concern|worried|too expensive|can't|cannot|broken|bug|fail|failed|bottleneck|challenge|stuck|warning)\b/i,
      /\b(dikkat|problem hai|issue hai|delay hoga|mehnga|mushkil|atak gaya|nahi ho payega|risk hai|tension)\b/i
    ]
  },
  {
    tag: 'METRIC',
    weight: 3.5,
    patterns: [
      /(\$|rs\.?|inr|usd|\u20B9|\d+%|\d+x|\b\d+\s*(million|billion|lakh|lakhs|crore|crores|hazaar|thousand|k\b|users|clients|customers|days|weeks|months|hours|minutes|din|mahine|saal)\b)/i
    ]
  },
  {
    tag: 'QUESTION',
    weight: 3.0,
    patterns: [
      /\?/,
      /^(what|why|how|when|where|who|which|can you|could you|would you|do you|are you|is there|should we)\b/i,
      /\b(kya hoga|kaise karenge|kab tak|kitna lagega|kitne ka|kyun)\b/i
    ]
  }
];

export function tokenize(text) {
  return (text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s%$\u20B9]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));
}

export function cleanSpeechText(raw) {
  let t = stripRepetitionLoops(raw);
  // Drop common Whisper hallucinations
  if (/^(subtitles by|amara\.org|thank you for watching|please subscribe|music|applause|\[.*\]|\(.*\))$/i.test(t)) {
    return '';
  }
  t = t.replace(/\b(um+|uh+|er+|ah+|hmm+|you know,|i mean,|matlab,|basically,)\b/gi, '');
  // Remove consecutive stutter/duplicate words ("the the" -> "the")
  t = t.replace(/\b([a-zA-Z]+)(?:\s+\1\b)+/gi, '$1');
  // Fix common Indian/tech ASR spelling slips
  const fixes = [
    [/\b(whats app|what's app)\b/gi, 'WhatsApp'],
    [/\b(linked in)\b/gi, 'LinkedIn'],
    [/\b(you tube)\b/gi, 'YouTube'],
    [/\b(chat gpt)\b/gi, 'ChatGPT'],
    [/\b(lacks|lacs)\b/gi, 'lakhs'],
    [/\b(crores?|karor)\b/gi, 'crore'],
    [/\b(rupees|rupee)\b/gi, '\u20B9'],
    [/\b(saas|sas)\b/gi, 'SaaS'],
    [/\b(api|a\.p\.i)\b/gi, 'API'],
    [/\b(ai|a\.i)\b/gi, 'AI'],
  ];
  for (const [rx, rep] of fixes) t = t.replace(rx, rep);
  t = t.replace(/\s{2,}/g, ' ').replace(/\s+([,.!?])/g, '$1').trim();
  if (t.length > 0 && /^[a-z]/.test(t)) {
    t = t.charAt(0).toUpperCase() + t.slice(1);
  }
  return t;
}

export function extractEntities(text) {
  const entities = [];
  const patterns = [
    /(?:\$|\u20B9|rs\.?\s*|inr\s*)\d[\d,.]*(?:\s*(?:k|m|b|lakh|lakhs|crore|crores|million|billion))?/gi,
    /\b\d+(?:\.\d+)?(?:\s*%|\s*x\b|\s*(?:lakh|lakhs|crore|crores|hazaar)\b)/gi,
    /\b\d+\s*(?:days?|weeks?|months?|years?|hours?|mins?|users?|clients?|din|mahine)\b/gi,
    /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today|next week|kal|parso|q[1-4])\b/gi
  ];
  for (const rx of patterns) {
    const matches = text.match(rx);
    if (matches) {
      for (const m of matches) {
        const clean = m.trim();
        if (clean && !entities.includes(clean)) entities.push(clean);
      }
    }
  }
  return entities.slice(0, 5);
}

export function analyzeUtterance(rawText, existingBullets = []) {
  const text = cleanSpeechText(rawText);
  if (!text) return null;

  const last = existingBullets[existingBullets.length - 1];
  if (existingBullets.slice(-3).some((b) => isNearDuplicate(b.text, text))) return null;

  let primaryTag = 'POINT';
  let tagWeight = 1.0;
  const matchedTags = [];

  for (const rule of INTENT_RULES) {
    if (rule.patterns.some((rx) => rx.test(text))) {
      matchedTags.push(rule.tag);
      if (rule.weight > tagWeight) {
        tagWeight = rule.weight;
        primaryTag = rule.tag;
      }
    }
  }

  const entities = extractEntities(text);
  const tokens = tokenize(text);
  let importance = tagWeight + Math.min(3, entities.length * 1.2) + Math.min(2, tokens.length * 0.15);
  importance = Math.min(10, Number(importance.toFixed(1)));

  return { text, tag: primaryTag, tags: matchedTags.length ? matchedTags : ['POINT'], entities, importance };
}

export function buildExecutiveBrief(bullets) {
  if (!bullets || bullets.length === 0) {
    return { takeaways: [], actions: [], decisions: [], risks: [], metrics: [], questions: [], topics: [], autoTitle: '' };
  }

  const df = new Map();
  const docTokens = bullets.map((b) => {
    const toks = tokenize(b.text);
    const uniq = new Set(toks);
    for (const t of uniq) df.set(t, (df.get(t) || 0) + 1);
    return toks;
  });

  const N = bullets.length;
  const wordImportance = new Map();
  for (const [word, count] of df.entries()) {
    const idf = Math.log(1 + N / (1 + count));
    wordImportance.set(word, count * (0.6 + idf));
  }

  const topics = [...wordImportance.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([w]) => (/^[a-z]/.test(w) ? w.charAt(0).toUpperCase() + w.slice(1) : w));

  const scored = bullets.map((b, idx) => {
    const toks = docTokens[idx];
    let tfidfSum = 0;
    for (const t of toks) tfidfSum += wordImportance.get(t) || 0;
    const avgTfidf = toks.length ? tfidfSum / Math.sqrt(toks.length) : 0;
    const baseImp = b.importance || 2;
    const recencyBoost = idx >= N - 3 ? 0.6 : 0;
    return { bullet: b, score: avgTfidf + baseImp + recencyBoost };
  });

  const takeaways = [...scored].sort((a, b) => b.score - a.score).slice(0, 4).map((x) => x.bullet);
  const hasTag = (b, tag) => b.tag === tag || (Array.isArray(b.tags) && b.tags.includes(tag));

  const actions = bullets.filter((b) => hasTag(b, 'ACTION'));
  const decisions = bullets.filter((b) => hasTag(b, 'DECISION'));
  const risks = bullets.filter((b) => hasTag(b, 'RISK'));
  const questions = bullets.filter((b) => hasTag(b, 'QUESTION'));

  const metricSet = new Set();
  for (const b of bullets) {
    const ents = b.entities?.length ? b.entities : extractEntities(b.text);
    for (const e of ents) metricSet.add(e);
  }
  const metrics = [...metricSet].slice(0, 10);
  const autoTitle = topics.length >= 2 ? topics.slice(0, 3).join(', ') : `Shadow Brief (${bullets.length} points)`;

  return { takeaways, actions, decisions, risks, metrics, questions, topics, autoTitle };
}

export function querySessionMemory(query, bullets) {
  const q = (query || '').trim().toLowerCase();
  if (!q || !bullets.length) return [];

  if (/\b(action|task|todo|follow|kaam|karna)\b/.test(q)) {
    const res = bullets.filter((b) => b.tag === 'ACTION' || b.tags?.includes('ACTION'));
    if (res.length) return res;
  }
  if (/\b(decision|agreed|final|pakka|approved)\b/.test(q)) {
    const res = bullets.filter((b) => b.tag === 'DECISION' || b.tags?.includes('DECISION'));
    if (res.length) return res;
  }
  if (/\b(risk|problem|issue|blocker|dikkat|delay)\b/.test(q)) {
    const res = bullets.filter((b) => b.tag === 'RISK' || b.tags?.includes('RISK'));
    if (res.length) return res;
  }
  if (/\b(price|cost|number|metric|date|budget|paisa|lakh|crore)\b/.test(q)) {
    const res = bullets.filter((b) => b.tag === 'METRIC' || (b.entities && b.entities.length > 0));
    if (res.length) return res;
  }
  if (/\b(question|asked|sawaal)\b/.test(q)) {
    const res = bullets.filter((b) => b.tag === 'QUESTION' || b.tags?.includes('QUESTION'));
    if (res.length) return res;
  }

  const qTokens = tokenize(q);
  if (!qTokens.length) return bullets.filter((b) => b.text.toLowerCase().includes(q));

  return bullets
    .map((b) => {
      const bText = b.text.toLowerCase();
      let score = 0;
      for (const qt of qTokens) {
        if (bText.includes(qt)) score += 3;
        else if (qt.length > 3 && bText.includes(qt.slice(0, qt.length - 1))) score += 1.5;
      }
      return { b, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((x) => x.b);
}
export function buildWhatsAppSummary(bullets, title = 'Meeting Brief') {
  const brief = buildExecutiveBrief(bullets);
  const lines = [`*${title}*`, `_Captured privately via Shadow AI_`, ''];
  if (brief.takeaways.length) {
    lines.push('*Key Takeaways:*');
    brief.takeaways.forEach((b) => lines.push(`- ${b.text}`));
    lines.push('');
  }
  if (brief.actions.length) {
    lines.push('*Action Items:*');
    brief.actions.forEach((b) => lines.push(`- [ ] ${b.text}`));
    lines.push('');
  }
  if (brief.decisions.length) {
    lines.push('*Decisions:*');
    brief.decisions.forEach((b) => lines.push(`- ${b.text}`));
    lines.push('');
  }
  if (brief.metrics.length) {
    lines.push(`*Key Numbers & Dates:* ${brief.metrics.join(' | ')}`);
  }
  return lines.join('\n').trim();
}

export function buildFollowUpEmail(bullets, title = 'Meeting Recap & Next Steps') {
  const brief = buildExecutiveBrief(bullets);
  const lines = [
    `Subject: Recap & Next Steps - ${title}`,
    '',
    'Hi Team,',
    '',
    'Thanks for the conversation today. Here is a crisp summary of what we discussed and our next steps:',
    ''
  ];
  if (brief.takeaways.length) {
    lines.push('Key Highlights:');
    brief.takeaways.forEach((b) => lines.push(`- ${b.text}`));
    lines.push('');
  }
  if (brief.actions.length) {
    lines.push('Action Items:');
    brief.actions.forEach((b) => lines.push(`- ${b.text}`));
    lines.push('');
  }
  if (brief.decisions.length) {
    lines.push('Decisions Finalized:');
    brief.decisions.forEach((b) => lines.push(`- ${b.text}`));
    lines.push('');
  }
  if (brief.risks.length) {
    lines.push('Open Risks / Blockers:');
    brief.risks.forEach((b) => lines.push(`- ${b.text}`));
    lines.push('');
  }
  lines.push('Please let me know if I missed anything.', '', 'Best regards,');
  return lines.join('\n');
}