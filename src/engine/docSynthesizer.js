// Shadow v2.1 Living Document Engine
// Context-Aware ASR + Real-Time Document Merging (Meeting / Study / Video)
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
  if (recentContext.trim()) promptParts.push(`Context: ${recentContext.trim().slice(-220)}`);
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
  if (!text || HALLUCINATIONS.has(text.toLowerCase()) || text.length < 4) return '';
  return text;
}

const MODE_PROMPTS = {
  meeting:
    'Organize this into a clean executive meeting document. Group discussion into clear topic sections (heading + 2-4 crisp, readable points each). Extract concrete decisions, action items (with owner/deadline if mentioned), and key numbers/dates.',
  study:
    'Organize this into clean, structured study notes. Group into clear concept headings with easy-to-read explanations, formulas, or examples. Put key revision takeaways in decisions, and practice/follow-up tasks in actions.',
  video:
    'Organize this podcast/video into a structured insight brief. Group into core idea headings with clear, readable explanations and frameworks. Put top practical takeaways in actions and notable quotes/facts in keyFacts.',
};

export async function synthesizeLivingDocTurbo({
  apiKey,
  mode = 'meeting',
  currentDoc,
  newTranscriptLines,
  customVocab = '',
  outputStyle = 'pro_en',
}) {
  if (!apiKey || !apiKey.trim() || !newTranscriptLines.length) return currentDoc;

  const langRule =
    outputStyle === 'pro_en'
      ? 'Write the document in crisp, publication-grade English with zero spelling or grammar errors. Accurately preserve Indian terms, INR (\u20B9), lakh/crore figures, and proper nouns.'
      : 'Fix all spelling, grammar, and punctuation errors while keeping the natural language (Hindi/Hinglish/English) clean and readable.';

  const systemPrompt =
    `You are Shadow, an elite real-time document synthesizer. ${MODE_PROMPTS[mode] || MODE_PROMPTS.meeting} ${langRule} ` +
    (customVocab.trim() ? `Use exact spellings for: ${customVocab.trim()}. ` : '') +
    `Merge the NEW TRANSCRIPT seamlessly into the EXISTING DOCUMENT: update existing topic sections if the speaker continues the same topic, or create a new section when the topic shifts. Never repeat points. Remove filler and noise. ` +
    `Return STRICT JSON only: {"title":"Short Smart Title","sections":[{"heading":"Topic Heading","points":["Clear, complete readable point"]}],"decisions":["Finalized decision or core takeaway"],"actions":["Actionable next step"],"keyFacts":["Important metric, price, date, or term"]}`;

  const userPayload = JSON.stringify({
    existingDocument: currentDoc || { title: '', sections: [], decisions: [], actions: [], keyFacts: [] },
    newTranscript: newTranscriptLines.join('\n'),
  });

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey.trim()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      temperature: 0.15,
      max_tokens: 1400,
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

export function synthesizeLivingDocOffline(transcriptItems, mode = 'meeting') {
  if (!transcriptItems || !transcriptItems.length) {
    return { title: '', sections: [], decisions: [], actions: [], keyFacts: [] };
  }
  const brief = buildExecutiveBrief(transcriptItems);
  const headingLabel =
    mode === 'study' ? 'Key Concepts & Notes' : mode === 'video' ? 'Core Ideas & Insights' : 'Discussion Highlights';

  return {
    title: brief.autoTitle || 'Live Session Notes',
    sections: [
      {
        heading: headingLabel,
        points: transcriptItems.map((b) => b.text),
      },
    ],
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
    lines.push('## Decisions & Key Takeaways');
    doc.decisions.forEach((d) => lines.push(`- ${d}`));
    lines.push('');
  }
  if (doc.actions?.length) {
    lines.push('## Action Items');
    doc.actions.forEach((a) => lines.push(`- [ ] ${a}`));
    lines.push('');
  }
  if (doc.keyFacts?.length) {
    lines.push(`**Key Numbers & Terms:** ${doc.keyFacts.join(' | ')}`);
  }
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
  if (doc.decisions?.length) {
    lines.push('*Decisions:*');
    doc.decisions.forEach((d) => lines.push(`- ${d}`));
    lines.push('');
  }
  if (doc.actions?.length) {
    lines.push('*Next Steps:*');
    doc.actions.forEach((a) => lines.push(`- [ ] ${a}`));
  }
  return lines.join('\n').trim();
}

export function formatLivingDocEmail(doc) {
  if (!doc) return '';
  const lines = [
    `Subject: ${doc.title || 'Session Summary & Next Steps'}`,
    '',
    'Hi Team,',
    '',
    'Here is a structured summary from our session:',
    '',
  ];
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