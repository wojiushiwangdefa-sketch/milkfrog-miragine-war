(function () {
  'use strict';

  const MF = (window.MilkFrog = window.MilkFrog || {});

  /**
   * Deterministic LCG PRNG so LAN lockstep stays identical across peers.
   */
  class SeededRNG {
    constructor(seed) {
      this.seed = (seed >>> 0) || 123456789;
    }

    next() {
      this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0;
      return this.seed / 4294967296;
    }

    range(min, max) {
      return min + this.next() * (max - min);
    }

    int(min, max) {
      return Math.floor(this.range(min, max + 1));
    }

    pick(arr) {
      return arr[Math.floor(this.next() * arr.length)];
    }
  }

  MF.SeededRNG = SeededRNG;
})();
