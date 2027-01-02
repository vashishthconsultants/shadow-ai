// Shadow v5.1 — Universal Self-Healing Model Registry & Auto-Discovery
// Works for Gemini, Groq, OpenAI, DeepSeek, and Shadow Pro.
// Zero hardcoded model lock-in: discovers live models from each provider's /models API,
// merges optional remote models.json manifest, caches working winners, and auto-heals on 404/410.

const REMOTE_MANIFEST_URL = 'https://raw.githubusercontent.com/vashishthconsultants/shadow-ai/main/models.json';
const CACHE_KEY = 'sh51_model_registry_v1';
const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

const BUILTIN_DEFAULTS = {
  gemini: {
    asr: ['gemini-flash-latest', 'gemini-3-flash-preview', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'],
    chat: ['gemini-flash-latest', 'gemini-3-flash-preview', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'],
  },
  groq: {
    asr: ['whisper-large-v3-turbo', 'whisper-large-v3'],
    chat: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
  },
  openai: {
    asr: ['gpt-4o-mini-transcribe', 'whisper-1'],
    chat: ['gpt-4.1-mini', 'gpt-4o-mini'],
  },
  deepseek: {
    asr: [],
    chat: ['deepseek-chat', 'deepseek-reasoner'],
  },
  pro: {
    asr: ['whisper-large-v3-turbo', 'whisper-large-v3'],
    chat: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
  },
};

const deadModels = new Set(); // session blacklist: "provider:kind:model"
let remoteManifest = null;
let remoteManifestTried = false;

function loadCache() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
  } catch {
    return {};
  }
}

function saveCache(obj) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(obj));
  } catch {}
}

export function clearModelCache() {
  deadModels.clear();
  remoteManifest = null;
  remoteManifestTried = false;
  try { localStorage.removeItem(CACHE_KEY); } catch {}
}

export function markModelDead(provider, kind, model) {
  deadModels.add(`${provider}:${kind}:${model}`);
  const cache = loadCache();
  const key = `${provider}:${kind}`;
  if (cache[key]?.winner === model) {
    delete cache[key].winner;
    saveCache(cache);
  }
}

export function markModelWorking(provider, kind, model) {
  const cache = loadCache();
  const key = `${provider}:${kind}`;
  cache[key] = {
    ...(cache[key] || {}),
    winner: model,
    updatedAt: Date.now(),
  };
  saveCache(cache);
}

export function getActiveModelLabel(provider, kind = 'chat') {
  const cache = loadCache();
  return cache[`${provider}:${kind}`]?.winner || 'Auto-Detect';
}

async function fetchRemoteManifest() {
  if (remoteManifestTried) return remoteManifest;
  remoteManifestTried = true;
  try {
    const res = await fetch(REMOTE_MANIFEST_URL, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (data?.defaults) remoteManifest = data.defaults;
    }
  } catch {}
  return remoteManifest;
}

// Version-aware descending sort (e.g. gemini-3.0 > gemini-2.5 > gemini-2.0)
function sortNewestFirst(list) {
  return [...list].sort((a, b) => {
    const ma = a.match(/(\d+(?:\.\d+)?)/);
    const mb = b.match(/(\d+(?:\.\d+)?)/);
    const va = ma ? parseFloat(ma[1]) : 0;
    const vb = mb ? parseFloat(mb[1]) : 0;
    if (vb !== va) return vb - va;
    return b.localeCompare(a);
  });
}

async function discoverLiveModels(provider, kind, apiKey) {
  if (!apiKey) return [];
  try {
    if (provider === 'gemini') {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
      );
      if (!res.ok) return [];
      const data = await res.json();
      const names = (data?.models || [])
        .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
        .map((m) => (m.name || '').replace(/^models\//, ''))
        .filter(
          (n) =>
            n.startsWith('gemini-') &&
            !/(embedding|imagen|veo|tts|robotics|computer-use|learnlm|aqa|gemma|image|audio-only)/i.test(n)
        );
      const flash = sortNewestFirst(names.filter((n) => /flash/i.test(n) && !/lite/i.test(n)));
      const lite = sortNewestFirst(names.filter((n) => /flash-lite/i.test(n)));
      const pro = sortNewestFirst(names.filter((n) => !/flash/i.test(n)));
      return [...new Set(['gemini-flash-latest', ...flash, ...lite, ...pro])];
    }

    if (provider === 'groq') {
      const res = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) return [];
      const data = await res.json();
      const ids = (data?.data || []).map((m) => m.id).filter(Boolean);
      if (kind === 'asr') {
        const turbo = ids.filter((id) => /whisper.*turbo/i.test(id));
        const otherW = ids.filter((id) => /whisper/i.test(id) && !/turbo/i.test(id));
        return [...new Set([...sortNewestFirst(turbo), ...sortNewestFirst(otherW)])];
      }
      const chat = ids.filter((id) => !/(whisper|guard|tts|playai|orpheus|embed)/i.test(id));
      const llama = sortNewestFirst(chat.filter((id) => /llama/i.test(id)));
      const rest = sortNewestFirst(chat.filter((id) => !/llama/i.test(id)));
      return [...new Set([...llama, ...rest])];
    }

    if (provider === 'openai') {
      const res = await fetch('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) return [];
      const data = await res.json();
      const ids = (data?.data || []).map((m) => m.id).filter(Boolean);
      if (kind === 'asr') {
        const transcribe = sortNewestFirst(ids.filter((id) => /transcribe/i.test(id)));
        const whisper = ids.filter((id) => id === 'whisper-1');
        return [...new Set([...transcribe, ...whisper])];
      }
      const minis = sortNewestFirst(
        ids.filter((id) => /^gpt-[45].*mini/i.test(id) && !/(audio|realtime|search|transcribe|tts|image)/i.test(id))
      );
      const flagship = sortNewestFirst(
        ids.filter((id) => /^gpt-[45]/i.test(id) && !/(mini|audio|realtime|search|transcribe|tts|image|instruct)/i.test(id))
      );
      return [...new Set([...minis, ...flagship])];
    }

    if (provider === 'deepseek') {
      const res = await fetch('https://api.deepseek.com/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) return [];
      const data = await res.json();
      const ids = (data?.data || []).map((m) => m.id).filter(Boolean);
      const chatFirst = ids.filter((id) => /chat/i.test(id));
      const others = ids.filter((id) => !/chat/i.test(id));
      return [...new Set([...chatFirst, ...others])];
    }
  } catch {}
  return [];
}

/**
 * Returns an ordered, deduplicated list of live candidate models for any provider & task.
 * Priority:
 *   1. User custom override (if set in Settings)
 *   2. Cached verified working winner (if not dead)
 *   3. Live-discovered models from provider's /models endpoint (cached 12h)
 *   4. Remote models.json manifest (if reachable)
 *   5. Built-in safe defaults
 */
export async function getCandidateModels(provider, kind, apiKey, customOverride = '') {
  const cache = loadCache();
  const cacheKey = `${provider}:${kind}`;
  const entry = cache[cacheKey] || {};
  const isFresh = entry.discoveredAt && Date.now() - entry.discoveredAt < CACHE_TTL_MS;

  let discovered = Array.isArray(entry.discovered) ? entry.discovered : [];
  if (!isFresh && apiKey && ['gemini', 'groq', 'openai', 'deepseek'].includes(provider)) {
    const live = await discoverLiveModels(provider, kind, apiKey);
    if (live.length) {
      discovered = live;
      cache[cacheKey] = {
        ...entry,
        discovered: live,
        discoveredAt: Date.now(),
      };
      saveCache(cache);
    }
  }

  const remote = await fetchRemoteManifest();
  const remoteList = remote?.[provider]?.[kind] || [];
  const builtinList = BUILTIN_DEFAULTS?.[provider]?.[kind] || [];

  const combined = [];
  if (customOverride?.trim()) combined.push(customOverride.trim());
  if (entry.winner) combined.push(entry.winner);
  combined.push(...discovered, ...remoteList, ...builtinList);

  const unique = [...new Set(combined)].filter(Boolean);
  const alive = unique.filter((m) => !deadModels.has(`${provider}:${kind}:${m}`));
  return alive.length ? alive : unique;
}
