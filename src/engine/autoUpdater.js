// Shadow v5.1 — Silent App Auto-Update Checker (GitHub Releases)
export const APP_VERSION = '5.1.0';
const REPO_RELEASE_API = 'https://api.github.com/repos/vashishthconsultants/shadow-ai/releases/latest';

function compareSemver(a, b) {
  const pa = String(a || '0').replace(/^v/i, '').split('.').map(Number);
  const pb = String(b || '0').replace(/^v/i, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export async function checkForAppUpdate() {
  try {
    const res = await fetch(REPO_RELEASE_API, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const latestTag = (data?.tag_name || '').replace(/^v/i, '');
    if (latestTag && compareSemver(latestTag, APP_VERSION) > 0) {
      return {
        version: latestTag,
        url: data.html_url || 'https://github.com/vashishthconsultants/shadow-ai/releases/latest',
        notes: (data.body || '').slice(0, 220),
      };
    }
  } catch {}
  return null;
}
