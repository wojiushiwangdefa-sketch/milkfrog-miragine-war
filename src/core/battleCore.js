(function () {
  'use strict';

  const MF = (window.MilkFrog = window.MilkFrog || {});
  const C = MF.CONST;

  class BattleCore {
    constructor(options = {}) {
      this.onEvent = options.onEvent || (() => {});
      this.reset(options);
    }

    reset(options = {}) {
      this.seed = options.seed || Date.now();
      this.rng = new MF.SeededRNG(this.seed);
      this.mode = options.mode || 'skirmish'; // 'campaign' | 'skirmish' | 'local2p'
      this.stage = options.stage || null;
      this.difficulty = options.difficulty || 'normal';

      this.status = 'playing'; // 'playing' | 'paused' | 'ended'
      this.winner = null; // 0 (blue/left) | 1 (red/right) | null
      this.tick = 0;
      this.time = 0;
      this.overdrive = false;
      this.wave = 0;
      // Spawn first wave slightly faster so players immediately see armies marching on the long map
      this.waveTimer = C.WAVE_INTERVAL * 0.3;
      this.nextId = 1;

      const isMaster = !this.stage && this.mode === 'skirmish' && this.difficulty === 'master';
      this.teams = [
        this._createTeam(0, C.BASE_MAX_HP, 0),
        this._createTeam(
          1,
          this.stage ? this.stage.enemyBaseHp : (isMaster ? Math.round(C.BASE_MAX_HP * 1.15) : C.BASE_MAX_HP),
          this.stage ? this.stage.enemyIncomeBonus : (isMaster ? 2.5 : 0)
        ),
      ];
      if (isMaster) {
        this.teams[1].powerLevel = 1;
      }

      this.units = [];
      this.projectiles = [];
      this.effects = []; // purely logical timers/pos for hit rings, laugh waves
      this.screenShake = 0;
      this.hitFlash = [0, 0];
    }

    _createTeam(id, maxHp, incomeBonus) {
      return {
        id,
        hp: maxHp,
        maxHp,
        gold: C.START_GOLD,
        earnedIncome: 0, // grows automatically as you spend gold on units (Miragine War rule)
        incomeBonus,
        powerLevel: 0, // uncapped army HP/ATK upgrade sink
        holdSpawn: false, // pause auto-spawning to save gold (Miragine tactic)
        selectedUnitId: MF.UNITS[0].id,
        autoBuy: true,
        energy: 35,
        laughAnim: 0,
        kills: 0,
        spawned: 0,
        lastWaveUnits: [],
      };
    }

    getIncomePerSec(teamId) {
      const t = this.teams[teamId];
      const base = Math.min(C.MAX_INCOME_PER_SEC, C.BASE_INCOME + t.earnedIncome + t.incomeBonus);
      return this.overdrive ? base * 1.25 : base;
    }

    getPowerUpgradeCost(teamId) {
      const t = this.teams[teamId];
      return C.POWER_UP_BASE_COST + t.powerLevel * C.POWER_UP_STEP;
    }

    toggleHoldSpawn(teamId, forceState) {
      const team = this.teams[teamId];
      if (!team) return false;
      team.holdSpawn = typeof forceState === 'boolean' ? forceState : !team.holdSpawn;
      this.onEvent('hold', { teamId, hold: team.holdSpawn });
      return team.holdSpawn;
    }

    selectUnit(teamId, unitId) {
      const team = this.teams[teamId];
      if (!team || !MF.UNIT_MAP[unitId]) return false;
      team.selectedUnitId = unitId;
      this.onEvent('select', { teamId, unitId });
      return true;
    }

    upgradePower(teamId) {
      if (this.status !== 'playing') return false;
      const team = this.teams[teamId];
      const cost = this.getPowerUpgradeCost(teamId);
      if (team.gold < cost) return false;
      team.gold -= cost;
      team.powerLevel += 1;
      this.onEvent('upgrade', { teamId, level: team.powerLevel, cost });
      return true;
    }

    castLaugh(teamId) {
      if (this.status !== 'playing') return false;
      const team = this.teams[teamId];
      if (team.energy < C.LAUGH_MAX_ENERGY) return false;
      team.energy = 0;
      team.laughAnim = 1.6;
      const enemyId = 1 - teamId;
      const dir = teamId === 0 ? 1 : -1;

      this.screenShake = Math.max(this.screenShake, 0.45);
      this.effects.push({
        type: 'laughWave',
        teamId,
        x: teamId === 0 ? C.LEFT_BASE_X + 90 : C.RIGHT_BASE_X - 90,
        y: C.GROUND_Y - 12,
        age: 0,
        duration: 0.75,
        dir,
      });

      for (const u of this.units) {
        if (u.hp <= 0 || u.team !== enemyId) continue;
        this._damageUnit(u, C.LAUGH_DMG, teamId, true);
        u.stunTimer = Math.max(u.stunTimer, C.LAUGH_STUN);
        u.x = this._clampUnitX(u.x + dir * C.LAUGH_KNOCKBACK);
        u.hurtFlash = 0.25;
      }

      this.onEvent('laugh', { teamId });
      return true;
    }

    /**
     * Miragine War authentic wave spawn:
     * When the countdown hits 0, each side spends ALL affordable gold on its selected unit
     * (up to generous formation/population cap) so armies march out in full ranks and gold never piles up!
     */
    _spawnWave() {
      this.wave += 1;
      this.onEvent('wave', { wave: this.wave });

      for (let teamId = 0; teamId < 2; teamId++) {
        const team = this.teams[teamId];
        const unitDef = MF.UNIT_MAP[team.selectedUnitId];
        let aliveCount = this.units.filter((u) => u.team === teamId && u.hp > 0).length;
        team.lastWaveUnits = [];

        // Player chose to hold spawning and save gold this wave
        if (team.holdSpawn) continue;
        if (!unitDef) continue;

        let spawnedThisWave = 0;
        let rankIdx = 0;

        // Spend all available gold on the selected unit type!
        while (
          team.gold >= unitDef.cost &&
          aliveCount + unitDef.count <= C.MAX_UNITS_PER_TEAM &&
          spawnedThisWave + unitDef.count <= C.MAX_WAVE_SPAWN_COUNT
        ) {
          team.gold -= unitDef.cost;
          team.earnedIncome = Math.min(
            C.MAX_INCOME_PER_SEC - C.BASE_INCOME,
            team.earnedIncome + unitDef.cost * C.INCOME_PER_SPEND
          );
          this._spawnSquad(teamId, unitDef, rankIdx);
          team.lastWaveUnits.push(unitDef.id);
          aliveCount += unitDef.count;
          spawnedThisWave += unitDef.count;
          rankIdx += 1;
        }

        // If player selected an expensive unit they can't afford yet and spawned nothing,
        // keep saving gold for the next wave (authentic Miragine War behavior!).
      }
    }

    _spawnSquad(teamId, def, rankIdx = 0) {
      const team = this.teams[teamId];
      const dir = teamId === 0 ? 1 : -1;
      const baseX = teamId === 0 ? C.LEFT_BASE_X + 86 : C.RIGHT_BASE_X - 86;
      const count = def.count;
      const powerMul = 1 + team.powerLevel * C.POWER_UP_BONUS;
      const maxHp = Math.round(def.hp * powerMul);

      for (let i = 0; i < count; i++) {
        const laneOffset =
          count === 1
            ? this.rng.range(-24, 24)
            : ((i / (count - 1)) - 0.5) * C.LANE_SPREAD * 1.75 + this.rng.range(-8, 8);
        const xOffset = (-rankIdx * 36 - i * 16) * dir + this.rng.range(-6, 6);
        const unit = {
          id: this.nextId++,
          team: teamId,
          defId: def.id,
          def,
          powerMul,
          x: this._clampUnitX(baseX + xOffset),
          laneY: C.GROUND_Y + laneOffset,
          hp: maxHp,
          maxHp,
          atkTimer: this.rng.range(0.05, 0.25),
          attackAnim: 0,
          hurtFlash: 0,
          stunTimer: 0,
          slowTimer: 0,
          walkPhase: this.rng.range(0, Math.PI * 2),
          state: 'walk',
          popScale: 0.45,
          charged: !!def.chargeBonus,
        };
        this.units.push(unit);
        team.spawned += 1;
      }

      this.onEvent('spawn', { teamId, unitId: def.id, count });
    }

    /**
     * Returns the current frontline X coordinate for auto-camera tracking.
     */
    getFrontlineX() {
      let maxBlue = C.LEFT_BASE_X + 180;
      let minRed = C.RIGHT_BASE_X - 180;
      let hasBlue = false;
      let hasRed = false;

      for (const u of this.units) {
        if (u.hp <= 0) continue;
        if (u.team === 0) {
          hasBlue = true;
          if (u.x > maxBlue) maxBlue = u.x;
        } else {
          hasRed = true;
          if (u.x < minRed) minRed = u.x;
        }
      }

      if (hasBlue && hasRed) {
        // Focus right on the clash point between the two frontlines
        return (maxBlue + minRed) * 0.5;
      }
      if (hasBlue) return Math.min(C.RIGHT_BASE_X - 240, maxBlue + 120);
      if (hasRed) return Math.max(C.LEFT_BASE_X + 240, minRed - 120);
      return C.WORLD_W * 0.5;
    }

    _clampUnitX(x) {
      return Math.max(C.LEFT_BASE_X + 26, Math.min(C.RIGHT_BASE_X - 26, x));
    }

    step(dt) {
      if (this.status !== 'playing') return;
      this.tick += 1;
      this.time += dt;
      if (!this.overdrive && this.time >= C.OVERDRIVE_TIME) {
        this.overdrive = true;
        this.onEvent('overdrive', { time: this.time });
      }
      this.screenShake = Math.max(0, this.screenShake - dt * 1.6);

      // Update income and energy
      for (let i = 0; i < 2; i++) {
        const t = this.teams[i];
        t.gold += this.getIncomePerSec(i) * dt;
        t.energy = Math.min(C.LAUGH_MAX_ENERGY, t.energy + 3.2 * dt);
        t.laughAnim = Math.max(0, t.laughAnim - dt);
        this.hitFlash[i] = Math.max(0, this.hitFlash[i] - dt * 2.8);
      }

      // Wave countdown
      this.waveTimer -= dt;
      if (this.waveTimer <= 0) {
        this._spawnWave();
        this.waveTimer = C.WAVE_INTERVAL;
      }

      // Update units
      for (const u of this.units) {
        if (u.hp <= 0) continue;
        u.hurtFlash = Math.max(0, u.hurtFlash - dt);
        u.attackAnim = Math.max(0, u.attackAnim - dt * 3.2);
        u.popScale = Math.min(1, u.popScale + dt * 4.5);

        if (u.slowTimer > 0) u.slowTimer -= dt;
        if (u.stunTimer > 0) {
          u.stunTimer -= dt;
          u.state = 'stun';
          continue;
        }

        const dir = u.team === 0 ? 1 : -1;

        // Support healer behavior: stay behind frontline allies and heal injured teammates
        if (u.def.isHealer) {
          const healTarget = this._findHealTarget(u);
          if (healTarget && Math.abs(healTarget.x - u.x) <= u.def.range) {
            u.state = 'attack';
            u.atkTimer -= dt * (this.overdrive ? 1.25 : 1);
            if (u.atkTimer <= 0) {
              u.atkTimer = u.def.atkCd;
              u.attackAnim = 1;
              this._performHeal(u, healTarget);
            }
          } else {
            // Advance toward frontmost ally (stopping safely behind) or slowly toward enemy
            const allyFront = this._findFrontAlly(u);
            const desiredX = allyFront
              ? allyFront.x - dir * 135
              : (u.team === 0 ? C.RIGHT_BASE_X - 240 : C.LEFT_BASE_X + 240);
            const diffX = desiredX - u.x;
            if (Math.abs(diffX) > 18) {
              u.state = 'walk';
              const moveDir = diffX > 0 ? 1 : -1;
              const slowMul = u.slowTimer > 0 ? 0.65 : 1;
              const odMul = this.overdrive ? 1.25 : 1;
              const speed = u.def.speed * 1.38 * slowMul * odMul;
              u.x = this._clampUnitX(u.x + moveDir * speed * dt);
              u.walkPhase += dt * speed * 0.14;
            } else {
              u.state = 'idle';
            }
          }
          continue;
        }

        const target = this._findTarget(u);
        const enemyBaseX = u.team === 0 ? C.RIGHT_BASE_X - 38 : C.LEFT_BASE_X + 38;
        const distToBase = Math.abs(enemyBaseX - u.x);

        const inRangeUnit = target && Math.abs(target.x - u.x) <= u.def.range;
        const inRangeBase = !inRangeUnit && distToBase <= u.def.range + 18;

        if (inRangeUnit || inRangeBase) {
          u.state = 'attack';
          u.atkTimer -= dt * (this.overdrive ? 1.25 : 1);
          if (u.atkTimer <= 0) {
            u.atkTimer = u.def.atkCd;
            u.attackAnim = 1;
            if (inRangeUnit) {
              this._performAttack(u, target, false);
            } else {
              this._performAttack(u, null, true);
            }
          }
        } else {
          u.state = 'walk';
          // Slightly boost march speed on long 3200px map; overdrive adds +25%
          const slowMul = u.slowTimer > 0 ? 0.65 : 1;
          const odMul = this.overdrive ? 1.25 : 1;
          const speed = u.def.speed * 1.38 * slowMul * odMul;
          u.x = this._clampUnitX(u.x + dir * speed * dt);
          u.walkPhase += dt * speed * 0.14;
        }
      }

      // Soft separation within same lane so frogs don't collapse to one pixel
      this._applySeparation(dt);

      // Update projectiles
      for (const p of this.projectiles) {
        if (p.dead) continue;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += p.gravity * dt;
        p.age += dt;

        // Check unit hit
        let hit = false;
        const enemyId = 1 - p.team;
        for (const u of this.units) {
          if (u.hp <= 0 || u.team !== enemyId) continue;
          if (Math.abs(u.x - p.x) < 26 && Math.abs(u.laneY - 22 - p.y) < 42) {
            this._resolveProjectileHit(p, u.x, u.laneY);
            hit = true;
            break;
          }
        }

        // Check base hit
        if (!hit) {
          const baseX = p.team === 0 ? C.RIGHT_BASE_X - 30 : C.LEFT_BASE_X + 30;
          if (Math.abs(p.x - baseX) < 34) {
            const baseMul = (p.def && p.def.baseBonus) ? p.def.baseBonus : 0.85;
            this._damageBase(enemyId, p.dmg * baseMul, p.team);
            this.effects.push({
              type: p.kind === 'cannonball' ? 'cannonBoom' : p.kind === 'bubble' ? 'bubblePop' : 'hitSpark',
              x: p.x,
              y: p.y,
              age: 0,
              duration: p.kind === 'cannonball' ? 0.45 : 0.35,
              radius: p.aoeRadius || 55,
            });
            if (p.kind === 'cannonball') {
              this.screenShake = Math.max(this.screenShake, 0.28);
              this.onEvent('hit', { heavy: true, cannon: true });
            }
            hit = true;
          }
        }

        if (hit || p.y > C.GROUND_Y + 26 || p.age > 2.4) {
          p.dead = true;
        }
      }

      // Cleanup dead units & projectiles & effects
      this.units = this.units.filter((u) => u.hp > 0);
      this.projectiles = this.projectiles.filter((p) => !p.dead);
      for (const fx of this.effects) fx.age += dt;
      this.effects = this.effects.filter((fx) => fx.age < fx.duration);
    }

    _findHealTarget(healer) {
      let best = null;
      let lowestRatio = 0.99;
      for (const a of this.units) {
        if (a.hp <= 0 || a.team !== healer.team || a.id === healer.id) continue;
        const ratio = a.hp / a.maxHp;
        if (ratio < lowestRatio && Math.abs(a.x - healer.x) <= healer.def.range + 90) {
          lowestRatio = ratio;
          best = a;
        }
      }
      return best;
    }

    _findFrontAlly(healer) {
      let best = null;
      let bestPos = healer.team === 0 ? -Infinity : Infinity;
      for (const a of this.units) {
        if (a.hp <= 0 || a.team !== healer.team || a.def.isHealer) continue;
        if ((healer.team === 0 && a.x > bestPos) || (healer.team === 1 && a.x < bestPos)) {
          bestPos = a.x;
          best = a;
        }
      }
      return best;
    }

    _performHeal(healer, target) {
      const healAmt = Math.round(healer.def.atk * (healer.powerMul || 1));
      const radius = healer.def.healRadius || 85;
      let healedAny = false;
      for (const a of this.units) {
        if (a.hp <= 0 || a.team !== healer.team) continue;
        if (Math.abs(a.x - target.x) <= radius && a.hp < a.maxHp) {
          const gain = Math.min(a.maxHp - a.hp, healAmt);
          a.hp += gain;
          healedAny = true;
          this.effects.push({
            type: 'healText',
            x: a.x,
            y: a.laneY - 56,
            text: `+${Math.round(gain)}`,
            age: 0,
            duration: 0.7,
          });
        }
      }
      if (healedAny) {
        this.effects.push({
          type: 'healRing',
          x: target.x,
          y: target.laneY - 12,
          radius,
          age: 0,
          duration: 0.45,
        });
        this.onEvent('heal', { teamId: healer.team });
      }
    }

    _findTarget(u) {
      const enemyId = 1 - u.team;
      let best = null;
      let bestDist = Infinity;
      for (const e of this.units) {
        if (e.hp <= 0 || e.team !== enemyId) continue;
        const dx = Math.abs(e.x - u.x);
        const dy = Math.abs(e.laneY - u.laneY) * 0.18;
        const score = dx + dy;
        if (score < bestDist) {
          bestDist = score;
          best = e;
        }
      }
      return best;
    }

    _calcDamage(attackerDef, targetDef, powerMul = 1) {
      // 150s+ mega-overdrive ensures no stalemate ever drags on: units hit 1.8x harder to finish castles!
      const dmgMul = this.time >= 150 ? 1.8 : (this.overdrive ? 1.2 : 1);
      let dmg = attackerDef.atk * powerMul * dmgMul;
      if (targetDef && attackerDef.bonusVs && attackerDef.bonusVs[targetDef.unitClass]) {
        dmg *= attackerDef.bonusVs[targetDef.unitClass];
      }
      if (targetDef && attackerDef.projectile && targetDef.rangedResist) {
        dmg *= 1 - targetDef.rangedResist;
      }
      if (targetDef && targetDef.armor) {
        dmg = Math.max(4, dmg - targetDef.armor);
      }
      return Math.round(dmg);
    }

    _performAttack(attacker, target, attackBase) {
      const def = attacker.def;
      const pMul = attacker.powerMul || 1;
      const dir = attacker.team === 0 ? 1 : -1;

      if (def.projectile) {
        const tx = attackBase
          ? (attacker.team === 0 ? C.RIGHT_BASE_X - 30 : C.LEFT_BASE_X + 30)
          : target.x;
        const ty = attackBase ? C.GROUND_Y - 68 : target.laneY - 26;
        const startX = attacker.x + dir * 20;
        const startY = attacker.laneY - 30;
        const dx = tx - startX;
        const dy = ty - startY;
        const dist = Math.max(40, Math.abs(dx));
        const speed = def.projSpeed || 360;
        const travelT = Math.min(1.1, dist / speed);
        const gravity = def.projectile === 'bubble' ? 90 : 320;
        this.projectiles.push({
          team: attacker.team,
          kind: def.projectile,
          def,
          powerMul: pMul,
          x: startX,
          y: startY,
          vx: dx / travelT,
          vy: (dy - 0.5 * gravity * travelT * travelT) / travelT,
          gravity,
          dmg: Math.round(def.atk * pMul),
          aoeRadius: def.aoeRadius || 0,
          slowDuration: def.slowDuration || 0,
          age: 0,
          dead: false,
        });
        this.onEvent('shoot', { teamId: attacker.team, kind: def.projectile });
        return;
      }

      // Melee attack
      if (attackBase) {
        const baseDmgMul = this.time >= 150 ? 1.8 : (this.overdrive ? 1.2 : 1);
        this._damageBase(1 - attacker.team, Math.round(def.atk * pMul * baseDmgMul), attacker.team);
        this.effects.push({
          type: 'hitSpark',
          x: attacker.team === 0 ? C.RIGHT_BASE_X - 36 : C.LEFT_BASE_X + 36,
          y: attacker.laneY - 28,
          age: 0,
          duration: 0.25,
        });
        this.onEvent('hit', { heavy: def.id === 'hammer' });
        return;
      }

      if (def.aoeRadius) {
        const enemyId = 1 - attacker.team;
        let hitAny = false;
        for (const e of this.units) {
          if (e.hp <= 0 || e.team !== enemyId) continue;
          if (Math.abs(e.x - target.x) <= def.aoeRadius) {
            const dmg = this._calcDamage(def, e.def, pMul);
            this._damageUnit(e, dmg, attacker.team, false);
            if (def.knockback) {
              e.x = this._clampUnitX(e.x + dir * def.knockback * 0.55);
            }
            hitAny = true;
          }
        }
        if (hitAny) {
          this.screenShake = Math.max(this.screenShake, 0.2);
          this.effects.push({
            type: 'slamRing',
            x: target.x,
            y: target.laneY,
            age: 0,
            duration: 0.35,
            radius: def.aoeRadius,
          });
          this.onEvent('hit', { heavy: true });
        }
      } else {
        let chargeMul = 1;
        if (attacker.charged && def.chargeBonus) {
          chargeMul = def.chargeBonus;
          attacker.charged = false;
        }
        const dmg = this._calcDamage(def, target.def, pMul * chargeMul);
        this._damageUnit(target, dmg, attacker.team, false);
        if (def.knockback) {
          target.x = this._clampUnitX(target.x + dir * def.knockback * 0.55);
        }
        this.effects.push({
          type: 'slashArc',
          x: attacker.x + dir * 24,
          y: attacker.laneY - 34,
          dir,
          color: chargeMul > 1 ? '#ffe36b' : (attacker.team === 0 ? '#a8e4ff' : '#ffb29e'),
          age: 0,
          duration: 0.22,
        });
        this.effects.push({
          type: 'hitSpark',
          x: target.x,
          y: target.laneY - 28,
          age: 0,
          duration: 0.24,
        });
        this.onEvent('hit', { heavy: chargeMul > 1, unitId: def.id });
      }
    }

    _resolveProjectileHit(p, hitX, hitY) {
      const enemyId = 1 - p.team;
      if (p.aoeRadius > 0) {
        for (const u of this.units) {
          if (u.hp <= 0 || u.team !== enemyId) continue;
          if (Math.abs(u.x - hitX) <= p.aoeRadius) {
            const dmg = this._calcDamage(p.def, u.def, p.powerMul || 1);
            this._damageUnit(u, dmg, p.team, false);
            if (p.slowDuration) {
              u.slowTimer = Math.max(u.slowTimer, p.slowDuration);
            }
          }
        }
        if (p.kind === 'cannonball') {
          this.screenShake = Math.max(this.screenShake, 0.24);
          this.effects.push({
            type: 'cannonBoom',
            x: hitX,
            y: hitY - 24,
            age: 0,
            duration: 0.45,
            radius: p.aoeRadius,
          });
          this.onEvent('hit', { heavy: true, cannon: true });
        } else {
          this.effects.push({
            type: 'bubblePop',
            x: hitX,
            y: hitY - 22,
            age: 0,
            duration: 0.42,
            radius: p.aoeRadius,
          });
          this.onEvent('hit', { heavy: false, bubble: true });
        }
      } else {
        let closest = null;
        let d = Infinity;
        for (const u of this.units) {
          if (u.hp <= 0 || u.team !== enemyId) continue;
          const dist = Math.abs(u.x - hitX);
          if (dist < d) {
            d = dist;
            closest = u;
          }
        }
        if (closest) {
          const dmg = this._calcDamage(p.def, closest.def, p.powerMul || 1);
          this._damageUnit(closest, dmg, p.team, false);
          this.effects.push({
            type: 'hitSpark',
            x: closest.x,
            y: closest.laneY - 24,
            age: 0,
            duration: 0.2,
          });
          this.onEvent('hit', { heavy: false });
        }
      }
    }

    _damageUnit(unit, amount, attackerTeam, fromLaugh) {
      if (unit.hp <= 0) return;
      unit.hp -= amount;
      unit.hurtFlash = 0.14;

      this.effects.push({
        type: 'dmgText',
        x: unit.x + this.rng.range(-10, 10),
        y: unit.laneY - 48 * unit.def.scale,
        text: `-${Math.round(amount)}`,
        color: fromLaugh ? '#ffe052' : '#fff6d6',
        age: 0,
        duration: 0.65,
      });

      if (unit.hp <= 0) {
        unit.hp = 0;
        const killer = this.teams[attackerTeam];
        killer.kills += 1;
        const bounty = Math.max(3, Math.round((unit.def.cost / unit.def.count) * 0.42));
        killer.gold += bounty;
        killer.energy = Math.min(C.LAUGH_MAX_ENERGY, killer.energy + 4.5);

        this.effects.push({
          type: 'poof',
          x: unit.x,
          y: unit.laneY - 18,
          age: 0,
          duration: 0.42,
        });
        this.effects.push({
          type: 'goldText',
          x: unit.x,
          y: unit.laneY - 62,
          text: `+${bounty}g`,
          age: 0,
          duration: 0.8,
        });
        this.onEvent('kill', { teamId: unit.team, attackerTeam, bounty });
      }
    }

    _damageBase(targetTeamId, amount, attackerTeam) {
      if (this.status !== 'playing') return;
      const team = this.teams[targetTeamId];
      team.hp = Math.max(0, team.hp - amount);
      this.hitFlash[targetTeamId] = 1;
      this.screenShake = Math.max(this.screenShake, 0.25);

      this.effects.push({
        type: 'dmgText',
        x: targetTeamId === 0 ? C.LEFT_BASE_X + 20 : C.RIGHT_BASE_X - 20,
        y: C.GROUND_Y - 135,
        text: `-${Math.round(amount)}`,
        color: '#ff7d66',
        age: 0,
        duration: 0.72,
      });

      if (team.hp <= 0) {
        this.status = 'ended';
        this.winner = attackerTeam;
        this.onEvent('end', { winner: attackerTeam });
      }
    }

    _applySeparation(dt) {
      const n = this.units.length;
      for (let i = 0; i < n; i++) {
        const a = this.units[i];
        if (a.hp <= 0) continue;
        for (let j = i + 1; j < n; j++) {
          const b = this.units[j];
          if (b.hp <= 0 || a.team !== b.team) continue;
          const dx = a.x - b.x;
          const dy = a.laneY - b.laneY;
          if (Math.abs(dy) < 20 && Math.abs(dx) < 26) {
            const push = (26 - Math.abs(dx)) * 1.4 * dt;
            const sign = dx >= 0 ? 1 : -1;
            a.x = this._clampUnitX(a.x + sign * push * 0.5);
            b.x = this._clampUnitX(b.x - sign * push * 0.5);
          }
        }
      }
    }
  }

  MF.BattleCore = BattleCore;
})();
