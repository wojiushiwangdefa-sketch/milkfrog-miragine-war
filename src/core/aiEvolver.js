(function () {
  'use strict';

  const MF = (window.MilkFrog = window.MilkFrog || {});
  const STORAGE_KEY = 'milkfrog_ga_evolution_v2';
  const ROSTER_KEY = 'milkfrog_saved_frogs_v1';

  const GENE_BOUNDS = {
    counterHeavyToSpear: [0.3, 8.0],
    counterCavalryToSpear: [0.3, 8.0],
    counterRangedToShield: [0.3, 8.0],
    counterRangedToCavalry: [0.3, 8.0],
    counterRangedToAssassin: [0.3, 8.0],
    counterLightToMage: [0.3, 8.0],
    counterLightToHammer: [0.3, 8.0],
    counterPikeToArcher: [0.3, 8.0],
    counterPikeToMage: [0.3, 8.0],
    needFrontlineBoost: [0.4, 8.5],
    healerSynergyBoost: [0.2, 7.5],
    cannonLateBoost: [0.2, 7.5],
    upgradeAggression: [0.15, 1.0],
    holdForUpgradeThreshold: [0.55, 0.95],
    laughThreatCount: [2, 8],
    laughFrontlinePush: [0.35, 0.65],
  };

  const KEYS = Object.keys(GENE_BOUNDS);

  // Diverse archetype examiners in the Hall of Fame League (prevents rock-paper-scissors cycling)
  const ARCHETYPE_EXAMINERS = [
    {
      name: '🛡️盾奶炮台考官',
      genome: {
        counterHeavyToSpear: 2.6, counterCavalryToSpear: 3.0, counterRangedToShield: 5.5,
        counterRangedToCavalry: 1.5, counterRangedToAssassin: 1.2, counterLightToMage: 3.0,
        counterLightToHammer: 2.8, counterPikeToArcher: 3.2, counterPikeToMage: 2.6,
        needFrontlineBoost: 6.8, healerSynergyBoost: 6.2, cannonLateBoost: 6.0,
        upgradeAggression: 0.65, holdForUpgradeThreshold: 0.85, laughThreatCount: 4, laughFrontlinePush: 0.45,
      },
    },
    {
      name: '⚡冲锋刺客考官',
      genome: {
        counterHeavyToSpear: 2.8, counterCavalryToSpear: 2.5, counterRangedToShield: 1.5,
        counterRangedToCavalry: 6.5, counterRangedToAssassin: 6.2, counterLightToMage: 2.4,
        counterLightToHammer: 3.2, counterPikeToArcher: 4.5, counterPikeToMage: 2.2,
        needFrontlineBoost: 3.8, healerSynergyBoost: 1.2, cannonLateBoost: 1.5,
        upgradeAggression: 0.45, holdForUpgradeThreshold: 0.9, laughThreatCount: 5, laughFrontlinePush: 0.5,
      },
    },
    {
      name: '🔱长矛防反考官',
      genome: {
        counterHeavyToSpear: 6.5, counterCavalryToSpear: 6.8, counterRangedToShield: 3.2,
        counterRangedToCavalry: 2.2, counterRangedToAssassin: 2.0, counterLightToMage: 4.8,
        counterLightToHammer: 4.5, counterPikeToArcher: 5.2, counterPikeToMage: 3.8,
        needFrontlineBoost: 5.2, healerSynergyBoost: 3.2, cannonLateBoost: 2.8,
        upgradeAggression: 0.72, holdForUpgradeThreshold: 0.82, laughThreatCount: 4, laughFrontlinePush: 0.46,
      },
    },
  ];

  function clampGene(key, val) {
    const [lo, hi] = GENE_BOUNDS[key];
    const v = Math.max(lo, Math.min(hi, val));
    return key === 'laughThreatCount' ? Math.round(v) : Number(v.toFixed(2));
  }

  // Box-Muller Gaussian N(0, 1)
  function randn() {
    let u = 0, v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  }

  function randomGenome() {
    const g = {};
    for (const k of KEYS) {
      const [lo, hi] = GENE_BOUNDS[k];
      g[k] = clampGene(k, lo + Math.random() * (hi - lo));
    }
    return g;
  }

  /**
   * True Population-based Genetic Algorithm (GA) + Hall-of-Fame Co-Evolution:
   * - Population of 8 real-encoded 16-gene chromosomes
   * - Tournament selection + Elitism (top 2 preserved)
   * - BLX-alpha / uniform Crossover between different fighting styles
   * - Simulated-Annealing Gaussian Mutation + Random Immigrant diversity injection
   * - Multi-archetype Hall of Fame fitness evaluation (breaks rock-paper-scissors loops!)
   */
  const AIEvolver = {
    POP_SIZE: 8,
    ELITE_COUNT: 2,
    state: null,

    init() {
      this.state = this._load() || this._createInitialPopulation(false);
      return this.state;
    },

    _createInitialPopulation(pureRandom = false) {
      const pop = [];
      for (let i = 0; i < this.POP_SIZE; i++) {
        let genome;
        let origin;
        if (!pureRandom && i === 0 && MF.TRAINED_AI_GENOME) {
          genome = { ...MF.TRAINED_AI_GENOME };
          origin = '初始种子';
        } else if (!pureRandom && i <= 3) {
          genome = this.gaussianMutate(ARCHETYPE_EXAMINERS[(i - 1) % ARCHETYPE_EXAMINERS.length].genome, 0.25);
          origin = '流派初态';
        } else {
          genome = randomGenome();
          origin = '随机初始';
        }
        pop.push({
          id: i + 1,
          genome,
          fitness: 50,
          wins: 0,
          losses: 0,
          origin,
          style: this.classifyStyle(genome),
        });
      }

      const st = {
        generation: 1,
        totalMatches: 0,
        championWins: 0,
        challengerTakeovers: 0,
        mutationSigma: 0.32,
        diversity: this.calcDiversity(pop),
        population: pop,
        champion: { ...pop[0].genome },
        championFitness: 50,
        championStyle: pop[0].style,
        hof: ARCHETYPE_EXAMINERS.map((e) => ({ name: e.name, genome: { ...e.genome } })),
        history: [
          {
            gen: 1,
            note: pureRandom ? 'GA 从零随机初始化 8 个体种群' : 'GA 初始化 8 个体多种群（含 3 大流派考官）',
            bestFit: 50,
            avgFit: 50,
          },
        ],
      };
      this.state = st;
      this._save();
      return st;
    },

    resetToRookie() {
      return this._createInitialPopulation(true);
    },

    _load() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.population) || !parsed.champion) return null;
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

    classifyStyle(g) {
      const scores = [
        ['🛡️盾奶炮台', g.needFrontlineBoost + g.healerSynergyBoost + g.cannonLateBoost],
        ['⚡冲锋刺客', g.counterRangedToCavalry + g.counterRangedToAssassin + (8 - g.cannonLateBoost) * 0.4],
        ['🔱长矛防反', g.counterHeavyToSpear + g.counterCavalryToSpear + g.counterPikeToArcher],
        ['🔮法师控场', g.counterLightToMage + g.counterPikeToMage + g.counterLightToHammer],
        ['💎科技强化', g.upgradeAggression * 14 + g.needFrontlineBoost * 0.6],
      ];
      scores.sort((a, b) => b[1] - a[1]);
      return scores[0][0];
    },

    calcRating(g) {
      const synergy = (g.needFrontlineBoost + g.healerSynergyBoost + g.cannonLateBoost) * 7.5;
      const counters =
        (g.counterHeavyToSpear +
          g.counterCavalryToSpear +
          g.counterRangedToShield +
          g.counterRangedToCavalry +
          g.counterLightToMage +
          g.counterPikeToArcher) *
        4.8;
      return Math.round(60 + synergy + counters + g.upgradeAggression * 42);
    },

    /**
     * Normalized genetic diversity (0..100%) across the population.
     * Used to trigger immigrant injection when diversity collapses.
     */
    calcDiversity(pop) {
      if (!pop || pop.length < 2) return 0;
      let sumStd = 0;
      for (const k of KEYS) {
        const [lo, hi] = GENE_BOUNDS[k];
        const span = Math.max(0.01, hi - lo);
        const vals = pop.map((ind) => (ind.genome[k] - lo) / span);
        const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
        const variance = vals.reduce((a, v) => a + (v - mean) * (v - mean), 0) / vals.length;
        sumStd += Math.sqrt(variance);
      }
      return Math.min(100, Math.round((sumStd / KEYS.length) * 320));
    },

    /**
     * BLX-alpha Crossover: blends two parent chromosomes with slight exploration margin.
     */
    crossover(pA, pB) {
      const child = {};
      for (const k of KEYS) {
        const a = pA[k];
        const b = pB[k];
        if (Math.random() < 0.5) {
          // Uniform gene pick
          child[k] = clampGene(k, Math.random() < 0.5 ? a : b);
        } else {
          // BLX-0.25 arithmetic blend
          const lo = Math.min(a, b);
          const hi = Math.max(a, b);
          const d = hi - lo;
          const v = lo - 0.25 * d + Math.random() * (d * 1.5);
          child[k] = clampGene(k, v);
        }
      }
      return child;
    },

    /**
     * Adaptive Gaussian Mutation (step size annealed by sigma).
     */
    gaussianMutate(genome, sigma = 0.28) {
      const out = { ...genome };
      for (const k of KEYS) {
        if (Math.random() < 0.35) {
          const [lo, hi] = GENE_BOUNDS[k];
          const step = randn() * sigma * (hi - lo) * 0.28;
          out[k] = clampGene(k, out[k] + step);
        }
      }
      return out;
    },

    // Compatibility alias for live watch mode
    mutate(genome, sigma) {
      return this.gaussianMutate(genome, sigma || this.state.mutationSigma);
    },

    /**
     * Generate a GA offspring challenger for live watch mode using real GA operators:
     * Crossover of two tournament-selected parents + Gaussian mutation (or Immigrant).
     */
    breedLiveChallenger() {
      if (!this.state) this.init();
      const pop = this.state.population;
      const sigma = this.state.mutationSigma;

      // Low diversity -> inject fresh immigrant to escape local optimum!
      if (this.state.diversity < 22 && Math.random() < 0.5) {
        const g = randomGenome();
        return { genome: g, origin: '🌍基因移民', style: this.classifyStyle(g) };
      }

      const p1 = this._tournamentPick(pop);
      const p2 = this._tournamentPick(pop);
      if (p1 !== p2 && Math.random() < 0.72) {
        const crossed = this.crossover(p1.genome, p2.genome);
        const child = this.gaussianMutate(crossed, sigma * 0.75);
        return {
          genome: child,
          origin: `🧬杂交(${p1.style.slice(0, 2)}×${p2.style.slice(0, 2)})`,
          style: this.classifyStyle(child),
        };
      }

      const mutated = this.gaussianMutate(p1.genome, sigma);
      return {
        genome: mutated,
        origin: `🎲高斯变异(σ=${sigma.toFixed(2)})`,
        style: this.classifyStyle(mutated),
      };
    },

    _tournamentPick(pop, k = 3) {
      let best = pop[Math.floor(Math.random() * pop.length)];
      for (let i = 1; i < k; i++) {
        const cand = pop[Math.floor(Math.random() * pop.length)];
        if (cand.fitness > best.fitness) best = cand;
      }
      return best;
    },

    /**
     * Headless single match helper returning fitness delta for team 0.
     */
    _simMatch(g0, g1, seed, maxSec = 135) {
      const core = new MF.BattleCore({ mode: 'skirmish', difficulty: 'hard', seed });
      const ai0 = new MF.BattleAI(0, g0);
      const ai1 = new MF.BattleAI(1, g1);
      for (let i = 0; i < 60 * maxSec; i++) {
        ai0.update(1 / 60, core);
        ai1.update(1 / 60, core);
        core.step(1 / 60);
        if (core.status === 'ended') break;
      }
      const hpDiff = (core.teams[0].hp - core.teams[1].hp) / MF.CONST.BASE_MAX_HP;
      const push = (core.getFrontlineX() - 1600) / 1400;
      const killDiff = (core.teams[0].kills - core.teams[1].kills) * 0.015;
      let winBonus = 0;
      if (core.winner === 0) winBonus = 1.0 + (maxSec - core.time) / (maxSec * 2);
      else if (core.winner === 1) winBonus = -1.0;
      return {
        winner: core.winner,
        score0: 50 + (winBonus * 26 + hpDiff * 16 + push * 8 + killDiff * 10),
        time: core.time,
      };
    },

    /**
     * Run ONE FULL GA GENERATION:
     * 1. Evaluate every individual in the population against Hall of Fame multi-style examiners + peer
     * 2. Rank by multi-opponent fitness (eliminating rock-paper-scissors bias!)
     * 3. Elitism (keep top 2) + Tournament Selection + BLX Crossover + Annealed Gaussian Mutation + Immigrant
     */
    runGAGeneration() {
      if (!this.state) this.init();
      const s = this.state;
      const pop = s.population;
      const hof = s.hof;

      // 1. Evaluate population against Hall of Fame league (3 archetypes + past champ)
      for (let i = 0; i < pop.length; i++) {
        const ind = pop[i];
        let totalScore = 0;
        let wins = 0;
        let losses = 0;

        // Play 2 diverse HoF examiners + 1 peer (balanced & fast in browser!)
        const opp1 = hof[i % hof.length].genome;
        const opp2 = hof[(i + 1) % hof.length].genome;
        const peer = pop[(i + 3) % pop.length].genome;

        for (const [oi, opp] of [opp1, opp2, peer].entries()) {
          const r = this._simMatch(ind.genome, opp, (Date.now() + i * 131 + oi * 977) >>> 0, 125);
          totalScore += r.score0;
          if (r.winner === 0 || (r.winner === null && r.score0 > 52)) wins++;
          else if (r.winner === 1 || r.score0 < 48) losses++;
          s.totalMatches += 1;
        }

        ind.fitness = Number((totalScore / 3).toFixed(1));
        ind.wins = wins;
        ind.losses = losses;
        ind.style = this.classifyStyle(ind.genome);
      }

      // 2. Sort by fitness descending
      pop.sort((a, b) => b.fitness - a.fitness);
      const best = pop[0];
      const avgFit = Number((pop.reduce((acc, x) => acc + x.fitness, 0) / pop.length).toFixed(1));

      // Update Hall of Fame with new champion if distinct
      s.generation += 1;
      s.champion = { ...best.genome };
      s.championFitness = best.fitness;
      s.championStyle = best.style;

      if (hof.length >= 5) hof.splice(3, 1); // Keep 3 fixed archetypes + 2 recent champs
      hof.push({ name: `Gen${s.generation}冠军(${best.style})`, genome: { ...best.genome } });

      // 3. Simulated annealing of mutation sigma (with floor & diversity rebound)
      s.diversity = this.calcDiversity(pop);
      if (s.diversity < 25) {
        s.mutationSigma = Math.min(0.45, Number((s.mutationSigma + 0.08).toFixed(2)));
      } else {
        s.mutationSigma = Math.max(0.14, Number((s.mutationSigma * 0.93).toFixed(2)));
      }

      // 4. Breed next generation: Elitism + Crossover + Mutation + 1 Immigrant
      const nextPop = [];
      for (let e = 0; e < this.ELITE_COUNT; e++) {
        nextPop.push({
          ...pop[e],
          genome: { ...pop[e].genome },
          origin: e === 0 ? '👑精英冠军' : '⭐精英亚军',
        });
      }

      while (nextPop.length < this.POP_SIZE - 1) {
        const p1 = this._tournamentPick(pop, 3);
        const p2 = this._tournamentPick(pop, 3);
        const childG = this.gaussianMutate(this.crossover(p1.genome, p2.genome), s.mutationSigma);
        nextPop.push({
          id: nextPop.length + 1,
          genome: childG,
          fitness: avgFit,
          wins: 0,
          losses: 0,
          origin: `🧬杂交(${p1.style.slice(0, 2)}×${p2.style.slice(0, 2)})`,
          style: this.classifyStyle(childG),
        });
      }

      // 1 Random Immigrant every generation for permanent exploration
      const immG = randomGenome();
      nextPop.push({
        id: this.POP_SIZE,
        genome: immG,
        fitness: 45,
        wins: 0,
        losses: 0,
        origin: '🌍基因移民',
        style: this.classifyStyle(immG),
      });

      s.population = nextPop;
      s.diversity = this.calcDiversity(nextPop);
      const summary = `GA Gen ${s.generation}：最高适应度 ${best.fitness}（均分 ${avgFit}）· 冠军 ${best.style}`;
      s.history.unshift({
        gen: s.generation,
        note: summary,
        bestFit: best.fitness,
        avgFit,
      });
      if (s.history.length > 16) s.history.pop();
      this._save();

      return {
        generation: s.generation,
        bestFit: best.fitness,
        avgFit,
        diversity: s.diversity,
        style: best.style,
        summary,
      };
    },

    /**
     * Record a live watched match (Champion vs GA-bred Challenger).
     * If Challenger beats Champion, verify it against a random HoF examiner too
     * so rock-paper-scissors flukes don't replace a strong all-rounder!
     */
    recordEvolutionMatch(challengerObj, winner, timeSec, hp0, hp1, kills0 = 0, kills1 = 0, frontX = 1600) {
      if (!this.state) this.init();
      const s = this.state;
      const challengerGenome = challengerObj.genome || challengerObj;
      const origin = challengerObj.origin || '🎲变异体';
      const style = challengerObj.style || this.classifyStyle(challengerGenome);
      s.totalMatches += 1;

      let challengerWon = winner === 1;
      if (winner === null) {
        if (hp1 !== hp0) challengerWon = hp1 > hp0;
        else challengerWon = (1600 - frontX) / 100 + (kills1 - kills0) * 0.4 > 1.2;
      }

      let promoted = false;
      let summary = '';

      if (challengerWon) {
        // Hall of Fame League verification: challenger must also survive/win vs a different archetype examiner!
        const examiner = s.hof[s.totalMatches % ARCHETYPE_EXAMINERS.length];
        const hofCheck = this._simMatch(challengerGenome, examiner.genome, (Date.now() + 77) >>> 0, 115);
        s.totalMatches += 1;

        if (hofCheck.score0 >= 47) {
          promoted = true;
          s.generation += 1;
          s.challengerTakeovers += 1;
          s.championWins = 0;
          s.champion = { ...challengerGenome };
          s.championStyle = style;
          s.championFitness = Number(Math.max(s.championFitness + 1.5, hofCheck.score0 + 6).toFixed(1));
          // Replace weakest individual in population with new champion
          s.population[s.population.length - 1] = {
            id: s.population.length,
            genome: { ...challengerGenome },
            fitness: s.championFitness,
            wins: 2,
            losses: 0,
            origin,
            style,
          };
          s.diversity = this.calcDiversity(s.population);
          summary = `🧬 GA 突破！Gen ${s.generation} [${style}]（${origin}）通过 ${examiner.name} 复核登基！`;
          s.history.unshift({ gen: s.generation, note: summary, bestFit: s.championFitness, avgFit: s.championFitness });
          if (s.history.length > 16) s.history.pop();
        } else {
          // Beat champion only via rock-paper-scissors cheese, failed HoF exam!
          s.championWins += 1;
          summary = `⚖️ ${origin}[${style}] 虽克制前代，但未通过 ${examiner.name} 复核，冠军 Gen ${s.generation} 保留！`;
        }
      } else {
        s.championWins += 1;
        summary = `👑 Gen ${s.generation} [${s.championStyle}] 守擂成功（连胜 ${s.championWins} 局，${Math.round(timeSec)}s）`;
      }

      this._save();
      return { promoted, gen: s.generation, summary };
    },

    /**
     * Strategy-based Fixed-Budget Training (Fair 5-Gen Competition Mode!):
     * Everyone starts from the same fair baseline and uses the exact same iteration budget,
     * so players compete on TRAINING STRATEGY (direction, sparring partner, exploration boldness,
     * and 3 coach sliders) instead of mindless grinding time!
     */
    runStrategyTraining(plan = {}) {
      const rounds = Math.max(1, Math.min(10, Number(plan.rounds) || 5));
      const styleKey = plan.style || 'balanced'; // balanced | shield | rush | counter | mage
      const sparring = plan.sparring || 'all';   // all | shield | rush | counter
      const boldness = plan.boldness || 'mid';   // safe | mid | wild
      const frontPref = Number(plan.frontPref ?? 5);   // 1..10
      const cannonPref = Number(plan.cannonPref ?? 5); // 1..10
      const techPref = Number(plan.techPref ?? 5);     // 1..10

      const sigmaMap = { safe: 0.16, mid: 0.30, wild: 0.48 };
      const initSigma = sigmaMap[boldness] || 0.30;

      // Build fair starting seed guided by coach's chosen style + sliders
      let baseGenome = { ...MF.TRAINED_AI_GENOME };
      if (styleKey === 'shield') baseGenome = { ...ARCHETYPE_EXAMINERS[0].genome };
      else if (styleKey === 'rush') baseGenome = { ...ARCHETYPE_EXAMINERS[1].genome };
      else if (styleKey === 'counter') baseGenome = { ...ARCHETYPE_EXAMINERS[2].genome };
      else if (styleKey === 'mage') {
        baseGenome = {
          ...MF.TRAINED_AI_GENOME,
          counterLightToMage: 6.4,
          counterPikeToMage: 5.8,
          counterLightToHammer: 4.8,
          healerSynergyBoost: 4.2,
        };
      }

      // Apply coach sliders gently into the starting blueprint
      baseGenome.needFrontlineBoost = clampGene('needFrontlineBoost', 2.0 + frontPref * 0.62);
      baseGenome.healerSynergyBoost = clampGene('healerSynergyBoost', 1.2 + frontPref * 0.52);
      baseGenome.cannonLateBoost = clampGene('cannonLateBoost', 1.0 + cannonPref * 0.6);
      baseGenome.upgradeAggression = clampGene('upgradeAggression', 0.2 + techPref * 0.075);

      // Fresh fair population of 8 individuals
      const pop = [];
      for (let i = 0; i < this.POP_SIZE; i++) {
        const g = i === 0 ? { ...baseGenome } : this.gaussianMutate(baseGenome, initSigma);
        pop.push({
          id: i + 1,
          genome: g,
          fitness: 50,
          wins: 0,
          losses: 0,
          origin: i === 0 ? '教练蓝图' : '策略变体',
          style: this.classifyStyle(g),
        });
      }

      // Select sparring examiners according to coach strategy
      let examiners = ARCHETYPE_EXAMINERS.map((e) => ({ name: e.name, genome: { ...e.genome } }));
      if (sparring === 'shield') examiners = [examiners[0], examiners[0], examiners[2]];
      else if (sparring === 'rush') examiners = [examiners[1], examiners[1], examiners[0]];
      else if (sparring === 'counter') examiners = [examiners[2], examiners[2], examiners[1]];

      this.state = {
        generation: 0,
        totalMatches: 0,
        championWins: 0,
        challengerTakeovers: 0,
        mutationSigma: initSigma,
        diversity: this.calcDiversity(pop),
        population: pop,
        champion: { ...pop[0].genome },
        championFitness: 50,
        championStyle: pop[0].style,
        trainedBudget: rounds,
        strategyTag: `${this.classifyStyle(baseGenome)}·${rounds}代定额`,
        hof: examiners,
        history: [],
      };

      const logs = [];
      for (let r = 0; r < rounds; r++) {
        const res = this.runGAGeneration();
        logs.push(`第${r + 1}代：战力 ${res.bestFit} · ${res.style}`);
      }

      this._save();
      return {
        generation: this.state.generation,
        bestFit: this.state.championFitness,
        style: this.state.championStyle,
        logs,
        profile: this.getProfile(),
      };
    },

    // ================= Saved Frog Roster (Multi-slot persistent archive) =================
    getRoster() {
      try {
        const raw = localStorage.getItem(ROSTER_KEY);
        const list = raw ? JSON.parse(raw) : [];
        return Array.isArray(list) ? list : [];
      } catch (_) {
        return [];
      }
    },

    saveToRoster(name) {
      if (!this.state) this.init();
      const list = this.getRoster();
      const p = this.getProfile(name || `${this.state.championStyle}蛙`);
      const entry = {
        id: 'frog_' + Date.now(),
        name: p.name,
        gen: p.gen,
        style: p.style,
        fitness: p.fitness,
        budget: this.state.trainedBudget || p.gen,
        savedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        genome: { ...p.genome },
      };
      list.unshift(entry);
      if (list.length > 12) list.pop();
      try {
        localStorage.setItem(ROSTER_KEY, JSON.stringify(list));
      } catch (_) {}
      return entry;
    },

    loadFromRoster(id) {
      const list = this.getRoster();
      const found = list.find((x) => x.id === id);
      if (!found) return null;
      if (!this.state) this.init();
      this.state.champion = { ...found.genome };
      this.state.championStyle = found.style;
      this.state.championFitness = found.fitness;
      this.state.generation = found.gen;
      this.state.trainedBudget = found.budget || found.gen;
      if (this.state.population && this.state.population[0]) {
        this.state.population[0].genome = { ...found.genome };
        this.state.population[0].style = found.style;
      }
      this._save();
      return found;
    },

    deleteFromRoster(id) {
      const list = this.getRoster().filter((x) => x.id !== id);
      try {
        localStorage.setItem(ROSTER_KEY, JSON.stringify(list));
      } catch (_) {}
      return list;
    },

    getProfile(coachName) {
      if (!this.state) this.init();
      const s = this.state;
      return {
        name: (coachName || '我的奶蛙AI').slice(0, 12),
        gen: s.generation,
        style: s.championStyle || this.classifyStyle(s.champion),
        fitness: Number(s.championFitness || 50),
        genome: { ...s.champion },
      };
    },

    /**
     * Compact shareable DNA code (MF1:...) for async WeChat/QQ Cyber Cricket Duels!
     */
    exportCricketCode(coachName) {
      const p = this.getProfile(coachName);
      const vals = KEYS.map((k) => p.genome[k]);
      const payload = JSON.stringify({ n: p.name, g: p.gen, f: p.fitness, v: vals });
      const b64 = btoa(unescape(encodeURIComponent(payload)));
      return `MF1:${b64}`;
    },

    importCricketCode(rawCode) {
      const txt = String(rawCode || '').trim();
      if (!txt.startsWith('MF1:')) return null;
      try {
        const json = decodeURIComponent(escape(atob(txt.slice(4))));
        const data = JSON.parse(json);
        if (!data || !Array.isArray(data.v) || data.v.length !== KEYS.length) return null;
        const genome = {};
        KEYS.forEach((k, i) => {
          genome[k] = clampGene(k, Number(data.v[i]));
        });
        return {
          name: String(data.n || '神秘同学AI').slice(0, 12),
          gen: Number(data.g) || 1,
          fitness: Number(data.f) || 50,
          style: this.classifyStyle(genome),
          genome,
        };
      } catch (_) {
        return null;
      }
    },

    learnFromPlayerWin(core) {
      if (!this.state) this.init();
      const counts = { heavy: 0, cavalry: 0, ranged: 0, light: 0, pike: 0 };
      for (const u of core.units) {
        if (u.team === 0) counts[u.def.unitClass] = (counts[u.def.unitClass] || 0) + 1;
      }
      const g = { ...this.state.champion };
      let lesson = '强化综合运营';
      if (counts.heavy >= 2) {
        g.counterHeavyToSpear = clampGene('counterHeavyToSpear', g.counterHeavyToSpear + 0.55);
        lesson = '加强长矛反重甲';
      } else if (counts.cavalry >= 2) {
        g.counterCavalryToSpear = clampGene('counterCavalryToSpear', g.counterCavalryToSpear + 0.55);
        lesson = '加强长矛反冲锋';
      } else if (counts.ranged >= 3) {
        g.counterRangedToShield = clampGene('counterRangedToShield', g.counterRangedToShield + 0.5);
        g.counterRangedToCavalry = clampGene('counterRangedToCavalry', g.counterRangedToCavalry + 0.5);
        lesson = '加强盾蛙/冲锋克远程';
      } else if (counts.light >= 4) {
        g.counterLightToMage = clampGene('counterLightToMage', g.counterLightToMage + 0.5);
        lesson = '加强法师清人海';
      } else {
        g.upgradeAggression = clampGene('upgradeAggression', g.upgradeAggression + 0.06);
      }

      this.state.generation += 1;
      this.state.totalMatches += 1;
      this.state.champion = g;
      this.state.championStyle = this.classifyStyle(g);
      this.state.population[0].genome = { ...g };
      this.state.history.unshift({
        gen: this.state.generation,
        note: `败于玩家后定向基因进化：${lesson}`,
        bestFit: this.state.championFitness,
        avgFit: this.state.championFitness,
      });
      if (this.state.history.length > 16) this.state.history.pop();
      this._save();
      return { gen: this.state.generation, lesson };
    },
  };

  MF.AIEvolver = AIEvolver;
})();
