// Shadow v2.2 — Fast Live Captions + High-Signal Deep Insight Synthesizer
import { buildExecutiveBrief } from './shadowMind';

function base64ToWavBlob(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: 'audio/wav' });
}

const HALLUCINATIONS = new Set([
  'thank you.', 'thank you', 'thanks for watching.', 'thanks for watching!',
  'subtitles by', 'amara.org', 'you', 'you.', 'bye.', 'bye', '...', '.', ''
]);

export async function transcribeTurboWithContext({
  wavBase64,
  apiKey,
  language = 'auto',
  customVocab = '',
  recentContext = '',
}) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('Turbo API key missing. Add it in Settings or switch to Offline.');
  }

  const form = new FormData();
  form.append('file', base64ToWavBlob(wavBase64), 'chunk.wav');
  form.append('model', 'whisper-large-v3-turbo');
  form.append('response_format', 'json');
  form.append('temperature', '0');

  if (language === 'hi') form.append('language', 'hi');
  else if (language === 'en') form.append('language', 'en');

  const promptParts = [];
  if (customVocab.trim()) promptParts.push(`Vocabulary: ${customVocab.trim()}.`);
  if (recentContext.trim()) promptParts.push(`Previous words: ${recentContext.trim().slice(-240)}`);
  else promptParts.push('Natural Indian Hindi, English, and Hinglish speech.');
  form.append('prompt', promptParts.join(' '));

  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey.trim()}` },
    body: form,
  });

  if (!res.ok) {
    const errTxt = await res.text().catch(() => '');
    throw new Error(`ASR error (${res.status}): ${errTxt.slice(0, 100)}`);
  }

  const json = await res.json();
  const text = (json?.text || '').trim();
  if (!text || HALLUCINATIONS.has(text.toLowerCase()) || text.length < 3) return '';
  return text;
}

const MODE_PROMPTS = {
  meeting:
    'Create sharp executive meeting notes. Capture concrete arguments, trade-offs, exact numbers/dates, finalized decisions, and specific action items (who does what by when). Never write vague meta-commentary like "They discussed pricing". Write what was actually said.',
  study:
    'Create high-retention study notes. Explain the exact concept, mechanism (why/how it works), real examples, and formulas clearly so a student can revise without re-watching. Put must-remember rules in decisions and practice tasks in actions.',
  video:
    'Create high-IQ podcast/video insight notes. Extract the speaker\'s actual mental models, counter-intuitive insights, step-by-step frameworks, and specific real-world examples or stories they shared. NEVER write generic fluff like "The speaker talks about success". Capture the exact substance and value.',
};

export async function synthesizeLivingDocTurbo({
  apiKey,
  mode = 'video',
  currentDoc,
  newTranscriptLines,
  customVocab = '',
  outputStyle = 'pro_en',
}) {
  if (!apiKey || !apiKey.trim() || !newTranscriptLines.length) return currentDoc;

  const langRule =
    outputStyle === 'pro_en'
      ? 'Write in crystal-clear, sharp English with zero spelling or grammar errors. Preserve exact Indian terms, INR (\u20B9), lakh/crore figures, and proper nouns.'
      : 'Write in clean, natural Hinglish/Hindi/English matching the speaker, fixing all spelling and grammar mistakes.';

  const systemPrompt =
    `You are Shadow, an elite knowledge synthesizer. ${MODE_PROMPTS[mode] || MODE_PROMPTS.video} ${langRule} ` +
    (customVocab.trim() ? `Exact spellings to use: ${customVocab.trim()}. ` : '') +
    `STRICT RULES:
1. Merge NEW TRANSCRIPT into EXISTING DOCUMENT without deleting valuable earlier points.
2. Each bullet point must contain a COMPLETE, standalone insight, rule, or concrete example (1-2 sharp sentences max) — never shallow 3-word fragments.
3. Group related points under clear, specific topic headings.
4. Ignore filler, greetings, and repetition.
Return STRICT JSON only: {"title":"Specific Descriptive Title","sections":[{"heading":"Specific Topic Heading","points":["Sharp, high-value insight or concrete example"]}],"decisions":["Key rule, mental model, or finalized decision"],"actions":["Concrete actionable step"],"keyFacts":["Exact number, price, book/tool name, or date"]}`;

  const userPayload = JSON.stringify({
    existingDocument: currentDoc || { title: '', sections: [], decisions: [], actions: [], keyFacts: [] },
    newTranscript: newTranscriptLines.join(' '),
  });

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey.trim()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      temperature: 0.2,
      max_tokens: 1800,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPayload },
      ],
    }),
  });

  if (!res.ok) return currentDoc;
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) return currentDoc;

  const parsed = JSON.parse(content);
  return {
    title: parsed.title || currentDoc?.title || 'Untitled Session',
    sections: Array.isArray(parsed.sections) ? parsed.sections : currentDoc?.sections || [],
    decisions: Array.isArray(parsed.decisions) ? parsed.decisions : currentDoc?.decisions || [],
    actions: Array.isArray(parsed.actions) ? parsed.actions : currentDoc?.actions || [],
    keyFacts: Array.isArray(parsed.keyFacts) ? parsed.keyFacts : currentDoc?.keyFacts || [],
  };
}

export function synthesizeLivingDocOffline(transcriptItems, mode = 'video') {
  if (!transcriptItems || !transcriptItems.length) {
    return { title: '', sections: [], decisions: [], actions: [], keyFacts: [] };
  }
  const brief = buildExecutiveBrief(transcriptItems);
  const headingLabel =
    mode === 'study' ? 'Captured Notes (Offline Basic)' : mode === 'video' ? 'Captured Points (Offline Basic)' : 'Meeting Notes (Offline Basic)';

  return {
    title: brief.autoTitle || 'Live Session Notes',
    sections: [{ heading: headingLabel, points: transcriptItems.map((b) => b.text) }],
    decisions: brief.decisions.map((b) => b.text),
    actions: brief.actions.map((b) => b.text),
    keyFacts: brief.metrics,
  };
}

export function formatLivingDocMarkdown(doc) {
  if (!doc) return '';
  const lines = [`# ${doc.title || 'Shadow Document'}`, ''];
  (doc.sections || []).forEach((s) => {
    lines.push(`## ${s.heading}`);
    (s.points || []).forEach((p) => lines.push(`- ${p}`));
    lines.push('');
  });
  if (doc.decisions?.length) {
    lines.push('## Key Insights & Decisions');
    doc.decisions.forEach((d) => lines.push(`- ${d}`));
    lines.push('');
  }
  if (doc.actions?.length) {
    lines.push('## Actionable Takeaways');
    doc.actions.forEach((a) => lines.push(`- [ ] ${a}`));
    lines.push('');
  }
  if (doc.keyFacts?.length) lines.push(`**Key Facts:** ${doc.keyFacts.join(' | ')}`);
  return lines.join('\n').trim();
}

export function formatLivingDocWhatsApp(doc) {
  if (!doc) return '';
  const lines = [`*${doc.title || 'Shadow Brief'}*`, ''];
  (doc.sections || []).forEach((s) => {
    lines.push(`*${s.heading}*`);
    (s.points || []).forEach((p) => lines.push(`- ${p}`));
    lines.push('');
  });
  if (doc.actions?.length) {
    lines.push('*Takeaways / Next Steps:*');
    doc.actions.forEach((a) => lines.push(`- [ ] ${a}`));
  }
  return lines.join('\n').trim();
}

export function formatLivingDocEmail(doc) {
  if (!doc) return '';
  const lines = [`Subject: ${doc.title || 'Session Summary'}`, '', 'Hi Team,', '', 'Here is a structured summary:', ''];
  (doc.sections || []).forEach((s) => {
    lines.push(`${s.heading}:`);
    (s.points || []).forEach((p) => lines.push(`- ${p}`));
    lines.push('');
  });
  if (doc.actions?.length) {
    lines.push('Action Items:');
    doc.actions.forEach((a) => lines.push(`- ${a}`));
    lines.push('');
  }
  lines.push('Best regards,');
  return lines.join('\n');
}