(function () {
  'use strict';

  const MF = (window.MilkFrog = window.MilkFrog || {});
  const C = MF.CONST;

  class BattleView {
    constructor(canvas, minimapCanvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.minimapCanvas = minimapCanvas;
      this.mctx = minimapCanvas ? minimapCanvas.getContext('2d') : null;

      this.bgImg = this._loadImg('assets/sprites/battle_bg.jpg');
      this.castleImgs = [
        this._loadImg('assets/sprites/castle_blue.png'),
        this._loadImg('assets/sprites/castle_red.png'),
      ];

      // Camera state (in world X coordinates: 0 .. WORLD_W - VIEW_W)
      this.camX = (C.WORLD_W - C.VIEW_W) * 0.5;
      this.targetCamX = this.camX;
      this.autoFollow = true;
      this.manualCooldown = 0;

      // Ambient particles (floating warm sunlit motes & clouds)
      this.motes = Array.from({ length: 28 }, (_, i) => ({
        x: (i * 137) % C.WORLD_W,
        y: 110 + ((i * 73) % 390),
        r: 2 + (i % 3),
        v: 12 + (i % 5) * 4,
        phase: i * 0.8,
      }));

      this.resize();
    }

    _loadImg(src) {
      const img = new Image();
      img.onload = () => {
        img._loaded = true;
      };
      img.src = src;
      return img;
    }

    resetCamera() {
      this.camX = (C.WORLD_W - C.VIEW_W) * 0.5;
      this.targetCamX = this.camX;
      this.autoFollow = true;
      this.manualCooldown = 0;
    }

    clampCam(x) {
      return Math.max(0, Math.min(C.WORLD_W - C.VIEW_W, x));
    }

    panBy(deltaWorldX) {
      this.autoFollow = false;
      this.manualCooldown = 4.5;
      this.targetCamX = this.clampCam(this.targetCamX + deltaWorldX);
      this.camX = this.clampCam(this.camX + deltaWorldX);
    }

    jumpToWorldX(worldX) {
      this.autoFollow = false;
      this.manualCooldown = 4.5;
      this.targetCamX = this.clampCam(worldX - C.VIEW_W * 0.5);
    }

    enableAutoFollow() {
      this.autoFollow = true;
      this.manualCooldown = 0;
    }

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = this.canvas.getBoundingClientRect();
      this.width = Math.max(320, rect.width || window.innerWidth);
      this.height = Math.max(240, rect.height || window.innerHeight);
      this.canvas.width = Math.round(this.width * dpr);
      this.canvas.height = Math.round(this.height * dpr);
      this.dpr = dpr;

      if (this.minimapCanvas) {
        const mr = this.minimapCanvas.getBoundingClientRect();
        const mw = Math.max(180, mr.width || 280);
        const mh = Math.max(26, mr.height || 34);
        this.minimapCanvas.width = Math.round(mw * dpr);
        this.minimapCanvas.height = Math.round(mh * dpr);
      }
    }

    getWorldScale() {
      return Math.min(this.width / C.VIEW_W, this.height / C.WORLD_H);
    }

    updateCamera(core, dt) {
      if (this.manualCooldown > 0) {
        this.manualCooldown = Math.max(0, this.manualCooldown - dt);
        if (this.manualCooldown === 0) {
          this.autoFollow = true;
        }
      }
      if (this.autoFollow && core) {
        const frontX = core.getFrontlineX();
        this.targetCamX = this.clampCam(frontX - C.VIEW_W * 0.5);
      }
      const smooth = 1 - Math.exp(-5.5 * dt);
      this.camX += (this.targetCamX - this.camX) * smooth;
    }

    render(core, dt) {
      this.updateCamera(core, dt || 0.016);

      const ctx = this.ctx;
      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

      const scale = this.getWorldScale();
      const drawW = C.VIEW_W * scale;
      const drawH = C.WORLD_H * scale;
      const offX = (this.width - drawW) * 0.5;
      const offY = (this.height - drawH) * 0.5;

      // Clean fill for letterbox bars
      const edgeGrad = ctx.createLinearGradient(0, 0, 0, this.height);
      edgeGrad.addColorStop(0, '#3897e8');
      edgeGrad.addColorStop(0.55, '#8fd4fa');
      edgeGrad.addColorStop(0.55, '#64b33d');
      edgeGrad.addColorStop(1, '#3d7424');
      ctx.fillStyle = edgeGrad;
      ctx.fillRect(0, 0, this.width, this.height);

      // Clip to viewport area
      ctx.beginPath();
      ctx.rect(offX, offY, drawW, drawH);
      ctx.clip();

      // Screen shake
      let sx = 0;
      let sy = 0;
      if (core.screenShake > 0) {
        sx = (Math.random() - 0.5) * 14 * core.screenShake;
        sy = (Math.random() - 0.5) * 10 * core.screenShake;
      }

      ctx.translate(offX + sx, offY + sy);
      ctx.scale(scale, scale);

      // World space transform via camera
      ctx.save();
      ctx.translate(-this.camX, 0);

      this._drawSeamlessBackground(ctx);
      this._drawLandmarks(ctx);
      this._drawCastle(ctx, 0, core.teams[0], core.hitFlash[0]);
      this._drawCastle(ctx, 1, core.teams[1], core.hitFlash[1]);

      // Depth-sorted MilkFrogs (only draw visible units + margin for high FPS)
      const visMin = this.camX - 140;
      const visMax = this.camX + C.VIEW_W + 140;
      const sorted = core.units
        .filter((u) => u.x >= visMin && u.x <= visMax)
        .sort((a, b) => a.laneY - b.laneY);

      for (const u of sorted) {
        MF.FrogRenderer.drawFrog(ctx, u.x, u.laneY, {
          team: u.team,
          visual: u.def.visual,
          scale: u.def.scale * u.popScale,
          facing: u.team === 0 ? 1 : -1,
          walkPhase: u.walkPhase,
          attackAnim: u.attackAnim,
          hurtFlash: u.hurtFlash,
          stunned: u.stunTimer > 0,
          slowed: u.slowTimer > 0,
        });
        this._drawUnitHpBar(ctx, u);
      }

      this._drawProjectiles(ctx, core.projectiles);
      this._drawEffects(ctx, core.effects);
      this._drawAmbientMotes(ctx, dt || 0.016);

      ctx.restore();
      ctx.restore();

      // Render top strategic minimap
      this._renderMinimap(core);
    }

    _drawSeamlessBackground(ctx) {
      const tileW = 1280;
      if (this.bgImg && this.bgImg._loaded) {
        // Mirror-tile across 3200px so seams are 100% invisible!
        const startTile = Math.floor(this.camX / tileW);
        const endTile = Math.ceil((this.camX + C.VIEW_W) / tileW);
        for (let t = startTile; t <= endTile; t++) {
          const x = t * tileW;
          ctx.save();
          if (Math.abs(t) % 2 === 1) {
            ctx.translate(x + tileW, 0);
            ctx.scale(-1, 1);
            ctx.drawImage(this.bgImg, 0, 0, tileW, C.WORLD_H);
          } else {
            ctx.drawImage(this.bgImg, x, 0, tileW, C.WORLD_H);
          }
          ctx.restore();
        }
      } else {
        const sky = ctx.createLinearGradient(0, 0, 0, C.WORLD_H);
        sky.addColorStop(0, '#3e99e8');
        sky.addColorStop(0.52, '#a7e4ff');
        sky.addColorStop(0.52, '#6ec246');
        sky.addColorStop(1, '#448228');
        ctx.fillStyle = sky;
        ctx.fillRect(this.camX, 0, C.VIEW_W, C.WORLD_H);
      }
    }

    _drawLandmarks(ctx) {
      // Midfield battle banner & distance markers so scrolling feels super tangible
      const midX = C.WORLD_W * 0.5;
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 248, 210, 0.5)';
      ctx.lineWidth = 4;
      ctx.setLineDash([12, 10]);
      ctx.beginPath();
      ctx.moveTo(midX, 392);
      ctx.lineTo(midX, 526);
      ctx.stroke();
      ctx.setLineDash([]);

      // Cute wooden signpost at midfield
      ctx.fillStyle = '#8b5228';
      ctx.strokeStyle = '#4e2712';
      ctx.lineWidth = 3;
      ctx.fillRect(midX - 4, 344, 8, 48);
      ctx.strokeRect(midX - 4, 344, 8, 48);
      ctx.fillStyle = '#ffdf6b';
      ctx.beginPath();
      ctx.roundRect(midX - 28, 326, 56, 22, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#5c2c12';
      ctx.font = '900 12px "Microsoft YaHei UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('中线', midX, 341);

      // Quarter milestones (25% / 75%)
      [C.WORLD_W * 0.25, C.WORLD_W * 0.75].forEach((mx, i) => {
        ctx.fillStyle = i === 0 ? 'rgba(60, 148, 255, 0.55)' : 'rgba(240, 82, 68, 0.55)';
        ctx.beginPath();
        ctx.arc(mx, 392, 6, 0, Math.PI * 2);
        ctx.fill();
      });

      ctx.restore();
    }

    _drawCastle(ctx, teamId, team, hitFlash) {
      const isLeft = teamId === 0;
      const cx = isLeft ? C.LEFT_BASE_X - 8 : C.RIGHT_BASE_X + 8;
      const baseY = 518;
      const img = this.castleImgs[teamId];

      ctx.save();
      ctx.translate(cx, baseY);

      // Ground shadow
      ctx.fillStyle = 'rgba(46, 26, 10, 0.36)';
      ctx.beginPath();
      ctx.ellipse(0, 2, 96, 24, 0, 0, Math.PI * 2);
      ctx.fill();

      if (img && img._loaded) {
        const h = 248;
        const w = h * (img.naturalWidth / img.naturalHeight);
        const shakeX = hitFlash > 0 ? Math.sin(Date.now() * 0.08) * 6 * hitFlash : 0;
        ctx.translate(shakeX, 0);
        if (!isLeft) ctx.scale(-1, 1);
        if (hitFlash > 0) {
          ctx.filter = 'brightness(1.7)';
        }
        ctx.drawImage(img, -w * 0.5, -h + 12, w, h);
        ctx.filter = 'none';
      } else {
        ctx.fillStyle = isLeft ? '#3282db' : '#de493c';
        ctx.fillRect(-54, -170, 108, 170);
      }

      // Damage smoke puffs when castle HP < 60%
      const hpRatio = team.hp / team.maxHp;
      if (hpRatio < 0.6 && team.hp > 0) {
        const t = Date.now() * 0.0025;
        const count = hpRatio < 0.3 ? 4 : 2;
        for (let i = 0; i < count; i++) {
          const p = (t + i * 0.45) % 1;
          const sx = Math.sin(t * 2 + i * 2) * 20;
          const sy = -150 - p * 85;
          ctx.fillStyle = `rgba(90, 82, 78, ${(1 - p) * 0.45})`;
          ctx.beginPath();
          ctx.arc(sx, sy, 12 + p * 18, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Laugh aura glow
      if (team.laughAnim > 0) {
        ctx.strokeStyle = `rgba(255, 232, 92, ${Math.min(1, team.laughAnim)})`;
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.arc(0, -112, 112 + (1.6 - team.laughAnim) * 34, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.restore();
    }

    _drawUnitHpBar(ctx, u) {
      if (u.hp >= u.maxHp) return;
      const w = 38 * u.def.scale;
      const h = 6;
      const spriteH = (u.def.visual.spriteH || 80) * u.def.scale;
      const x = u.x - w * 0.5;
      const y = u.laneY - spriteH - 10;
      const pct = Math.max(0, u.hp / u.maxHp);

      ctx.fillStyle = '#331d12';
      ctx.fillRect(x - 1.5, y - 1.5, w + 3, h + 3);
      ctx.fillStyle = u.team === 0 ? '#57e36f' : '#ff6b52';
      ctx.fillRect(x, y, w * pct, h);
    }

    _drawProjectiles(ctx, projectiles) {
      for (const p of projectiles) {
        ctx.save();
        ctx.translate(p.x, p.y);
        if (p.kind === 'acorn') {
          const angle = Math.atan2(p.vy, p.vx);
          ctx.rotate(angle);
          // Wind trail
          ctx.strokeStyle = 'rgba(255, 250, 220, 0.55)';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(-34, 0);
          ctx.lineTo(-10, 0);
          ctx.stroke();

          ctx.strokeStyle = '#5c3114';
          ctx.lineWidth = 3.5;
          ctx.beginPath();
          ctx.moveTo(-12, 0);
          ctx.lineTo(10, 0);
          ctx.stroke();
          ctx.fillStyle = '#dce8f5';
          ctx.beginPath();
          ctx.moveTo(14, 0);
          ctx.lineTo(6, -4.5);
          ctx.lineTo(6, 4.5);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = '#ff7b3b';
          ctx.beginPath();
          ctx.moveTo(-12, 0);
          ctx.lineTo(-17, -4);
          ctx.lineTo(-14, 0);
          ctx.lineTo(-17, 4);
          ctx.closePath();
          ctx.fill();
        } else if (p.kind === 'cannonball') {
          // Smoking black-gold cannonball
          ctx.fillStyle = 'rgba(255, 185, 70, 0.5)';
          ctx.beginPath();
          ctx.arc(-p.vx * 0.02, -p.vy * 0.02, 11, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#2d3340';
          ctx.strokeStyle = '#ffcf54';
          ctx.lineWidth = 2.8;
          ctx.beginPath();
          ctx.arc(0, 0, 10.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = 'rgba(255,255,255,0.65)';
          ctx.beginPath();
          ctx.arc(-3.5, -3.5, 3, 0, Math.PI * 2);
          ctx.fill();
        } else if (p.kind === 'bubble') {
          ctx.fillStyle = 'rgba(130, 236, 255, 0.88)';
          ctx.strokeStyle = '#5c3ba3';
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.arc(0, 0, 12.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = 'rgba(255,255,255,0.92)';
          ctx.beginPath();
          ctx.arc(-4, -4, 3.8, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    _drawEffects(ctx, effects) {
      for (const fx of effects) {
        const t = fx.age / fx.duration;
        const alpha = 1 - t;
        ctx.save();

        if (fx.type === 'slashArc') {
          ctx.translate(fx.x, fx.y);
          ctx.scale(fx.dir || 1, 1);
          ctx.strokeStyle = fx.color || '#fff3a8';
          ctx.globalAlpha = alpha;
          ctx.lineWidth = 6 * (1 - t * 0.5);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.arc(0, 0, 26 + t * 10, -1.1, 0.85);
          ctx.stroke();
        } else if (fx.type === 'hitSpark') {
          ctx.fillStyle = `rgba(255, 244, 150, ${alpha})`;
          ctx.beginPath();
          ctx.arc(fx.x, fx.y, 8 + t * 16, 0, Math.PI * 2);
          ctx.fill();
        } else if (fx.type === 'slamRing') {
          ctx.strokeStyle = `rgba(255, 200, 74, ${alpha})`;
          ctx.lineWidth = 7 * alpha;
          ctx.beginPath();
          ctx.ellipse(fx.x, fx.y, fx.radius * (0.4 + t * 0.75), 20 * (0.4 + t * 0.75), 0, 0, Math.PI * 2);
          ctx.stroke();
          // Flying pebble sparks
          ctx.fillStyle = `rgba(182, 118, 58, ${alpha})`;
          for (let i = 0; i < 6; i++) {
            const ang = (i / 6) * Math.PI * 2;
            const px = fx.x + Math.cos(ang) * fx.radius * t * 0.9;
            const py = fx.y - Math.sin(t * Math.PI) * 28 + Math.sin(ang) * 8;
            ctx.beginPath();
            ctx.arc(px, py, 4 * (1 - t * 0.5), 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (fx.type === 'cannonBoom') {
          const r = (fx.radius || 75) * (0.3 + t * 0.8);
          ctx.fillStyle = `rgba(255, 152, 48, ${alpha * 0.55})`;
          ctx.beginPath();
          ctx.arc(fx.x, fx.y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = `rgba(255, 240, 145, ${alpha * 0.75})`;
          ctx.beginPath();
          ctx.arc(fx.x, fx.y, r * 0.55, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = `rgba(255, 92, 42, ${alpha})`;
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(fx.x, fx.y, r, 0, Math.PI * 2);
          ctx.stroke();
        } else if (fx.type === 'healRing') {
          const r = (fx.radius || 85) * (0.4 + t * 0.65);
          ctx.fillStyle = `rgba(120, 255, 158, ${alpha * 0.25})`;
          ctx.strokeStyle = `rgba(92, 232, 130, ${alpha})`;
          ctx.lineWidth = 3.5;
          ctx.beginPath();
          ctx.ellipse(fx.x, fx.y, r, r * 0.35, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else if (fx.type === 'healText') {
          ctx.font = '900 18px "Microsoft YaHei UI", sans-serif';
          ctx.textAlign = 'center';
          ctx.globalAlpha = alpha;
          ctx.lineWidth = 3.8;
          ctx.strokeStyle = '#1b4f26';
          ctx.strokeText(fx.text, fx.x, fx.y - t * 34);
          ctx.fillStyle = '#8aff9e';
          ctx.fillText(fx.text, fx.x, fx.y - t * 34);
        } else if (fx.type === 'bubblePop') {
          ctx.fillStyle = `rgba(142, 242, 255, ${alpha * 0.45})`;
          ctx.strokeStyle = `rgba(138, 100, 235, ${alpha})`;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(fx.x, fx.y, (fx.radius || 50) * (0.35 + t * 0.75), 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else if (fx.type === 'poof') {
          ctx.fillStyle = `rgba(255, 252, 235, ${alpha * 0.85})`;
          ctx.beginPath();
          ctx.arc(fx.x, fx.y - t * 16, 14 + t * 24, 0, Math.PI * 2);
          ctx.fill();
        } else if (fx.type === 'laughWave') {
          const rx = 140 + t * 1400;
          ctx.strokeStyle = `rgba(255, 235, 92, ${alpha})`;
          ctx.lineWidth = 12 * alpha;
          ctx.beginPath();
          ctx.arc(fx.x, fx.y - 30, rx * 0.65, -0.7, 0.7, fx.dir < 0);
          ctx.stroke();
        } else if (fx.type === 'dmgText') {
          ctx.font = '900 20px "Microsoft YaHei UI", sans-serif';
          ctx.textAlign = 'center';
          ctx.globalAlpha = alpha;
          ctx.lineWidth = 4.5;
          ctx.strokeStyle = '#532510';
          ctx.strokeText(fx.text, fx.x, fx.y - t * 34);
          ctx.fillStyle = fx.color || '#fff6d6';
          ctx.fillText(fx.text, fx.x, fx.y - t * 34);
        } else if (fx.type === 'goldText') {
          ctx.font = '900 18px "Microsoft YaHei UI", sans-serif';
          ctx.textAlign = 'center';
          ctx.globalAlpha = alpha;
          ctx.lineWidth = 4;
          ctx.strokeStyle = '#532510';
          ctx.strokeText(fx.text, fx.x, fx.y - t * 42);
          ctx.fillStyle = '#ffe24d';
          ctx.fillText(fx.text, fx.x, fx.y - t * 42);
        }

        ctx.restore();
      }
    }

    _drawAmbientMotes(ctx, dt) {
      ctx.save();
      for (const m of this.motes) {
        m.x += m.v * dt;
        m.phase += dt * 1.4;
        if (m.x > C.WORLD_W) m.x = 0;
        if (m.x < this.camX - 20 || m.x > this.camX + C.VIEW_W + 20) continue;
        const my = m.y + Math.sin(m.phase) * 14;
        ctx.fillStyle = 'rgba(255, 252, 214, 0.45)';
        ctx.beginPath();
        ctx.arc(m.x, my, m.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    _renderMinimap(core) {
      if (!this.mctx || !this.minimapCanvas) return;
      const ctx = this.mctx;
      const w = this.minimapCanvas.width / this.dpr;
      const h = this.minimapCanvas.height / this.dpr;

      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Grass + road strip
      ctx.fillStyle = '#4e9132';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#deb162';
      ctx.fillRect(6, h * 0.46, w - 12, h * 0.34);

      // Midline
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(w * 0.5, 2);
      ctx.lineTo(w * 0.5, h - 2);
      ctx.stroke();

      // Castles
      const mapX = (wx) => (wx / C.WORLD_W) * w;
      ctx.fillStyle = '#3391ff';
      ctx.fillRect(mapX(C.LEFT_BASE_X) - 5, h * 0.22, 10, h * 0.62);
      ctx.fillStyle = '#f04a3e';
      ctx.fillRect(mapX(C.RIGHT_BASE_X) - 5, h * 0.22, 10, h * 0.62);

      // Units as crisp dots
      for (const u of core.units) {
        if (u.hp <= 0) continue;
        const ux = mapX(u.x);
        const uy = h * 0.58 + ((u.laneY - C.GROUND_Y) / 90) * (h * 0.28);
        ctx.fillStyle = u.team === 0 ? '#5ec2ff' : '#ff6f61';
        ctx.beginPath();
        ctx.arc(ux, uy, u.def.scale > 1.1 ? 3.2 : 2.3, 0, Math.PI * 2);
        ctx.fill();
      }

      // Current camera viewport box
      const vx = mapX(this.camX);
      const vw = mapX(C.VIEW_W);
      ctx.strokeStyle = '#fff9c4';
      ctx.lineWidth = 2;
      ctx.strokeRect(vx + 1, 1.5, Math.max(12, vw - 2), h - 3);

      ctx.restore();
    }
  }

  MF.BattleView = BattleView;
})();
