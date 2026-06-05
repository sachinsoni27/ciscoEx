/**
 * video_handler.js — Iframe-aware
 * For NetAcad videos: scroll down, wait briefly, then return
 * Clicks the > arrow to advance and mark complete.
 */
window.VideoHandler = {

  async complete(doc = document) {
    NetAcadLogger.video('Video item — simulating watch...');

    // Try to mute & seek the HTML5 video to near end
    await this._handleVideoElement(doc);

    // Scroll down to reveal transcript/next button area
    const scrollEl = doc.documentElement || doc.body;
    if (scrollEl) {
      scrollEl.scrollTop = scrollEl.scrollHeight / 2;
    }
    window.scrollTo({ top: document.body.scrollHeight / 2, behavior: 'smooth' });
    
    await NetAcadDelay.fixed(1000);
    
    if (scrollEl) {
      scrollEl.scrollTop = scrollEl.scrollHeight;
    }
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });

    // Wait like we're watching (~3–5 seconds based on speed setting)
    await NetAcadDelay.human();

    NetAcadLogger.video('Video simulated — ready to advance');
    return true;
  },

  async _handleVideoElement(doc) {
    const video = doc.querySelector('video');
    if (!video) {
      NetAcadLogger.video('Video element not found in current frame — checking sub-frames...');
      // If we are looking at the main document, search inside any child iframe as well
      const iframes = [...doc.querySelectorAll('iframe')];
      for (const f of iframes) {
        try {
          const iDoc = f.contentDocument || f.contentWindow?.document;
          if (iDoc) {
            const innerVideo = iDoc.querySelector('video');
            if (innerVideo) {
              NetAcadLogger.video('Found video in child frame!');
              await this._controlVideo(innerVideo);
              return;
            }
          }
        } catch (e) {}
      }
      return;
    }
    await this._controlVideo(video);
  },

  async _controlVideo(video) {
    try {
      video.muted  = true;
      video.volume = 0;
      // Seek to 95% through the video
      if (video.duration && isFinite(video.duration) && video.duration > 0) {
        video.currentTime = video.duration * 0.95;
      }
      await video.play().catch(() => {});
      await NetAcadDelay.fixed(1000);
      // Seek to end and fire ended event
      if (video.duration && isFinite(video.duration)) {
        video.currentTime = video.duration;
      }
      video.dispatchEvent(new Event('ended', { bubbles: true }));
      NetAcadLogger.video('Video playback seeking completed!');
    } catch (e) { /* ignore cross-origin or play errors */ }
  }
};
