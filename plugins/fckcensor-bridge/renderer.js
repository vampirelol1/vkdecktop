// FckCensor Bridge — Renderer Hook (executes in VK MAIN world)
(() => {
  if (!window.__VKDESKTOP__) return;
  if (window.__FCKCENSOR_BRIDGE__) return;

  const bridge = {
    version: '0.1.0',
    getCurrentTrack: () => window.__VKDESKTOP__.getCurrentTrack(),
    onTrackChange: (cb) => window.__VKDESKTOP__.onTrackChange(cb),
    registerAudioHook: (fn) => window.__VKDESKTOP__.registerAudioHook(fn),
  };

  window.__FCKCENSOR_BRIDGE__ = bridge;
  window.__VKDESKTOP__.log('FckCensor Bridge renderer ready');
})();
