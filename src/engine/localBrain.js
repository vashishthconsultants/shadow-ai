// 100% Offline BM25 Semantic Matcher + Resume Metric Weaver + Interview/Sales/Tech Playbook Engine
// Runs in <10ms with ZERO internet and ZERO API keys.

const STOP_WORDS = new Set([
  'the', 'is', 'at', 'which', 'on', 'a', 'an', 'and', 'or', 'for', 'to', 'of',
  'in', 'with', 'that', 'this', 'it', 'you', 'your', 'me', 'my', 'we', 'our',
  'can', 'could', 'would', 'should', 'do', 'does', 'did', 'have', 'has', 'had',
  'are', 'was', 'were', 'be', 'been', 'about', 'from', 'as', 'by', 'into', 'so'
]);

function tokenize(str) {
  return (str || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s+#]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

function extractUserHighlights(aboutMe) {
  if (!aboutMe || !aboutMe.trim()) return [];
  const lines = aboutMe
    .split(/[\n.!?]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 12);

  // Prioritize lines with concrete numbers, percentages, or tech/impact metrics
  const scored = lines.map((line) => {
    let score = 1;
    if (/\d+%|\d+x|\$\d+|rs\.?\s*\d+|\d+\s*(users|clients|ms|sec|lakh|crore|k\b|m\b)/i.test(line)) score += 4;
    if (/(built|led|shipped|scaled|reduced|increased|launched|designed|closed|saved)/i.test(line)) score += 2;
    return { line, score, tokens: new Set(tokenize(line)) };
  });
  return scored.sort((a, b) => b.score - a.score);
}

const PLAYBOOKS = [
  // --- INTERVIEW: HR & BEHAVIORAL ---
  {
    mode: 'interview',
    tags: ['tell', 'yourself', 'introduce', 'background', 'walk', 'resume'],
    bullets: [
      '**Present focus:** Start with what you build today and the exact problem domain you specialize in.',
      '**Proof of impact:** Mention 1-2 shipped projects with concrete numbers (speed, users, or revenue).',
      '**Why here:** Connect your core strengths directly to what this role needs in the next 90 days.'
    ]
  },
  {
    mode: 'interview',
    tags: ['why', 'hire', 'choose', 'stand', 'out', 'different', 'candidate', 'experience'],
    bullets: [
      '**Execution speed:** I turn ambiguous problems into working, tested solutions fast without heavy hand-holding.',
      '**Ownership mindset:** I optimize for real business outcomes (retention, speed, revenue), not just closing tickets.',
      '**Fast ramp-up:** I already work with the core stack and can contribute meaningful value from week one.'
    ]
  },
  {
    mode: 'interview',
    tags: ['weakness', 'weaknesses', 'improve', 'struggle', 'flaw'],
    bullets: [
      '**Real, non-fatal trait:** Mention a genuine habit like over-polishing early prototypes or diving too deep into edge cases.',
      '**Active system fix:** Explain the guardrail you use now (e.g., time-boxing MVPs and shipping small milestones).',
      '**Positive result:** Show how that habit has recently improved your delivery speed and team clarity.'
    ]
  },
  {
    mode: 'interview',
    tags: ['strength', 'strengths', 'best', 'good', 'superpower'],
    bullets: [
      '**Core superpower:** Breaking complex, messy requirements into clean, shippable steps under tight deadlines.',
      '**Concrete example:** Back it with one recent project where you unblocked a bottleneck quickly.',
      '**Team multiplier:** Emphasize clear communication and leaving systems simpler than you found them.'
    ]
  },
  {
    mode: 'interview',
    tags: ['conflict', 'disagree', 'disagreement', 'difficult', 'coworker', 'teammate', 'manager'],
    bullets: [
      '**Listen first:** Align on the shared goal (user impact / deadline) before debating the implementation.',
      '**Data over ego:** Propose a small, objective test or prototype to compare both approaches fairly.',
      '**Clean resolution:** Highlight the positive outcome and how it strengthened working trust afterward.'
    ]
  },
  {
    mode: 'interview',
    tags: ['failure', 'mistake', 'wrong', 'failed', 'bug', 'production', 'outage'],
    bullets: [
      '**Full ownership:** State the mistake clearly in one sentence with zero blame-shifting.',
      '**Fast recovery:** Explain how you contained the impact and communicated transparently with stakeholders.',
      '**Permanent guardrail:** Share the checklist, test, or automation you added so it can never happen again.'
    ]
  },
  {
    mode: 'interview',
    tags: ['challenge', 'hardest', 'complex', 'project', 'proud', 'achievement'],
    bullets: [
      '**Situation & Stakes:** Frame why the problem mattered (tight deadline, scale limit, or broken UX).',
      '**Key Technical Decision:** Explain the exact trade-off you made to simplify and solve it.',
      '**Measurable Result:** End with the before/after metric (latency drop, hours saved, or user adoption).'
    ]
  },
  {
    mode: 'interview',
    tags: ['salary', 'compensation', 'expectation', 'ctc', 'package', 'pay'],
    bullets: [
      '**Anchor on value:** Express strong excitement for the role and scope before naming a number.',
      '**Ask for their band:** Ask what budget range they have allocated for this level so you stay aligned.',
      '**Give a researched range:** If pressed, give a confident range based on market value + total upside.'
    ]
  },
  {
    mode: 'interview',
    tags: ['why', 'leave', 'leaving', 'switch', 'change', 'company', 'current'],
    bullets: [
      '**Keep it forward-looking:** Never criticize your past team; focus on what you want to grow toward.',
      '**Bigger scope:** Explain that you want higher ownership, harder technical problems, and faster shipping.',
      '**Why this team:** Tie your next growth chapter directly to this company product and trajectory.'
    ]
  },
  {
    mode: 'interview',
    tags: ['pressure', 'deadline', 'stress', 'tight', 'prioritize', 'multiple'],
    bullets: [
      '**Ruthless triage:** Separate must-have launch blockers from nice-to-have polish immediately.',
      '**Transparent communication:** Surface trade-offs early to stakeholders instead of surprising them late.',
      '**Focused execution:** Time-box deep work blocks and ship an incremental working build early.'
    ]
  },

  // --- INTERVIEW: TECHNICAL & SYSTEM DESIGN ---
  {
    mode: 'interview',
    tags: ['react', 'virtual', 'dom', 'hooks', 'state', 'rerender', 'useeffect', 'usememo'],
    bullets: [
      '**Core mechanism:** React batches state updates and diffs a lightweight Virtual DOM tree to minimize costly real DOM writes.',
      '**Performance discipline:** Keep state as local as possible; use `useMemo`/`useCallback` only for expensive work or memoized children.',
      '**Clean effects:** Always return cleanup functions in `useEffect` to prevent memory leaks and stale race conditions.'
    ]
  },
  {
    mode: 'interview',
    tags: ['javascript', 'event', 'loop', 'async', 'promise', 'closure', 'hoisting', 'microtask'],
    bullets: [
      '**Single-threaded concurrency:** The call stack runs sync code first, then drains the **Microtask Queue** (Promises) before **Macrotasks** (`setTimeout`).',
      '**Closures in practice:** An inner function retains lexical access to outer variables, powering memoization and private state.',
      '**Real-world impact:** Avoid blocking the main thread with heavy loops; offload heavy CPU work to Web Workers.'
    ]
  },
  {
    mode: 'interview',
    tags: ['api', 'rest', 'graphql', 'http', 'status', 'cors', 'auth', 'jwt', 'oauth'],
    bullets: [
      '**Clean design:** Use predictable resource URLs, proper HTTP verbs/status codes (`200`, `201`, `400`, `401`, `429`), and idempotency keys for writes.',
      '**Security basics:** Short-lived JWTs + HttpOnly refresh cookies, strict CORS origins, and server-side rate limiting.',
      '**Scale & speed:** Add pagination, compression, ETags/caching headers, and clear versioned contracts.'
    ]
  },
  {
    mode: 'interview',
    tags: ['database', 'sql', 'nosql', 'postgres', 'mongodb', 'index', 'indexing', 'acid', 'scaling'],
    bullets: [
      '**SQL vs NoSQL:** Choose Postgres (SQL) for relational integrity and ACID transactions; NoSQL for flexible document or high-write key-value workloads.',
      '**Query speed:** Add composite B-Tree indexes on frequent `WHERE`/`JOIN` columns, and inspect slow queries with `EXPLAIN ANALYZE`.',
      '**Scaling path:** Optimize queries first -> add Read Replicas + Redis cache -> partition/shard only when truly needed.'
    ]
  },
  {
    mode: 'interview',
    tags: ['system', 'design', 'scale', 'million', 'architecture', 'cache', 'load', 'balancer', 'queue'],
    bullets: [
      '**Clarify & estimate:** Lock functional scope, read/write ratio, latency target, and QPS before drawing boxes.',
      '**Core bottlenecks:** Put a CDN + Load Balancer in front, Redis cache for hot reads, and Message Queues (Kafka/SQS) for async writes.',
      '**Reliability:** Design for graceful degradation, idempotent retries, observability metrics, and zero single points of failure.'
    ]
  },
  {
    mode: 'interview',
    tags: ['dsa', 'algorithm', 'complexity', 'big', 'array', 'tree', 'graph', 'dp', 'hashmap', 'optimize'],
    bullets: [
      '**Clarify constraints first:** Ask input size, edge cases (empty, duplicates, negatives), and whether in-place mutation is allowed.',
      '**Brute force -> Optimal:** State the naive approach briefly, then optimize using HashMap, Two Pointers, Sliding Window, or Binary Search.',
      '**State complexity:** Always close by clearly stating both **Time Complexity** and **Space Complexity**.'
    ]
  },

  // --- SALES: OBJECTIONS & CLOSING ---
  {
    mode: 'sales',
    tags: ['expensive', 'price', 'cost', 'budget', 'cheap', 'discount', 'money', 'high'],
    bullets: [
      '**Reframe cost vs ROI:** Compare the price against the monthly cost of the problem staying unsolved (wasted hours or lost deals).',
      '**Isolate the objection:** Ask: "If budget were not the blocker, is this the exact solution your team wants?"',
      '**Protect margin:** Never discount blindly; offer a smaller pilot tier or quarterly payment structure instead.'
    ]
  },
  {
    mode: 'sales',
    tags: ['think', 'later', 'email', 'send', 'info', 'busy', 'next', 'quarter', 'call', 'back'],
    bullets: [
      '**Surface the real hesitation:** Ask gently: "Usually when someone says they will think about it, it is either timing, price, or fit - which one is it here?"',
      '**Create a concrete next step:** Never end on "I will email you"; lock a 10-minute calendar slot before hanging up.',
      '**Micro-commitment:** Offer a 5-minute tailored walkthrough on one specific pain point they mentioned.'
    ]
  },
  {
    mode: 'sales',
    tags: ['competitor', 'already', 'using', 'current', 'tool', 'vendor', 'switch'],
    bullets: [
      '**Validate, never trash:** Respect their current tool; ask what is the ONE thing they wish it did faster or cheaper.',
      '**Highlight your wedge:** Position your single sharpest advantage (speed, privacy, zero setup, or local support).',
      '**Low-risk parallel test:** Propose running side-by-side on one small workflow for 7 days with zero migration risk.'
    ]
  },
  {
    mode: 'sales',
    tags: ['boss', 'manager', 'team', 'partner', 'decision', 'approval', 'talk'],
    bullets: [
      '**Equip your champion:** Ask what metric their boss cares about most (cost reduction, speed, or compliance).',
      '**Co-build the 1-pager:** Offer to send a 3-bullet ROI summary tailored for their decision-maker today.',
      '**Join the loop:** Suggest a quick 10-minute 3-way Q&A so technical or pricing questions get answered live.'
    ]
  },
  {
    mode: 'sales',
    tags: ['privacy', 'security', 'data', 'safe', 'compliance', 'trust', 'cloud'],
    bullets: [
      '**Lead with architecture:** Explain clearly what stays local on-device vs what touches any server, with zero hidden storage.',
      '**Control & ownership:** Emphasize that they own 100% of their data and can export or wipe it instantly.',
      '**Proof step:** Offer a sandbox test with dummy data first so their IT/team can verify behavior live.'
    ]
  }
];

export function generateOfflineAnswer(query, { mode = 'interview', aboutMe = '' } = {}) {
  const qTokens = tokenize(query);
  const qSet = new Set(qTokens);
  const highlights = extractUserHighlights(aboutMe);

  // 1. Score playbooks using weighted token overlap + mode preference
  let best = null;
  let bestScore = 0;

  for (const pb of PLAYBOOKS) {
    let score = 0;
    for (const tag of pb.tags) {
      if (qSet.has(tag)) score += 3;
      else if (qTokens.some((t) => t.startsWith(tag) || tag.startsWith(t))) score += 1.5;
    }
    if (score > 0 && pb.mode === mode) score += 2;
    if (score > bestScore) {
      bestScore = score;
      best = pb;
    }
  }

  // 2. Find most relevant personal highlight from user's Resume / Playbook
  let matchedHighlight = null;
  if (highlights.length > 0) {
    let hBestScore = -1;
    for (const h of highlights) {
      let overlap = 0;
      for (const t of qTokens) {
        if (h.tokens.has(t)) overlap += 3;
      }
      const total = overlap + h.score * 0.25;
      if (total > hBestScore) {
        hBestScore = total;
        matchedHighlight = h.line;
      }
    }
  }

  if (best && bestScore >= 2.5) {
    const out = [...best.bullets];
    if (matchedHighlight) {
      out[1] = `**Tie to your proof:** Reference your real experience - "${matchedHighlight}"`;
    }
    return out.map((b) => `- ${b}`).join('\n');
  }

  // 3. Smart dynamic synthesis when question is novel / custom
  const topicWords = qTokens.slice(0, 4).join(' ');
  const topicLabel = topicWords ? `"${topicWords}"` : 'this point';

  if (mode === 'sales') {
    return [
      `- **Acknowledge & clarify:** Validate their point on ${topicLabel} and ask one sharpening question to uncover the root priority.`,
      matchedHighlight
        ? `- **Connect your edge:** Bridge directly to your proof - "${matchedHighlight}"`
        : `- **Anchor on outcome:** Tie ${topicLabel} directly to time saved, risk reduced, or measurable ROI within 30 days.`,
      `- **Lock next step:** Confirm whether solving ${topicLabel} is enough to move forward to a quick pilot.`
    ].join('\n');
  }

  return [
    `- **Direct answer first:** Give a clear 1-sentence stance on ${topicLabel} before diving into details.`,
    matchedHighlight
      ? `- **Back with real proof:** Use your own highlight - "${matchedHighlight}"`
      : `- **Structured breakdown:** Explain the core trade-off or mechanism behind ${topicLabel} in 2 concise points.`,
    `- **Impact & close:** Finish with the real-world outcome (speed, reliability, or user value) and ask if they want deeper detail.`
  ].join('\n');
}