/**
 * delay.js — Human-like random delays for anti-detection
 */
window.NetAcadDelay = {
  SPEEDS: {
    slow:   { min: 3000, max: 5500 },
    normal: { min: 1500, max: 3500 },
    fast:   { min: 500,  max: 1200 }
  },

  _speed: 'normal',

  setSpeed(speed) {
    this._speed = speed || 'normal';
  },

  /**
   * Human-like random delay based on current speed setting
   */
  human() {
    const { min, max } = this.SPEEDS[this._speed] || this.SPEEDS.normal;
    const ms = min + Math.random() * (max - min);
    return new Promise(r => setTimeout(r, ms));
  },

  /**
   * Short delay for UI reactions
   */
  short(ms = 800) {
    return new Promise(r => setTimeout(r, ms));
  },

  /**
   * Fixed delay
   */
  fixed(ms) {
    return new Promise(r => setTimeout(r, ms));
  },

  /**
   * Simulate reading time based on content length
   */
  readingTime(textLength) {
    const wordsPerMin = 200;
    const words = Math.max(50, Math.floor(textLength / 5));
    const ms = Math.min((words / wordsPerMin) * 60 * 1000, 8000);
    return new Promise(r => setTimeout(r, ms));
  }
};
