(function () {
  'use strict';

  const MF = (window.MilkFrog = window.MilkFrog || {});

  /**
   * Upgraded Sound Engine:
   * - Real audio clips from assets/audio/ (march BGM, boop UI, original MilkFrog laugh)
   * - Layered Web Audio procedural combat SFX (sword slash noise, shield clank, bow twang,
   *   heavy hammer sub-bass slam, bubble pop, war horn wave spawn, coin chime)
   * - Per-event throttling so huge 50-unit battles sound crisp and never clip.
   */
  const Sound = {
    ctx: null,
    noiseBuf: null,
    enabled: true,
    bgmEnabled: true,
    bgmAudio: null,
    clipPools: {},
    clipIdx: {},
    lastPlayed: {},

    initClips() {
      if (this.bgmAudio) return;
      this.bgmAudio = new Audio('assets/audio/march.mp3');
      this.bgmAudio.loop = true;
      this.bgmAudio.volume = 0.24;

      this._createPool('boop', 'assets/audio/boop.mp3', 3);
      this._createPool('laugh', 'assets/audio/laugh.mp3', 2);
    },

    _createPool(name, src, size) {
      const pool = [];
      for (let i = 0; i < size; i++) {
        const a = new Audio(src);
        a.preload = 'auto';
        pool.push(a);
      }
      this.clipPools[name] = pool;
      this.clipIdx[name] = 0;
    },

    unlock() {
      this.initClips();
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          this.ctx = new AudioCtx();
          this._buildNoiseBuffer();
        }
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    },

    _buildNoiseBuffer() {
      if (!this.ctx) return;
      const len = this.ctx.sampleRate * 0.4;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuf = buf;
    },

    _canPlay(key, minGapMs) {
      if (!this.enabled) return false;
      const now = performance.now();
      if (this.lastPlayed[key] && now - this.lastPlayed[key] < minGapMs) {
        return false;
      }
      this.lastPlayed[key] = now;
      return true;
    },

    startBgm() {
      this.unlock();
      if (!this.enabled || !this.bgmEnabled || !this.bgmAudio) return;
      this.bgmAudio.currentTime = 0;
      this.bgmAudio.play().catch(() => {});
    },

    stopBgm() {
      if (this.bgmAudio) {
        this.bgmAudio.pause();
      }
    },

    syncBgmState(inBattle) {
      if (!this.bgmAudio) return;
      if (this.enabled && this.bgmEnabled && inBattle) {
        this.bgmAudio.play().catch(() => {});
      } else {
        this.bgmAudio.pause();
      }
    },

    _playClip(name, volume = 0.55) {
      const pool = this.clipPools[name];
      if (!this.enabled || !pool || !pool.length) return false;
      try {
        const idx = this.clipIdx[name] % pool.length;
        this.clipIdx[name] = (idx + 1) % pool.length;
        const a = pool[idx];
        a.currentTime = 0;
        a.volume = volume;
        a.play().catch(() => {});
        return true;
      } catch (_) {
        return false;
      }
    },

    _tone(freq, endFreq, dur, type = 'triangle', gainVal = 0.08, delay = 0) {
      if (!this.enabled || !this.ctx) return;
      const now = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(32, endFreq), now + dur);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(gainVal, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.01);
    },

    _noise(dur, filterFreq, q, gainVal = 0.07, delay = 0) {
      if (!this.enabled || !this.ctx || !this.noiseBuf) return;
      const now = this.ctx.currentTime + delay;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(filterFreq, now);
      filter.Q.setValueAtTime(q, now);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(gainVal, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      src.start(now);
      src.stop(now + dur + 0.01);
    },

    select() {
      this.unlock();
      if (!this._canPlay('select', 40)) return;
      if (!this._playClip('boop', 0.42)) {
        this._tone(520, 780, 0.08, 'sine', 0.06);
      }
    },

    waveHorn() {
      if (!this._canPlay('wave', 400)) return;
      // Crisp war drum + brass two-note rally horn
      this._tone(130, 58, 0.18, 'sine', 0.14, 0);
      this._tone(330, 330, 0.14, 'sawtooth', 0.04, 0.02);
      this._tone(440, 445, 0.24, 'triangle', 0.065, 0.13);
    },

    spawn() {
      if (!this._canPlay('spawn', 120)) return;
      this._tone(210, 340, 0.09, 'triangle', 0.045);
    },

    shoot(kind) {
      if (!this._canPlay('shoot_' + kind, 75)) return;
      if (kind === 'cannonball') {
        this._tone(120, 42, 0.22, 'sawtooth', 0.14);
        this._noise(0.16, 360, 0.8, 0.1);
      } else if (kind === 'bubble') {
        this._tone(420, 880, 0.12, 'sine', 0.05);
      } else {
        // Bow twang + arrow whoosh
        this._tone(360, 180, 0.07, 'triangle', 0.04);
        this._noise(0.08, 2200, 1.5, 0.04);
      }
    },

    heal() {
      if (!this._canPlay('heal', 120)) return;
      this._tone(587, 880, 0.11, 'sine', 0.05);
      this._tone(880, 1174, 0.12, 'sine', 0.04, 0.06);
    },

    hit(heavy) {
      if (!this._canPlay(heavy ? 'heavyHit' : 'hit', heavy ? 90 : 55)) return;
      if (heavy) {
        // Deep hammer slam + crunch
        this._tone(145, 42, 0.22, 'sine', 0.16);
        this._noise(0.16, 480, 0.9, 0.11);
      } else {
        // Crisp melee slash + thud
        this._noise(0.065, 1650, 1.8, 0.045);
        this._tone(260, 110, 0.055, 'triangle', 0.04);
      }
    },

    bubble() {
      if (!this._canPlay('bubble', 85)) return;
      this._tone(740, 320, 0.11, 'sine', 0.06);
      this._tone(520, 960, 0.07, 'sine', 0.045, 0.05);
    },

    kill() {
      if (!this._canPlay('kill', 70)) return;
      // Coin chime!
      this._tone(880, 1320, 0.08, 'sine', 0.045);
      this._tone(1320, 1760, 0.1, 'sine', 0.035, 0.05);
    },

    upgrade() {
      if (!this._canPlay('upgrade', 120)) return;
      this._tone(523, 659, 0.09, 'triangle', 0.075, 0);
      this._tone(659, 784, 0.09, 'triangle', 0.075, 0.07);
      this._tone(784, 1046, 0.16, 'triangle', 0.08, 0.14);
    },

    laugh() {
      this.unlock();
      if (!this._canPlay('laugh', 400)) return;
      if (!this._playClip('laugh', 0.72)) {
        const notes = [380, 520, 440, 600, 500, 700];
        notes.forEach((n, i) => {
          this._tone(n, n * 0.78, 0.09, 'sawtooth', 0.05, i * 0.085);
        });
      }
    },

    win() {
      this.stopBgm();
      const notes = [523, 659, 784, 1046];
      notes.forEach((n, i) => {
        this._tone(n, n * 1.01, 0.25, 'triangle', 0.09, i * 0.11);
      });
    },

    lose() {
      this.stopBgm();
      const notes = [392, 349, 311, 261];
      notes.forEach((n, i) => {
        this._tone(n, n * 0.92, 0.24, 'sawtooth', 0.06, i * 0.12);
      });
    },
  };

  MF.Sound = Sound;
})();
