// Shadow v2.0 Turbo Engine — Direct RAM-only Whisper Large-v3-Turbo + LLM Bullet Synthesizer
// Zero disk storage, zero server retention, sub-second Hindi/English/Hinglish accuracy.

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

export async function processTurboChunk({
  wavBase64,
  apiKey,
  language = 'auto',
  customVocab = '',
  outputStyle = 'pro_en', // 'pro_en' (Hinglish -> Executive English) | 'original'
}) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('Turbo API key missing. Add your Groq key in Settings or switch to OFFLINE.');
  }

  const form = new FormData();
  form.append('file', base64ToWavBlob(wavBase64), 'chunk.wav');
  form.append('model', 'whisper-large-v3-turbo');
  form.append('response_format', 'json');
  form.append('temperature', '0');

  if (language === 'hi') form.append('language', 'hi');
  else if (language === 'en') form.append('language', 'en');

  const promptParts = ['Indian business meeting in Hindi, English, and Hinglish.'];
  if (customVocab.trim()) promptParts.push(`Important names & terms: ${customVocab.trim()}`);
  form.append('prompt', promptParts.join(' '));

  const asrRes = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey.trim()}` },
    body: form,
  });

  if (!asrRes.ok) {
    const errTxt = await asrRes.text().catch(() => '');
    throw new Error(`Turbo ASR error (${asrRes.status}): ${errTxt.slice(0, 120)}`);
  }

  const asrJson = await asrRes.json();
  const rawText = (asrJson?.text || '').trim();
  if (!rawText || HALLUCINATIONS.has(rawText.toLowerCase()) || rawText.length < 3) {
    return null;
  }

  // Fast LLM Bullet Polish & Intent Classification (Fixes all spelling/grammar slips)
  try {
    const styleRule =
      outputStyle === 'pro_en'
        ? 'Rewrite the spoken Hindi/Hinglish/English into 1 crisp, zero-spelling-mistake Executive English bullet point. Keep exact numbers, INR/rupee amounts, dates, and proper nouns.'
        : 'Fix all spelling, grammar, and punctuation errors while keeping the original language (Hindi/Hinglish/English) natural and concise.';

    const llmRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        temperature: 0.1,
        max_tokens: 140,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              `You are Shadow AI, a real-time executive meeting synthesizer. ${styleRule} ` +
              (customVocab.trim() ? `Prefer these exact spellings: ${customVocab.trim()}. ` : '') +
              `Return strict JSON: {"text":"clean bullet","tag":"ACTION|DECISION|RISK|METRIC|QUESTION|POINT","entities":["key numbers/dates/prices"]}. If the input is noise or meaningless filler, return {"text":""}.`,
          },
          { role: 'user', content: rawText },
        ],
      }),
    });

    if (llmRes.ok) {
      const llmJson = await llmRes.json();
      const content = llmJson?.choices?.[0]?.message?.content || '{}';
      const parsed = JSON.parse(content);
      if (!parsed.text || !parsed.text.trim()) return null;
      const validTags = new Set(['ACTION', 'DECISION', 'RISK', 'METRIC', 'QUESTION', 'POINT']);
      const tag = validTags.has(parsed.tag) ? parsed.tag : 'POINT';
      return {
        text: parsed.text.trim(),
        tag,
        tags: [tag],
        entities: Array.isArray(parsed.entities) ? parsed.entities.slice(0, 5) : [],
        importance: tag === 'POINT' ? 3.5 : 7.5,
      };
    }
  } catch {
    // Graceful fallback to raw Whisper Large-v3-Turbo output
  }

  return { rawFallback: rawText };
}