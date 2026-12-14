// Synthesized Web Audio cues (muted by default; zero external audio files)
class StageSound {
  constructor() {
    this.enabled = false;
    this.ctx = null;
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) {
      this.ensureCtx();
      this.playTone(523.25, 0.08, 'sine', 0.08);
    }
    return this.enabled;
  }

  ensureCtx() {
    if (!this.ctx && (window.AudioContext || window.webkitAudioContext)) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new Ctx();
    }
    if (this.ctx?.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  playTone(freq, duration = 0.12, type = 'triangle', gainVal = 0.1) {
    if (!this.enabled) return;
    this.ensureCtx();
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(gainVal, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + duration);
  }

  tick() {
    this.playTone(660, 0.05, 'sine', 0.05);
  }

  reveal() {
    this.playTone(523.25, 0.12, 'triangle', 0.1);
    setTimeout(() => this.playTone(659.25, 0.14, 'triangle', 0.1), 90);
    setTimeout(() => this.playTone(783.99, 0.22, 'triangle', 0.11), 180);
  }

  podium() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
      setTimeout(() => this.playTone(f, 0.22, 'triangle', 0.11), idx * 120);
    });
  }
}

export const stageSound = new StageSound();
