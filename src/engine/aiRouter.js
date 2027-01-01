// Shadow v3.0 Unified Commercial AI Router
// Supports: (1) Shadow Pro Managed Billing, (2) BYOK (Groq / OpenAI), (3) Offline Local
import { buildExecutiveBrief } from './shadowMind';

export const BILLING_CHECKOUT_URL = 'https://rzp.io/l/shadow-pro'; // Replace with your live Razorpay/Stripe link
export const MANAGED_PROXY_URL = 'https://api.getshadow.in/v1';     // Replace with your live proxy endpoint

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

function resolveProvider(cfg) {
  if (cfg.planMode === 'pro') {
    if (!cfg.licenseKey?.trim()) {
      throw new Error('Activate your Shadow Pro License Key in Billing, or switch to BYOK / Offline.');
    }
    return {
      asrUrl: `${MANAGED_PROXY_URL}/audio/transcriptions`,
      chatUrl: `${MANAGED_PROXY_URL}/chat/completions`,
      asrModel: 'whisper-large-v3-turbo',
      chatModel: 'llama-3.1-8b-instant',
      headers: { 'X-Shadow-License': cfg.licenseKey.trim() },
    };
  }

  // BYOK Mode (Groq or OpenAI)
  const key = (cfg.byokKey || '').trim();
  if (!key) {
    throw new Error('Add your Groq or OpenAI API key in Settings (BYOK), or upgrade to Shadow Pro.');
  }
  const isOpenAI = cfg.byokProvider === 'openai' || (key.startsWith('sk-') && !key.startsWith('gsk_'));
  return {
    asrUrl: isOpenAI
      ? 'https://api.openai.com/v1/audio/transcriptions'
      : 'https://api.groq.com/openai/v1/audio/transcriptions',
    chatUrl: isOpenAI
      ? 'https://api.openai.com/v1/chat/completions'
      : 'https://api.groq.com/openai/v1/chat/completions',
    asrModel: isOpenAI ? 'whisper-1' : 'whisper-large-v3-turbo',
    chatModel: isOpenAI ? 'gpt-4o-mini' : 'llama-3.1-8b-instant',
    headers: { Authorization: `Bearer ${key}` },
  };
}

export async function transcribeCloud({ wavBase64, cfg, recentContext = '' }) {
  const p = resolveProvider(cfg);
  const form = new FormData();
  form.append('file', base64ToWavBlob(wavBase64), 'chunk.wav');
  form.append('model', p.asrModel);
  form.append('response_format', 'json');
  form.append('temperature', '0');

  if (cfg.lang === 'hi') form.append('language', 'hi');
  else if (cfg.lang === 'en') form.append('language', 'en');

  const promptParts = [];
  if (cfg.customVocab?.trim()) promptParts.push(`Vocabulary: ${cfg.customVocab.trim()}.`);
  if (recentContext.trim()) promptParts.push(`Context: ${recentContext.trim().slice(-240)}`);
  else promptParts.push('Natural Indian Hindi, English, and Hinglish speech.');
  form.append('prompt', promptParts.join(' '));

  const res = await fetch(p.asrUrl, { method: 'POST', headers: p.headers, body: form });
  if (!res.ok) {
    const errTxt = await res.text().catch(() => '');
    throw new Error(`Speech API error (${res.status}): ${errTxt.slice(0, 100)}`);
  }
  const json = await res.json();
  const text = (json?.text || '').trim();
  if (!text || HALLUCINATIONS.has(text.toLowerCase()) || text.length < 3) return '';
  return text;
}

const MODE_PROMPTS = {
  meeting:
    'Create sharp executive meeting notes. Capture concrete arguments, trade-offs, exact numbers/dates, finalized decisions, and specific action items (who does what by when). Never write vague meta-commentary like "They discussed pricing".',
  study:
    'Create high-retention study notes. Explain exact concepts, mechanisms (why/how), real examples, and formulas clearly so a student can revise without re-watching. Put core rules in decisions and practice tasks in actions.',
  video:
    'Create high-IQ podcast/video insight notes. Extract actual mental models, counter-intuitive insights, step-by-step frameworks, and concrete examples shared by the speaker. Never write generic filler.',
};

export async function synthesizeLivingDocCloud({ cfg, currentDoc, newLines }) {
  if (!newLines.length) return currentDoc;
  const p = resolveProvider(cfg);

  const langRule =
    cfg.outputStyle === 'pro_en'
      ? 'Write in crisp, publication-grade English with zero spelling or grammar errors. Preserve Indian terms, INR (\u20B9), lakh/crore figures, and proper nouns.'
      : 'Write in clean, natural Hinglish/Hindi/English matching the speaker, fixing all spelling and grammar mistakes.';

  const systemPrompt =
    `You are Shadow, an elite real-time document synthesizer. ${MODE_PROMPTS[cfg.mode] || MODE_PROMPTS.video} ${langRule} ` +
    (cfg.customVocab?.trim() ? `Exact spellings: ${cfg.customVocab.trim()}. ` : '') +
    `RULES: Merge NEW TRANSCRIPT into EXISTING DOCUMENT without losing earlier valuable points. Every bullet must be a complete, high-value insight or example (1-2 sharp sentences). Group under clear topic headings. Ignore filler. ` +
    `Return STRICT JSON: {"title":"Specific Title","sections":[{"heading":"Topic Heading","points":["High-value point"]}],"decisions":["Core insight or decision"],"actions":["Actionable step"],"keyFacts":["Exact metric, price, date, or term"]}`;

  const res = await fetch(p.chatUrl, {
    method: 'POST',
    headers: { ...p.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: p.chatModel,
      temperature: 0.2,
      max_tokens: 900,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: JSON.stringify({
            existingDocument: currentDoc || { title: '', sections: [], decisions: [], actions: [], keyFacts: [] },
            newTranscript: newLines.join(' '),
          }),
        },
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

export function synthesizeOfflineDoc(transcriptItems, mode = 'video') {
  if (!transcriptItems?.length) return { title: '', sections: [], decisions: [], actions: [], keyFacts: [] };
  const brief = buildExecutiveBrief(transcriptItems);
  const label = mode === 'study' ? 'Study Notes (Offline)' : mode === 'video' ? 'Key Points (Offline)' : 'Meeting Notes (Offline)';
  return {
    title: brief.autoTitle || 'Live Session Notes',
    sections: [{ heading: label, points: transcriptItems.map((b) => b.text) }],
    decisions: brief.decisions.map((b) => b.text),
    actions: brief.actions.map((b) => b.text),
    keyFacts: brief.metrics,
  };
}

export function formatDocMarkdown(doc) {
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
    lines.push('## Action Items');
    doc.actions.forEach((a) => lines.push(`- [ ] ${a}`));
    lines.push('');
  }
  if (doc.keyFacts?.length) lines.push(`**Key Facts:** ${doc.keyFacts.join(' | ')}`);
  return lines.join('\n').trim();
}

export function formatDocWhatsApp(doc) {
  if (!doc) return '';
  const lines = [`*${doc.title || 'Shadow Brief'}*`, ''];
  (doc.sections || []).forEach((s) => {
    lines.push(`*${s.heading}*`);
    (s.points || []).forEach((p) => lines.push(`- ${p}`));
    lines.push('');
  });
  if (doc.actions?.length) {
    lines.push('*Next Steps:*');
    doc.actions.forEach((a) => lines.push(`- [ ] ${a}`));
  }
  return lines.join('\n').trim();
}

export function formatDocEmail(doc) {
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
// Unlimited Zero-API-Key Local LLM Synthesis via Ollama (http://localhost:11434)
export async function synthesizeWithLocalOllama({ model = 'qwen2.5:3b', mode = 'video', currentDoc, newLines }) {
  if (!newLines.length) return currentDoc;
  const prompt = `Organize this transcript into clean ${mode} notes in clear English. Fix Hindi/Hinglish ASR errors using context. Return STRICT JSON only: {"title":"Short Title","sections":[{"heading":"Topic","points":["Clear point"]}],"decisions":["Key takeaway"],"actions":["Next step"],"keyFacts":[]}.\nExisting: ${JSON.stringify(currentDoc || {})}\nNew speech: ${newLines.join(' ')}`;

  const res = await fetch('http://localhost:11434/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, prompt, stream: false, format: 'json' }),
  });
  if (!res.ok) return currentDoc;
  const data = await res.json();
  const parsed = JSON.parse(data?.response || '{}');
  return {
    title: parsed.title || currentDoc?.title || 'Local AI Notes',
    sections: Array.isArray(parsed.sections) ? parsed.sections : currentDoc?.sections || [],
    decisions: Array.isArray(parsed.decisions) ? parsed.decisions : currentDoc?.decisions || [],
    actions: Array.isArray(parsed.actions) ? parsed.actions : currentDoc?.actions || [],
    keyFacts: Array.isArray(parsed.keyFacts) ? parsed.keyFacts : currentDoc?.keyFacts || [],
  };
}