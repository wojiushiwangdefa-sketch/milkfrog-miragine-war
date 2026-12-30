(function () {
  'use strict';

  const MF = (window.MilkFrog = window.MilkFrog || {});
  const STORAGE_KEY = 'milkfrog_ai_evolution_v1';

  /**
   * Gen 1 starts as a naive rookie genome so the user can visibly watch it
   * evolve generation by generation into a tactical mastermind!
   */
  const ROOKIE_GENOME = {
    counterHeavyToSpear: 1.0,
    counterCavalryToSpear: 1.0,
    counterRangedToShield: 1.0,
    counterRangedToCavalry: 1.0,
    counterRangedToAssassin: 1.0,
    counterLightToMage: 1.0,
    counterLightToHammer: 1.0,
    counterPikeToArcher: 1.0,
    counterPikeToMage: 1.0,
    needFrontlineBoost: 1.0,
    healerSynergyBoost: 0.8,
    cannonLateBoost: 0.8,
    upgradeAggression: 0.25,
    holdForUpgradeThreshold: 0.85,
    laughThreatCount: 6,
    laughFrontlinePush: 0.55,
  };

  const KEYS = Object.keys(ROOKIE_GENOME);

  const AIEvolver = {
    state: null,

    init() {
      this.state = this._load() || this._createDefaultState();
      return this.state;
    },

    _createDefaultState() {
      return {
        generation: 1,
        totalMatches: 0,
        championWins: 0,
        challengerTakeovers: 0,
        champion: { ...MF.TRAINED_AI_GENOME },
        history: [
          {
            gen: 1,
            note: '初始冠军（4代预训练基础版）',
            power: this.calcRating(MF.TRAINED_AI_GENOME),
          },
        ],
      };
    },

    resetToRookie() {
      this.state = {
        generation: 1,
        totalMatches: 0,
        championWins: 0,
        challengerTakeovers: 0,
        champion: { ...ROOKIE_GENOME },
        history: [
          {
            gen: 1,
            note: '从零开始（第1代萌新AI）',
            power: this.calcRating(ROOKIE_GENOME),
          },
        ],
      };
      this._save();
      return this.state;
    },

    _load() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || !parsed.champion) return null;
        return parsed;
      } catch (_) {
        return null;
      }
    },

    _save() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      } catch (_) {}
    },

    getChampionGenome() {
      if (!this.state) this.init();
      return this.state.champion;
    },

    calcRating(g) {
      // Intuitive tactical IQ score for display
      const synergy = (g.needFrontlineBoost + g.healerSynergyBoost + g.cannonLateBoost) * 8;
      const counters =
        (g.counterHeavyToSpear +
          g.counterCavalryToSpear +
          g.counterRangedToShield +
          g.counterRangedToCavalry +
          g.counterLightToMage +
          g.counterPikeToArcher) *
        5;
      const econ = g.upgradeAggression * 45;
      return Math.round(60 + synergy + counters + econ);
    },

    mutate(genome, strength = 0.36) {
      const out = { ...genome };
      let changedCount = 0;
      for (const k of KEYS) {
        if (Math.random() < 0.45) {
          const delta = (Math.random() * 2 - 1) * strength;
          out[k] = Number(Math.max(0.2, Math.min(8.5, out[k] * (1 + delta) + (Math.random() - 0.5) * 0.35)).toFixed(2));
          changedCount++;
        }
      }
      if (changedCount === 0) {
        const rk = KEYS[Math.floor(Math.random() * KEYS.length)];
        out[rk] = Number(Math.max(0.2, Math.min(8.5, out[rk] + (Math.random() > 0.5 ? 0.6 : -0.4))).toFixed(2));
      }
      out.upgradeAggression = Number(Math.max(0.15, Math.min(1.0, out.upgradeAggression)).toFixed(2));
      out.holdForUpgradeThreshold = Number(Math.max(0.55, Math.min(0.95, out.holdForUpgradeThreshold)).toFixed(2));
      out.laughThreatCount = Math.max(2, Math.min(8, Math.round(out.laughThreatCount)));
      out.laughFrontlinePush = Number(Math.max(0.35, Math.min(0.65, out.laughFrontlinePush)).toFixed(2));
      return out;
    },

    /**
     * Record a finished Champion(team 0) vs Challenger(team 1) match.
     * Evaluates castle damage first, then frontline push & kill advantage on timeout
     * so every match reliably rewards strictly stronger tactics!
     */
    recordEvolutionMatch(challengerGenome, winner, timeSec, hp0, hp1, kills0 = 0, kills1 = 0, frontX = 1600) {
      if (!this.state) this.init();
      const s = this.state;
      s.totalMatches += 1;

      let challengerWon = winner === 1;
      if (winner === null) {
        if (hp1 !== hp0) {
          challengerWon = hp1 > hp0;
        } else {
          // Red (team 1) pushes left (smaller X is better for Red)
          const pushScore = (1600 - frontX) / 100;
          const killScore = (kills1 - kills0) * 0.4;
          challengerWon = pushScore + killScore > 1.2;
        }
      }
      let promoted = false;
      let summary = '';

      if (challengerWon) {
        promoted = true;
        s.generation += 1;
        s.challengerTakeovers += 1;
        s.championWins = 0;
        const diffDesc = this._describeKeyShift(s.champion, challengerGenome);
        s.champion = { ...challengerGenome };
        summary = `进化突破！Gen ${s.generation} 新冠军登基（${Math.round(timeSec)}s，${diffDesc}）`;
        s.history.unshift({
          gen: s.generation,
          note: `${Math.round(timeSec)}s 击败前代 · ${diffDesc}`,
          power: this.calcRating(s.champion),
        });
        if (s.history.length > 14) s.history.pop();
      } else {
        s.championWins += 1;
        summary = `Gen ${s.generation} 卫冕成功（连胜 ${s.championWins} 局，用时 ${Math.round(timeSec)}s）`;
      }

      this._save();
      return { promoted, gen: s.generation, summary };
    },

    /**
     * Online learning when a human beats the AI: nudge counter weights against
     * the player's most-used unit class so the AI adapts next game!
     */
    learnFromPlayerWin(core) {
      if (!this.state) this.init();
      const counts = { heavy: 0, cavalry: 0, ranged: 0, light: 0, pike: 0 };
      for (const u of core.units) {
        if (u.team === 0) counts[u.def.unitClass] = (counts[u.def.unitClass] || 0) + 1;
      }
      const g = { ...this.state.champion };
      let lesson = '强化综合运营';
      if (counts.heavy >= 2) {
        g.counterHeavyToSpear = Number(Math.min(8, g.counterHeavyToSpear + 0.45).toFixed(2));
        lesson = '学会加强长矛反重甲';
      } else if (counts.cavalry >= 2) {
        g.counterCavalryToSpear = Number(Math.min(8, g.counterCavalryToSpear + 0.5).toFixed(2));
        lesson = '学会加强长矛反冲锋';
      } else if (counts.ranged >= 3) {
        g.counterRangedToShield = Number(Math.min(8, g.counterRangedToShield + 0.45).toFixed(2));
        g.counterRangedToCavalry = Number(Math.min(8, g.counterRangedToCavalry + 0.4).toFixed(2));
        lesson = '学会用盾蛙/冲锋克远程';
      } else if (counts.light >= 4) {
        g.counterLightToMage = Number(Math.min(8, g.counterLightToMage + 0.45).toFixed(2));
        lesson = '学会用法师克制人海';
      } else {
        g.upgradeAggression = Number(Math.min(1, g.upgradeAggression + 0.06).toFixed(2));
      }

      this.state.generation += 1;
      this.state.totalMatches += 1;
      this.state.champion = g;
      this.state.history.unshift({
        gen: this.state.generation,
        note: `败于玩家后反思：${lesson}`,
        power: this.calcRating(g),
      });
      if (this.state.history.length > 14) this.state.history.pop();
      this._save();
      return { gen: this.state.generation, lesson };
    },

    /**
     * Fast headless batch training (runs N full battles in ~0.3s so user can accelerate evolution).
     */
    runFastBatch(count = 5) {
      if (!this.state) this.init();
      let promotions = 0;
      for (let i = 0; i < count; i++) {
        const strength = Math.max(0.18, 0.42 - this.state.generation * 0.01);
        const challenger = this.mutate(this.state.champion, strength);
        const core = new MF.BattleCore({
          mode: 'skirmish',
          difficulty: 'hard',
          seed: (Date.now() + i * 997) >>> 0,
        });
        const ai0 = new MF.BattleAI(0, this.state.champion);
        const ai1 = new MF.BattleAI(1, challenger);
        const maxSteps = 60 * 130;
        for (let step = 0; step < maxSteps; step++) {
          ai0.update(1 / 60, core);
          ai1.update(1 / 60, core);
          core.step(1 / 60);
          if (core.status === 'ended') break;
        }
        const res = this.recordEvolutionMatch(
          challenger,
          core.winner,
          core.time,
          core.teams[0].hp,
          core.teams[1].hp,
          core.teams[0].kills,
          core.teams[1].kills,
          core.getFrontlineX()
        );
        if (res.promoted) promotions += 1;
      }
      return {
        generation: this.state.generation,
        totalMatches: this.state.totalMatches,
        promotions,
      };
    },

    _describeKeyShift(oldG, newG) {
      const labels = {
        needFrontlineBoost: '前排意识',
        healerSynergyBoost: '奶妈协同',
        cannonLateBoost: '巨炮拆塔',
        counterHeavyToSpear: '长矛反重',
        counterCavalryToSpear: '长矛反骑',
        counterRangedToShield: '盾抗远程',
        counterRangedToCavalry: '冲锋切后',
        counterLightToMage: '法师清场',
        counterPikeToArcher: '弓箭点矛',
        upgradeAggression: '强化运营',
      };
      let bestKey = 'needFrontlineBoost';
      let bestDiff = 0;
      for (const k of Object.keys(labels)) {
        const d = (newG[k] || 0) - (oldG[k] || 0);
        if (Math.abs(d) > Math.abs(bestDiff)) {
          bestDiff = d;
          bestKey = k;
        }
      }
      return `${labels[bestKey]}${bestDiff >= 0 ? '↑' : '↓'}`;
    },
  };

  MF.AIEvolver = AIEvolver;
})();
