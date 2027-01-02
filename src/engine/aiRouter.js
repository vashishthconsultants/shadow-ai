// Shadow v5.1 â€” Future-Proof Universal AI & Speech Router
// Zero hardcoded model lock-in: every provider auto-discovers live models & self-heals on 404/410.
import { invoke } from '@tauri-apps/api/core';
import { base64ToWavBlob } from './audioUtils';
import { cleanCaptionChunk } from './pureAlgo';
import { getCandidateModels, markModelDead, markModelWorking } from './modelRegistry';

export const BILLING_CHECKOUT_URL = 'https://rzp.io/l/shadow-pro';
export const MANAGED_PROXY_URL = 'https://api.getshadow.in/v1';

export const PROVIDERS = [
  { id: 'gemini', label: 'Gemini', desc: 'Google Gemini (Auto-Discovers Latest Flash Model)' },
  { id: 'groq', label: 'Groq', desc: 'Auto-Discovered Whisper + Llama (Ultra-Fast)' },
  { id: 'openai', label: 'OpenAI', desc: 'Auto-Discovered Transcribe + GPT Mini' },
  { id: 'deepseek', label: 'DeepSeek', desc: 'Native C++ / Groq Audio + Auto-Discovered DeepSeek' },
  { id: 'pro', label: 'Shadow Pro', desc: 'Managed Cloud Billing (Zero API Setup)' },
  { id: 'offline', label: 'Offline C++', desc: '100% Local Native whisper.cpp (Zero API)' },
];

function extractJson(raw) {
  const s = (raw || '').trim();
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : s;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start !== -1 && end !== -1 && end > start) {
    return JSON.parse(candidate.slice(start, end + 1));
  }
  return JSON.parse(candidate);
}

function isModelRetryableError(status, errText = '') {
  if (status === 404 || status === 410) return true;
  if (status === 400 && /(model|not found|deprecat|unsupported|no longer available)/i.test(errText)) return true;
  return false;
}

// === SELF-HEALING GEMINI EXECUTOR ===
async function callGeminiAuto(apiKey, kind, body, customModel = '') {
  const candidates = await getCandidateModels('gemini', kind, apiKey, customModel);
  let lastErr = 'Gemini request failed.';

  for (const model of candidates.slice(0, 6)) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }
    );

    if (res.ok) {
      markModelWorking('gemini', kind, model);
      return await res.json();
    }

    const errText = await res.text().catch(() => '');
    lastErr = `Gemini (${model}) Error (${res.status}): ${errText.slice(0, 110)}`;
    if (res.status === 429) { continue; } if (isModelRetryableError(res.status, errText)) { markModelDead('gemini', kind, model); continue; }
    throw new Error(lastErr);
  }
  throw new Error(lastErr);
}

// === SELF-HEALING OPENAI-COMPATIBLE ASR EXECUTOR (Groq / OpenAI / Pro) ===
async function transcribeOpenAICompatAuto({ provider, url, headers, apiKey, wavBase64, lang, vocab, recentContext, customModel = '' }) {
  const candidates = await getCandidateModels(provider, 'asr', apiKey, customModel);
  let lastErr = `${provider.toUpperCase()} Speech Error.`;

  for (const model of candidates.slice(0, 4)) {
    const form = new FormData();
    form.append('file', base64ToWavBlob(wavBase64), 'chunk.wav');
    form.append('model', model);
    form.append('response_format', 'json');
    form.append('temperature', '0');
    if (lang === 'hi') form.append('language', 'hi');
    else if (lang === 'en') form.append('language', 'en');

    const promptParts = [];
    if (vocab) promptParts.push(`Vocabulary: ${vocab}.`);
    if (recentContext) promptParts.push(`Context: ${recentContext.slice(-200)}`);
    else promptParts.push('Natural Indian Hindi, English, and Hinglish speech.');
    form.append('prompt', promptParts.join(' '));

    const res = await fetch(url, { method: 'POST', headers, body: form });
    if (res.ok) {
      markModelWorking(provider, 'asr', model);
      const data = await res.json();
      return cleanCaptionChunk(data?.text || '');
    }

    const errText = await res.text().catch(() => '');
    if (res.status === 429) throw new Error(`${provider.toUpperCase()} rate limit hit â€” switching or backing off.`);
    lastErr = `${provider.toUpperCase()} (${model}) ASR Error (${res.status}): ${errText.slice(0, 110)}`;
    if (isModelRetryableError(res.status, errText)) {
      markModelDead(provider, 'asr', model);
      continue;
    }
    throw new Error(lastErr);
  }
  throw new Error(lastErr);
}

// === SELF-HEALING OPENAI-COMPATIBLE CHAT EXECUTOR (Groq / OpenAI / DeepSeek / Pro) ===
async function callOpenAICompatChatAuto({ provider, url, headers, apiKey, systemPrompt, userPrompt, jsonMode = false, customModel = '' }) {
  const candidates = await getCandidateModels(provider, 'chat', apiKey, customModel);
  let lastErr = `${provider.toUpperCase()} Chat Error.`;

  for (const model of candidates.slice(0, 5)) {
    const payload = {
      model,
      temperature: 0.2,
      max_tokens: 1800,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    };
    if (jsonMode) payload.response_format = { type: 'json_object' };

    const res = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (res.ok) {
      markModelWorking(provider, 'chat', model);
      const data = await res.json();
      return data?.choices?.[0]?.message?.content || '';
    }

    const errText = await res.text().catch(() => '');
    lastErr = `${provider.toUpperCase()} (${model}) Error (${res.status}): ${errText.slice(0, 110)}`;
    if (isModelRetryableError(res.status, errText)) {
      markModelDead(provider, 'chat', model);
      continue;
    }
    throw new Error(lastErr);
  }
  throw new Error(lastErr);
}

// === 1. SPEECH-TO-TEXT ROUTER ===
export async function transcribeAudio({ wavBase64, cfg, recentContext = '' }) {
  const provider = cfg.provider || 'offline';
  const lang = cfg.lang || 'auto';
  const vocab = (cfg.customVocab || '').trim();
  const customModel = (cfg.customModel || '').trim();

  if (provider === 'offline') {
    const raw = await invoke('transcribe_native_wav', { wavBase64, lang });
    return cleanCaptionChunk(raw);
  }

  if (provider === 'deepseek') {
    if (cfg.keys?.groq?.trim()) {
      return transcribeOpenAICompatAuto({
        provider: 'groq',
        url: 'https://api.groq.com/openai/v1/audio/transcriptions',
        headers: { Authorization: `Bearer ${cfg.keys.groq.trim()}` },
        apiKey: cfg.keys.groq.trim(),
        wavBase64, lang, vocab, recentContext,
      });
    }
    const raw = await invoke('transcribe_native_wav', { wavBase64, lang });
    return cleanCaptionChunk(raw);
  }

  if (provider === 'gemini') {
    const key = (cfg.keys?.gemini || '').trim();
    if (!key) throw new Error('Gemini API key missing. Add it in Settings.');
    const langHint =
      lang === 'hi'
        ? 'The speaker is speaking Hindi or Hinglish.'
        : lang === 'en'
          ? 'The speaker is speaking English.'
          : 'The speaker may speak Hindi, English, or Hinglish.';
    const prompt =
      `Transcribe the spoken words accurately. ${langHint} ` +
      (vocab ? `Use exact spellings for these terms if heard: ${vocab}. ` : '') +
      (recentContext ? `Reference context (DO NOT repeat these words): "${recentContext.slice(-120)}". ` : '') +
      `Return ONLY the NEW spoken words heard in this audio clip. Never repeat the reference context. If there is only silence, music, or noise, return an empty string.`;

    const data = await callGeminiAuto(
      key,
      'asr',
      {
        contents: [
          {
            parts: [
              { text: prompt },
              { inlineData: { mimeType: 'audio/wav', data: wavBase64 } },
            ],
          },
        ],
        generationConfig: { temperature: 0.0, maxOutputTokens: 220 },
      },
      customModel
    );

    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join(' ') || '';
    return cleanCaptionChunk(text);
  }

  if (provider === 'groq') {
    const key = (cfg.keys?.groq || '').trim();
    if (!key) throw new Error('Groq API key missing. Add it in Settings.');
    return transcribeOpenAICompatAuto({
      provider: 'groq',
      url: 'https://api.groq.com/openai/v1/audio/transcriptions',
      headers: { Authorization: `Bearer ${key}` },
      apiKey: key,
      wavBase64, lang, vocab, recentContext, customModel,
    });
  }

  if (provider === 'openai') {
    const key = (cfg.keys?.openai || '').trim();
    if (!key) throw new Error('OpenAI API key missing. Add it in Settings.');
    return transcribeOpenAICompatAuto({
      provider: 'openai',
      url: 'https://api.openai.com/v1/audio/transcriptions',
      headers: { Authorization: `Bearer ${key}` },
      apiKey: key,
      wavBase64, lang, vocab, recentContext, customModel,
    });
  }

  if (provider === 'pro') {
    const license = (cfg.licenseKey || '').trim();
    if (!license) throw new Error('Enter your Shadow Pro License Key in Settings, or choose another provider.');
    return transcribeOpenAICompatAuto({
      provider: 'pro',
      url: `${MANAGED_PROXY_URL}/audio/transcriptions`,
      headers: { 'X-Shadow-License': license },
      apiKey: '',
      wavBase64, lang, vocab, recentContext, customModel,
    });
  }

  return '';
}

// === 2. UNIVERSAL LLM COMPLETION HELPER ===
async function callLLM({ cfg, systemPrompt, userPrompt, jsonMode = false }) {
  const provider = cfg.provider || 'offline';
  const customModel = (cfg.customModel || '').trim();
  if (provider === 'offline') {
    throw new Error('Offline C++ mode has no Cloud AI. Use Pure Algo Bullets or select Gemini / Groq / OpenAI / DeepSeek.');
  }

  if (provider === 'gemini') {
    const key = (cfg.keys?.gemini || '').trim();
    if (!key) throw new Error('Gemini API key missing in Settings.');
    const data = await callGeminiAuto(
      key,
      'chat',
      {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 2048,
          ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
        },
      },
      customModel
    );
    return data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  }

  if (provider === 'groq') {
    const key = (cfg.keys?.groq || '').trim();
    if (!key) throw new Error('Groq API key missing in Settings.');
    return callOpenAICompatChatAuto({
      provider: 'groq',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      headers: { Authorization: `Bearer ${key}` },
      apiKey: key,
      systemPrompt, userPrompt, jsonMode, customModel,
    });
  }

  if (provider === 'openai') {
    const key = (cfg.keys?.openai || '').trim();
    if (!key) throw new Error('OpenAI API key missing in Settings.');
    return callOpenAICompatChatAuto({
      provider: 'openai',
      url: 'https://api.openai.com/v1/chat/completions',
      headers: { Authorization: `Bearer ${key}` },
      apiKey: key,
      systemPrompt, userPrompt, jsonMode, customModel,
    });
  }

  if (provider === 'deepseek') {
    const key = (cfg.keys?.deepseek || '').trim();
    if (!key) throw new Error('DeepSeek API key missing in Settings.');
    return callOpenAICompatChatAuto({
      provider: 'deepseek',
      url: 'https://api.deepseek.com/chat/completions',
      headers: { Authorization: `Bearer ${key}` },
      apiKey: key,
      systemPrompt, userPrompt, jsonMode, customModel,
    });
  }

  if (provider === 'pro') {
    const license = (cfg.licenseKey || '').trim();
    if (!license) throw new Error('Shadow Pro License Key missing in Settings.');
    return callOpenAICompatChatAuto({
      provider: 'pro',
      url: `${MANAGED_PROXY_URL}/chat/completions`,
      headers: { 'X-Shadow-License': license },
      apiKey: '',
      systemPrompt, userPrompt, jsonMode, customModel,
    });
  }

  throw new Error('Unknown AI provider selected.');
}

// === 3. LIVING DOCUMENT SYNTHESIZER ===
const MODE_RULES = {
  meeting:
    'Organize into sharp executive meeting notes: topic sections with concrete arguments, finalized decisions, specific action items (owner + deadline), and key numbers/dates.',
  study:
    'Organize into high-retention study notes: clear concept headings, easy-to-read explanations, formulas/examples, key revision rules (in decisions), and practice tasks (in actions).',
  video:
    'Organize into high-IQ podcast/video insights: core mental models, frameworks, concrete real-world examples shared by the speaker, key rules (in decisions), and practical takeaways (in actions).',
};

export async function generateAIDocument({ transcriptText, mode = 'video', cfg }) {
  const langRule =
    cfg.outputStyle === 'pro_en'
      ? 'Write in crystal-clear, publication-grade English with zero spelling or grammar errors. Preserve exact Indian terms, INR (\u20B9), lakh/crore figures, and proper nouns.'
      : 'Write in clean, natural Hindi/Hinglish/English matching the speaker, fixing all spelling and grammar mistakes.';

  const systemPrompt =
    `You are Shadow, an elite knowledge synthesizer. ${MODE_RULES[mode] || MODE_RULES.video} ${langRule} ` +
    (cfg.customVocab?.trim() ? `Exact spellings: ${cfg.customVocab.trim()}. ` : '') +
    `Never write generic fluff like "The speaker discussed X". Capture the exact substance. ` +
    `Return STRICT JSON only: {"title":"Specific Title","sections":[{"heading":"Topic Heading","points":["Clear, high-value standalone point"]}],"decisions":["Key rule or decision"],"actions":["Actionable step"],"keyFacts":["Important number, price, name, or date"]}`;

  const raw = await callLLM({
    cfg,
    systemPrompt,
    userPrompt: `Transcript:\n${transcriptText}`,
    jsonMode: true,
  });

  const parsed = extractJson(raw);
  return {
    title: parsed.title || 'Shadow Document',
    sections: Array.isArray(parsed.sections) ? parsed.sections : [],
    decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
    actions: Array.isArray(parsed.actions) ? parsed.actions : [],
    keyFacts: Array.isArray(parsed.keyFacts) ? parsed.keyFacts : [],
  };
}

// === 4. WISPR FLOW 1-CLICK AI POLISH ===
export async function polishFlowTextAI({ text, style = 'clean', cfg }) {
  const styles = {
    clean: 'Clean up filler words, fix grammar and spelling, and rewrite into crisp, natural English while keeping the exact meaning.',
    whatsapp: 'Rewrite into a friendly, crisp, natural WhatsApp message (concise, warm, ready to send).',
    email: 'Rewrite into a polished, professional email body ready to send.',
  };
  const systemPrompt =
    `You are Shadow Flow, a voice writing assistant. ${styles[style] || styles.clean} ` +
    (cfg.customVocab?.trim() ? `Exact spellings: ${cfg.customVocab.trim()}. ` : '') +
    `Return ONLY the polished text with no quotes or preamble.`;

  const out = await callLLM({ cfg, systemPrompt, userPrompt: text, jsonMode: false });
  return (out || text).trim();
}

// === 5. EXPORT FORMATTERS ===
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

// === 6. AUTO-FAILOVER SPEECH WRAPPER ===
export async function transcribeWithFailover({ wavBase64, cfg, recentContext = '', onFailover = () => {} }) {
  try {
    return await transcribeAudio({ wavBase64, cfg, recentContext });
  } catch (primaryErr) {
    const candidates = [];
    const primary = cfg.provider;
    if (primary !== 'groq' && cfg.keys?.groq?.trim()) candidates.push('groq');
    if (primary !== 'gemini' && cfg.keys?.gemini?.trim()) candidates.push('gemini');
    if (primary !== 'openai' && cfg.keys?.openai?.trim()) candidates.push('openai');
    if (primary !== 'offline') candidates.push('offline');

    for (const fallbackProvider of candidates) {
      try {
        const txt = await transcribeAudio({
          wavBase64,
          cfg: { ...cfg, provider: fallbackProvider, customModel: '' },
          recentContext,
        });
        onFailover(fallbackProvider);
        return txt;
      } catch {}
    }
    throw primaryErr;
  }
}

// === 7. LIVE "ASK THIS CALL" INSTANT Q&A ===
export async function askCallAI({ transcriptText, question, cfg }) {
  const systemPrompt =
    `You are Shadow, a silent real-time meeting co-pilot. Answer the user's question concisely in 2-4 crisp bullet points or 2 direct sentences using ONLY the live call transcript below. ` +
    `If the answer isn't in the transcript yet, say so briefly. Keep exact numbers, INR (\u20B9), dates, and names accurate.`;
  const userPrompt = `LIVE TRANSCRIPT:\n${transcriptText.slice(-8000)}\n\nQUESTION: ${question}`;
  const answer = await callLLM({ cfg, systemPrompt, userPrompt, jsonMode: false });
  return (answer || 'No response generated.').trim();
}
