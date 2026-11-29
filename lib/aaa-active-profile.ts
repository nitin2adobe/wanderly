const REFRESH_MS = 5_000;

type ActiveProfileResponse = {
  schemaVersion: string;
  profileId: string;
  profileVersion: string;
  contentDigest: string;
  profile: unknown;
};

function isActiveProfileResponse(value: unknown, profileId: string): value is ActiveProfileResponse {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return record.schemaVersion === 'aaa-active-profile-1'
    && record.profileId === profileId
    && typeof record.profileVersion === 'string'
    && typeof record.contentDigest === 'string'
    && !!record.profile && typeof record.profile === 'object';
}

export function createActiveProfileClient({ profileId, enabled, currentVersion, publish, onUpdated = () => {}, fetchImpl = fetch, now = Date.now }: {
  profileId: string;
  enabled: () => boolean;
  currentVersion: () => string | undefined;
  publish: (profile: unknown) => boolean;
  onUpdated?: () => void;
  fetchImpl?: typeof fetch;
  now?: () => number;
}) {
  let nextRefresh = 0;
  let pending: Promise<void> | undefined;
  let lastDigest = '';
  let epoch = 0;
  let warned = false;

  const refresh = async (force = false) => {
    if (!enabled()) return;
    if (pending) return pending;
    if (!force && now() < nextRefresh) return;
    nextRefresh = now() + REFRESH_MS;
    const requestEpoch = epoch;
    const request = (async () => {
      try {
        const response = await fetchImpl('/api/aaa/active-profile', {
          cache: 'no-store', signal: AbortSignal.timeout(3_000),
        });
        if (!response.ok) throw new Error('active_profile.unavailable');
        const payload: unknown = await response.json();
        if (!isActiveProfileResponse(payload, profileId)) throw new Error('active_profile.invalid');
        if (!enabled() || requestEpoch !== epoch) return;
        warned = false;
        const activeVersion = currentVersion();
        if (payload.profileVersion !== activeVersion || (lastDigest && payload.contentDigest !== lastDigest)) {
          if (publish(payload.profile)) {
            lastDigest = payload.contentDigest;
            onUpdated();
          }
        } else {
          lastDigest = payload.contentDigest;
        }
      } catch (error) {
        if (!warned && enabled() && requestEpoch === epoch) {
          console.warn('[aaa-profile] refresh.failed', error instanceof Error ? error.message : 'unknown');
          warned = true;
        }
      }
    })();
    pending = request;
    try { await request; } finally { if (pending === request) pending = undefined; }
  };

  return {
    refresh,
    reset() {
      epoch++;
      nextRefresh = 0;
      pending = undefined;
      lastDigest = '';
      warned = false;
    },
  };
}
