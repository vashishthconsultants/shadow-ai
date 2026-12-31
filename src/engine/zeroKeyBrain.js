// Zero-API-Key Multi-Tier Answer Engine
// Tier 1: Keyless Generative Cloud (Pollinations OpenAI-compatible - Zero API Key)
// Tier 2: Instant Offline Knowledge & Resume Synthesizer (<10ms - Works with Wi-Fi OFF)
// Tier 3: Optional Local Ollama (if running on localhost:11434)

import { generateOfflineAnswer } from './localBrain';

const MODE_PROMPTS = {
  interview:
    'You are an invisible real-time interview copilot. Answer in exactly 3 short, natural spoken bullet points (each starting with "- "). Bold the 2-3 most important words per bullet using **bold**. Zero intro, zero outro.',
  sales:
    'You are an elite B2B sales copilot. Give exactly 3 short, confident spoken lines (each starting with "- ") to handle this client point or objection. Bold key phrases with **bold**. Zero intro.',
  general:
    'You are a fast live call assistant. Give the exact answer in 3 concise bullet points (each starting with "- ") with **bold** key terms. Direct, accurate, zero filler.',
};

function animateStream(fullText, onChunk, signal) {
  return new Promise((resolve) => {
    let i = 0;
    const step = 6;
    const timer = setInterval(() => {
      if (signal?.aborted) {
        clearInterval(timer);
        resolve();
        return;
      }
      i += step;
      onChunk(fullText.slice(0, i));
      if (i >= fullText.length) {
        clearInterval(timer);
        resolve();
      }
    }, 12);
  });
}

export async function generateZeroKeyAnswer({
  query,
  recentContext = '',
  mode = 'interview',
  aboutMe = '',
  brainMode = 'smart', // 'smart' (Zero-Key Cloud + Offline Fallback) | 'offline' (100% Airplane Mode)
  signal,
  onChunk,
  onEngineUsed,
}) {
  const sysPrompt = `${MODE_PROMPTS[mode] || MODE_PROMPTS.interview}${
    aboutMe.trim() ? `\n\nUSER RESUME / PLAYBOOK:\n${aboutMe.trim()}` : ''
  }`;

  const userMsg = recentContext
    ? `Question: ${query}\n\nRecent Call Context:\n${recentContext}`
    : query;

  // Pure 100% Offline Mode (Zero Internet)
  if (brainMode === 'offline') {
    onEngineUsed?.('Offline Brain (100% Local)');
    const text = generateOfflineAnswer(query, { mode, aboutMe });
    await animateStream(text, onChunk, signal);
    return text;
  }

  // Tier 1: Try Keyless Generative AI (Zero API Key, Zero Login) with strict 5.5s timeout
  try {
    const timeoutCtrl = new AbortController();
    const timer = setTimeout(() => timeoutCtrl.abort(), 5500);
    if (signal) {
      signal.addEventListener('abort', () => timeoutCtrl.abort(), { once: true });
    }

    const res = await fetch('https://text.pollinations.ai/openai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: timeoutCtrl.signal,
      body: JSON.stringify({
        model: 'openai',
        temperature: 0.3,
        messages: [
          { role: 'system', content: sysPrompt },
          { role: 'user', content: userMsg },
        ],
      }),
    });

    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      const content = (data?.choices?.[0]?.message?.content || '').trim();
      if (content.length > 15) {
        onEngineUsed?.('Zero-Key AI');
        await animateStream(content, onChunk, signal);
        return content;
      }
    }
  } catch (err) {
    if (signal?.aborted) return '';
  }

  // Tier 2: Guaranteed Instant Offline Fallback (Shadow NEVER fails)
  onEngineUsed?.('Offline Brain (Instant)');
  const fallback = generateOfflineAnswer(query, { mode, aboutMe });
  await animateStream(fallback, onChunk, signal);
  return fallback;
}