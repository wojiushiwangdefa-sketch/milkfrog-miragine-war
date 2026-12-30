(function () {
  'use strict';

  const MF = (window.MilkFrog = window.MilkFrog || {});

  /**
   * Self-play trained champion weights (4-gen evolutionary tournament, 0 losses vs legacy Hard AI).
   */
  const TRAINED_GENOME = {
    counterHeavyToSpear: 3.25,
    counterCavalryToSpear: 4.35,
    counterRangedToShield: 2.59,
    counterRangedToCavalry: 2.78,
    counterRangedToAssassin: 2.02,
    counterLightToMage: 4.11,
    counterLightToHammer: 3.6,
    counterPikeToArcher: 4.66,
    counterPikeToMage: 2.57,
    needFrontlineBoost: 6.03,
    healerSynergyBoost: 4.51,
    cannonLateBoost: 3.83,
    upgradeAggression: 0.55,
    holdForUpgradeThreshold: 0.95,
    laughThreatCount: 5,
    laughFrontlinePush: 0.45,
  };

  const PROFILES = {
    easy: {
      thinkInterval: 2.4,
      smartRate: 0.35,
      useHold: false,
      maxPowerLv: 2,
      noise: 2.2,
      laughMin: 8,
    },
    normal: {
      thinkInterval: 1.0,
      smartRate: 0.72,
      useHold: false,
      maxPowerLv: 6,
      noise: 1.1,
      laughMin: 5,
    },
    hard: {
      thinkInterval: 0.32,
      smartRate: 0.96,
      useHold: true,
      maxPowerLv: 16,
      noise: 0.25,
      laughMin: 4,
    },
    master: {
      thinkInterval: 0.18,
      smartRate: 1.0,
      useHold: true,
      maxPowerLv: 24,
      noise: 0.05,
      laughMin: 3,
    },
  };

  class BattleAI {
    constructor(teamId = 1, customGenome = null) {
      this.teamId = teamId;
      this.customGenome = customGenome ? { ...TRAINED_GENOME, ...customGenome } : null;
      this.thinkTimer = 0.4;
    }

    get genome() {
      if (this.customGenome) return this.customGenome;
      if (MF.AIEvolver && MF.AIEvolver.state && MF.AIEvolver.state.champion) {
        return MF.AIEvolver.state.champion;
      }
      return TRAINED_GENOME;
    }

    reset() {
      this.thinkTimer = 0.4;
    }

    update(dt, core) {
      if (core.status !== 'playing') return;
      this.thinkTimer -= dt;
      if (this.thinkTimer > 0) return;

      const diff = core.stage ? core.stage.aiDifficulty : core.difficulty;
      const prof = PROFILES[diff] || PROFILES.normal;
      this.thinkTimer = prof.thinkInterval;

      const g = this.genome;
      const team = core.teams[this.teamId];
      const allowed = core.stage
        ? core.stage.allowedEnemyUnits
        : MF.UNITS.map((u) => u.id);

      const W = MF.CONST.WORLD_W;
      const isRight = this.teamId === 1;

      // Scan battlefield state
      const enemy = { light: 0, heavy: 0, pike: 0, ranged: 0, cavalry: 0, support: 0, total: 0, pushing: 0, closeToBase: 0 };
      const ally = { front: 0, back: 0, healers: 0, cannons: 0, total: 0 };

      for (const u of core.units) {
        if (u.hp <= 0) continue;
        if (u.team !== this.teamId) {
          enemy[u.def.unitClass] = (enemy[u.def.unitClass] || 0) + 1;
          enemy.total += 1;
          const pastMid = isRight ? u.x > W * g.laughFrontlinePush : u.x < W * (1 - g.laughFrontlinePush);
          if (pastMid) enemy.pushing += 1;
          const nearBase = isRight ? u.x > W * 0.72 : u.x < W * 0.28;
          if (nearBase) enemy.closeToBase += 1;
        } else {
          ally.total += 1;
          if (u.def.isHealer) ally.healers += 1;
          else if (u.defId === 'cannon') {
            ally.cannons += 1;
            ally.back += 1;
          } else if (u.def.unitClass === 'heavy' || u.def.unitClass === 'cavalry' || u.def.unitClass === 'pike') {
            ally.front += 1;
          } else {
            ally.back += 1;
          }
        }
      }

      // 1. Tactical Laugh Roar: save for big enemy pushes or emergency base defense
      if (team.energy >= MF.CONST.LAUGH_MAX_ENERGY) {
        if (enemy.closeToBase >= 3 || enemy.pushing >= Math.max(prof.laughMin, g.laughThreatCount)) {
          core.castLaugh(this.teamId);
          return;
        }
      }

      // 2. Smart Army Power-Up & Hold-to-Save Economy
      const upCost = core.getPowerUpgradeCost(this.teamId);
      const underAttack = enemy.closeToBase >= 3;

      if (team.powerLevel < prof.maxPowerLv && !underAttack) {
        if (team.gold >= upCost && (ally.total >= 5 || core.wave >= 3)) {
          if (core.rng.next() < g.upgradeAggression * prof.smartRate) {
            core.upgradePower(this.teamId);
            if (team.holdSpawn) core.toggleHoldSpawn(this.teamId, false);
            return;
          }
        } else if (
          prof.useHold &&
          core.wave >= 4 &&
          ally.front >= 3 &&
          team.gold >= upCost * g.holdForUpgradeThreshold &&
          core.waveTimer < 1.8
        ) {
          // Hold 1 wave to afford the next power upgrade cleanly!
          if (!team.holdSpawn) core.toggleHoldSpawn(this.teamId, true);
          return;
        }
      }

      if (team.holdSpawn) {
        // Release hold when under attack, or enough gold for upgrade/strong unit
        if (underAttack || team.gold >= upCost || ally.total < 4) {
          core.toggleHoldSpawn(this.teamId, false);
        }
      }

      // 3. Score every allowed unit using trained counter + synergy weights
      const scores = {};
      for (const id of allowed) {
        let s = 1.0 + (core.rng.next() - 0.5) * prof.noise;

        // Direct counter scoring
        if (id === 'spear') {
          s += enemy.heavy * g.counterHeavyToSpear * 0.45;
          s += enemy.cavalry * g.counterCavalryToSpear * 0.65;
        } else if (id === 'shield') {
          s += enemy.ranged * g.counterRangedToShield * 0.5;
          if (ally.front < 2) s += g.needFrontlineBoost;
          if (ally.front >= 6) s -= 2.2;
        } else if (id === 'cavalry') {
          s += enemy.ranged * g.counterRangedToCavalry * 0.55;
          s += enemy.support * 2.5;
          s -= enemy.pike * 1.4;
          if (ally.front < 2) s += g.needFrontlineBoost * 0.65;
        } else if (id === 'assassin') {
          s += (enemy.ranged + enemy.support * 1.5) * g.counterRangedToAssassin * 0.45;
          s -= enemy.heavy * 0.5;
          if (core.wave <= 2) s -= 1.2;
        } else if (id === 'archer') {
          s += enemy.pike * g.counterPikeToArcher * 0.55;
          s += enemy.light * 0.45;
          s -= enemy.heavy * 0.55;
          if (ally.front >= 2) s += 1.4;
        } else if (id === 'mage') {
          s += enemy.light * g.counterLightToMage * 0.35;
          s += enemy.pike * g.counterPikeToMage * 0.45;
          if (enemy.total >= 8) s += 1.8;
          if (ally.front >= 2) s += 1.2;
        } else if (id === 'hammer') {
          s += enemy.light * g.counterLightToHammer * 0.35;
          s += enemy.heavy * 0.65;
          if (ally.front < 3) s += g.needFrontlineBoost * 0.85;
          if (core.wave >= 3) s += 1.1;
        } else if (id === 'healer') {
          if (ally.front >= 3 && ally.healers < 3) {
            s += g.healerSynergyBoost + ally.front * 0.35;
          } else {
            s -= 6.0; // Never spam healers without frontline
          }
        } else if (id === 'cannon') {
          if (ally.front >= 3 && ally.cannons < 3 && (team.gold >= 58 || core.wave >= 5)) {
            s += g.cannonLateBoost + enemy.heavy * 0.45;
          } else {
            s -= 4.5;
          }
        } else if (id === 'recruit') {
          // Great early income builder & emergency blocker
          if (core.wave <= 2) s += 2.2;
          else if (underAttack && team.gold < 24) s += 3.0;
          else s -= 1.5;
        }

        // Affordability check right before wave fires so AI doesn't waste a wave with 0 spawns
        const def = MF.UNIT_MAP[id];
        const projectedGold = team.gold + core.getIncomePerSec(this.teamId) * Math.max(0, core.waveTimer);
        if (def && projectedGold < def.cost) {
          s -= underAttack ? 8.0 : 3.5;
        }

        scores[id] = s;
      }

      // Pick best unit (or slightly randomized on easy/normal)
      let bestId = allowed[0];
      let bestScore = -Infinity;
      for (const id of allowed) {
        if (scores[id] > bestScore) {
          bestScore = scores[id];
          bestId = id;
        }
      }

      if (bestId && bestId !== team.selectedUnitId) {
        core.selectUnit(this.teamId, bestId);
      }
    }
  }

  MF.BattleAI = BattleAI;
  MF.TRAINED_AI_GENOME = TRAINED_GENOME;
})();
