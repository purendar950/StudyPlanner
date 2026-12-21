(function () {
  "use strict";
  if (window.__spCleanYtLoaded) return;
  window.__spCleanYtLoaded = true;

  function deepCleanAds(obj) {
    if (!obj || typeof obj !== "object") return obj;
    try {
      if (Array.isArray(obj.adPlacements)) obj.adPlacements = [];
      if (Array.isArray(obj.playerAds)) obj.playerAds = [];
      if (Array.isArray(obj.adSlots)) obj.adSlots = [];
      delete obj.adBreakHeartbeatParams;
      delete obj.adBreakParams;
      delete obj.instreamAdPlayerOverlayRenderer;
      delete obj.interstitial;
      delete obj.paidContentOverlay;
      if (obj.playerConfig) {
        delete obj.playerConfig.adConfig;
        delete obj.playerConfig.clientAdConfig;
      }
      if (obj.playerResponse) deepCleanAds(obj.playerResponse);
    } catch (_) {}
    return obj;
  }

  // 1. Strip ad payloads at JSON.parse root
  try {
    const origParse = JSON.parse;
    JSON.parse = function () {
      const data = origParse.apply(this, arguments);
      if (data && typeof data === "object") deepCleanAds(data);
      return data;
    };
  } catch (_) {}

  // 2. Trap window.ytInitialPlayerResponse
  try {
    let rawPr = window.ytInitialPlayerResponse;
    if (rawPr) deepCleanAds(rawPr);
    Object.defineProperty(window, "ytInitialPlayerResponse", {
      get: function () {
        return rawPr;
      },
      set: function (val) {
        rawPr = val ? deepCleanAds(val) : val;
      },
      configurable: true,
    });
  } catch (_) {}

  // 3. Anti-adblock property spoofs
  try {
    Object.defineProperty(Object.prototype, "adBlocksFound", { get: () => 0, set: () => {}, configurable: true });
    Object.defineProperty(Object.prototype, "hasAllowedInstreamAd", { get: () => true, set: () => {}, configurable: true });
  } catch (_) {}

  // 4. Intercept fetch (/player/ad_break + /youtubei/v1/player)
  try {
    const origFetch = window.fetch;
    window.fetch = async function (url) {
      const urlStr = typeof url === "string" ? url : url && url.url ? url.url : "";
      if (urlStr.includes("/player/ad_break")) {
        return new Response(JSON.stringify({ responseContext: {}, playerAds: [], adPlacements: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }
      const res = await origFetch.apply(this, arguments);
      if (urlStr.includes("/youtubei/v1/player")) {
        const origJson = res.json;
        res.json = async function () {
          const data = await origJson.apply(this, arguments);
          return deepCleanAds(data);
        };
      }
      return res;
    };
  } catch (_) {}

  // 5. Cosmetic CSS hiding inside player/embed
  function ensureAdCss() {
    if (document.getElementById("_sp_yt_clean_css")) return;
    const style = document.createElement("style");
    style.id = "_sp_yt_clean_css";
    style.textContent = [
      ".ad-container, .video-ads, .ytp-ad-overlay-container, .ytp-ad-player-overlay, #player-ads,",
      "ytm-promoted-sparkles-web-renderer, ytm-promoted-video-renderer, ytm-companion-ad-renderer,",
      "ytm-ad-slot-renderer, ytd-promoted-sparkles-web-renderer, ytd-display-ad-renderer,",
      "ytd-ad-slot-renderer, ytd-banner-promo-renderer, ytd-enforcement-message-view-model,",
      "ytm-mealbar-promo-renderer, .ytp-paid-content-overlay { display: none !important; visibility: hidden !important; height: 0 !important; opacity: 0 !important; pointer-events: none !important; }",
    ].join("\n");
    (document.head || document.documentElement).appendChild(style);
  }

  // 6. Fast-skipper fallback if an ad stream triggers
  function skipAdsFast() {
    ensureAdCss();
    const player = document.getElementById("movie_player") || document.querySelector(".html5-video-player");
    const isAd = document.querySelector(".ad-showing, .ad-interrupting, .html5-video-player.ad-showing");
    if (isAd || (player && typeof player.isAdShowing === "function" && player.isAdShowing())) {
      document
        .querySelectorAll(".ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button, .ytp-ad-overlay-close-button, [id^='skip-button:']")
        .forEach((btn) => {
          try { btn.click(); } catch (_) {}
        });
      if (player && typeof player.skipAd === "function") {
        try { player.skipAd(); } catch (_) {}
      }
      const adVideo = document.querySelector(".ad-showing video, .ad-interrupting video");
      if (adVideo && isFinite(adVideo.duration) && adVideo.duration > 0) {
        adVideo.muted = true;
        adVideo.currentTime = Math.max(0, adVideo.duration - 0.05);
        adVideo.playbackRate = 16.0;
        adVideo.play().catch(() => {});
      }
    }
  }

  window.setInterval(skipAdsFast, 750);
  if (document.readyState !== "loading") ensureAdCss();
  else document.addEventListener("DOMContentLoaded", ensureAdCss, { once: true });
})();
