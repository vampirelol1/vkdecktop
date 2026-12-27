const fs = require('node:fs');
const path = require('node:path');

/**
 * FckCensor Bridge — Main Process Hook
 *
 * Поддерживает:
 * 1. overrides.json — локальная карта замен (match по URL-подстроке или VK track id).
 * 2. Подключение вашего собственного скрипта/репозитория FckCensor через хуки ниже.
 */
function loadOverrides(pluginDir, api) {
  const overridesPath = path.join(pluginDir, 'overrides.json');
  if (!fs.existsSync(overridesPath)) {
    return [];
  }
  try {
    const raw = JSON.parse(fs.readFileSync(overridesPath, 'utf-8'));
    const entries = Array.isArray(raw) ? raw : Array.isArray(raw.overrides) ? raw.overrides : [];
    for (const item of entries) {
      if (item && item.key && item.target) {
        api.registerAudioOverride({
          key: String(item.key),
          target: String(item.target),
          title: item.title,
          artist: item.artist,
          coverUrl: item.coverUrl,
        });
      }
    }
    return entries;
  } catch (err) {
    api.logger.warn('Failed to parse overrides.json:', err);
    return [];
  }
}

module.exports = {
  init(api) {
    const overrides = loadOverrides(api.pluginDir, api);
    api.logger.info(`FckCensor Bridge initialized (${overrides.length} override rules loaded)`);

    // Track state observer for dynamic track-ID matching
    let lastTrack = null;
    api.onTrackUpdate((track) => {
      lastTrack = track;
    });

    // Main-process network interceptor for audio streams (.mp3 / .m3u8 / vkuseraudio)
    api.registerRequestInterceptor((details) => {
      if (!overrides.length) return;
      const url = details.url;

      for (const rule of overrides) {
        if (!rule || !rule.key || !rule.target) continue;
        const matchedByUrl = url.includes(rule.key);
        const matchedByTrackId =
          lastTrack &&
          lastTrack.id === rule.key &&
          /\.(mp3|m4a|m3u8|aac|ogg)(\?|$)/i.test(url);

        if (matchedByUrl || matchedByTrackId) {
          const isRemote = /^https?:\/\//i.test(rule.target);
          const resolved = isRemote
            ? rule.target
            : api.getMediaUrl(path.resolve(api.pluginDir, rule.target));
          api.logger.info(`Redirecting audio [${rule.key}] -> ${resolved}`);
          return { redirectURL: resolved };
        }
      }
    });
  },

  dispose() {
    // Cleanup hook when plugin is disabled or reloaded
  },
};
