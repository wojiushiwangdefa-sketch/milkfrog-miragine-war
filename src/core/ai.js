(function () {
  'use strict';

  const MF = (window.MilkFrog = window.MilkFrog || {});

  /**
   * Lightweight tactical AI for campaign & skirmish modes.
   * Reads enemy composition and occasionally counters or upgrades income.
   */
  class BattleAI {
    constructor(teamId = 1) {
      this.teamId = teamId;
      this.thinkTimer = 1.2;
    }

    reset() {
      this.thinkTimer = 1.2;
    }

    update(dt, core) {
      if (core.status !== 'playing') return;
      this.thinkTimer -= dt;
      if (this.thinkTimer > 0) return;

      const diff = core.stage ? core.stage.aiDifficulty : core.difficulty;
      this.thinkTimer = diff === 'easy' ? 2.8 : diff === 'hard' ? 1.05 : 1.7;

      const team = core.teams[this.teamId];
      const allowed = core.stage
        ? core.stage.allowedEnemyUnits
        : MF.UNITS.map((u) => u.id);

      // 1. Cast laugh roar if ready and enemies are pushing past midfield (symmetric for both teams)
      if (team.energy >= MF.CONST.LAUGH_MAX_ENERGY) {
        const threat = core.units.filter((u) =>
          u.team !== this.teamId &&
          (this.teamId === 1 ? u.x > MF.CONST.WORLD_W * 0.52 : u.x < MF.CONST.WORLD_W * 0.48)
        ).length;
        if (threat >= (diff === 'easy' ? 7 : 4)) {
          core.castLaugh(this.teamId);
          return;
        }
      }

      // 2. Spend spare gold on uncapped army power-up
      const upCost = core.getPowerUpgradeCost(this.teamId);
      const maxLevel = diff === 'easy' ? 2 : diff === 'hard' ? 12 : 5;
      if (team.powerLevel < maxLevel && team.gold >= upCost + 30) {
        if (core.rng.next() < (diff === 'hard' ? 0.55 : 0.3)) {
          core.upgradePower(this.teamId);
          return;
        }
      }

      // 3. Pick counter unit against player's current army
      const counts = { light: 0, heavy: 0, pike: 0, ranged: 0, cavalry: 0, support: 0 };
      let myFrontline = 0;
      let myHealers = 0;
      for (const u of core.units) {
        if (u.hp <= 0) continue;
        if (u.team !== this.teamId) {
          counts[u.def.unitClass] = (counts[u.def.unitClass] || 0) + 1;
        } else {
          if (u.def.isHealer) myHealers += 1;
          else if (u.def.unitClass === 'heavy' || u.def.unitClass === 'cavalry') myFrontline += 1;
        }
      }

      let pick = null;
      if (diff !== 'easy' && core.rng.next() < (diff === 'hard' ? 0.8 : 0.55)) {
        if ((counts.heavy >= 2 || counts.cavalry >= 2) && allowed.includes('spear')) pick = 'spear';
        else if ((counts.ranged >= 3 || counts.support >= 2) && allowed.includes('assassin') && core.rng.next() < 0.55) pick = 'assassin';
        else if (counts.ranged >= 3 && allowed.includes('shield')) pick = 'shield';
        else if (counts.light >= 5 && allowed.includes('mage')) pick = 'mage';
        else if (counts.light >= 4 && allowed.includes('archer')) pick = 'archer';
        else if (myFrontline >= 3 && myHealers < 2 && allowed.includes('healer') && core.rng.next() < 0.45) pick = 'healer';
        else if (team.gold >= 72 && allowed.includes('cannon') && core.rng.next() < 0.35) pick = 'cannon';
        else if (counts.pike >= 3 && allowed.includes('hammer')) pick = 'hammer';
      }

      if (!pick) {
        const pool = (core.stage && core.stage.preferred ? core.stage.preferred : allowed)
          .filter((id) => !(id === 'healer' && myFrontline < 2));
        pick = core.rng.pick(pool.length ? pool : allowed);
      }

      if (pick && allowed.includes(pick) && pick !== team.selectedUnitId) {
        core.selectUnit(this.teamId, pick);
      }
    }
  }

  MF.BattleAI = BattleAI;
})();
