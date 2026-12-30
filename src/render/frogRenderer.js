(function () {
  'use strict';

  const MF = (window.MilkFrog = window.MilkFrog || {});
  const OUTLINE = '#592c14';

  /**
   * High-fidelity MilkFrog Renderer.
   * Uses transparent 3D plush-toy PNG sprites from assets/sprites/ with lively
   * procedural animation (bounce, squash-stretch, lunge, flash, stun stars).
   * Falls back cleanly to vector drawing if a sprite hasn't loaded yet.
   */
  const FrogRenderer = {
    spriteCache: {},
    readyCallbacks: [],

    preloadAll(onUpdate) {
      if (onUpdate) this.readyCallbacks.push(onUpdate);
      MF.UNITS.forEach((u) => {
        if (u.visual && u.visual.sprite) {
          this.loadSprite(u.visual.sprite);
        }
      });
    },

    loadSprite(path) {
      if (!path || this.spriteCache[path]) return this.spriteCache[path];
      const img = new Image();
      img.onload = () => {
        img._loaded = true;
        this.readyCallbacks.forEach((cb) => {
          try { cb(path); } catch (_) {}
        });
      };
      img.src = path;
      this.spriteCache[path] = img;
      return img;
    },

    drawFrog(ctx, x, y, opts) {
      const {
        team = 0,
        visual = {},
        scale = 1,
        facing = 1,
        walkPhase = 0,
        attackAnim = 0,
        hurtFlash = 0,
        stunned = false,
        slowed = false,
        isPortrait = false,
      } = opts;

      const img = visual.sprite ? this.loadSprite(visual.sprite) : null;
      const hasSprite = !!(img && img._loaded && img.naturalWidth > 0);

      const bob = isPortrait ? 0 : Math.abs(Math.sin(walkPhase)) * 6.5;
      const squashX = isPortrait ? 1 : 1 + Math.sin(walkPhase * 2) * 0.055;
      const squashY = isPortrait ? 1 : 1 - Math.sin(walkPhase * 2) * 0.055;
      const lungeX = isPortrait ? 0 : Math.sin(attackAnim * Math.PI) * 11 * facing;
      const tilt = isPortrait
        ? 0
        : Math.sin(walkPhase) * 0.065 + Math.sin(attackAnim * Math.PI) * 0.22;

      ctx.save();
      ctx.translate(x, y);

      // Ground shadow & clear faction ring
      if (!isPortrait) {
        ctx.fillStyle = 'rgba(54, 28, 10, 0.32)';
        ctx.beginPath();
        ctx.ellipse(0, 2, 26 * scale, 8.5 * scale, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = team === 0 ? 'rgba(48, 148, 255, 0.88)' : 'rgba(242, 74, 62, 0.88)';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.ellipse(0, 2, 28 * scale, 9.5 * scale, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Subtle inner team fill glow
        ctx.fillStyle = team === 0 ? 'rgba(65, 165, 255, 0.22)' : 'rgba(255, 86, 72, 0.22)';
        ctx.beginPath();
        ctx.ellipse(0, 2, 26 * scale, 8.5 * scale, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      if (hasSprite) {
        const baseH = (visual.spriteH || 80) * scale;
        const baseW = baseH * (img.naturalWidth / img.naturalHeight);

        ctx.translate(lungeX, -bob * scale);
        ctx.scale(facing * squashX, squashY);
        ctx.rotate(tilt);

        if (slowed) {
          ctx.fillStyle = 'rgba(115, 215, 255, 0.34)';
          ctx.beginPath();
          ctx.ellipse(0, -baseH * 0.45, baseW * 0.52, baseH * 0.5, 0, 0, Math.PI * 2);
          ctx.fill();
        }

        // Flash white on hurt / icy tint on slow / subtle warm-crimson team distinction for Red
        if (hurtFlash > 0) {
          ctx.filter = 'brightness(1.95) contrast(0.9)';
        } else if (slowed) {
          ctx.filter = 'hue-rotate(155deg) saturate(1.15)';
        } else if (team === 1 && !isPortrait) {
          ctx.filter = 'hue-rotate(-14deg) saturate(1.22)';
        }

        ctx.drawImage(img, -baseW * 0.5, -baseH + 4, baseW, baseH);
        ctx.filter = 'none';

        // Crisp faction pennant dot near shoulder/feet so large clashes remain super readable
        if (!isPortrait) {
          ctx.fillStyle = team === 0 ? '#2b8cff' : '#ee3f33';
          ctx.strokeStyle = '#fff9e6';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(-baseW * 0.25, -baseH * 0.16, 5.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        if (stunned) {
          this._drawStunStars(ctx, -baseH - 4);
        }

        ctx.restore();
        return;
      }

      // Fallback simple yellow MilkFrog vector if image is still loading
      ctx.translate(lungeX, -bob * scale);
      ctx.scale(facing * scale * squashX, scale * squashY);
      ctx.rotate(tilt);

      ctx.fillStyle = hurtFlash > 0 ? '#fffbe8' : '#f7d24c';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(0, -24, 22, 22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#fff6d1';
      ctx.beginPath();
      ctx.ellipse(4, -17, 13, 11, 0, 0, Math.PI * 2);
      ctx.fill();

      // Wide-set cute green-ringed black eyes
      [-10, 12].forEach((ex) => {
        ctx.fillStyle = '#79a832';
        ctx.beginPath();
        ctx.arc(ex, -34, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#1b140d';
        ctx.beginPath();
        ctx.arc(ex, -34, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(ex + 1.2, -35.2, 1.3, 0, Math.PI * 2);
        ctx.fill();
      });

      if (stunned) this._drawStunStars(ctx, -56);
      ctx.restore();
    },

    _drawStunStars(ctx, topY) {
      const t = Date.now() * 0.008;
      for (let i = 0; i < 3; i++) {
        const a = t + i * 2.1;
        const sx = Math.cos(a) * 18;
        const sy = topY + Math.sin(a) * 5;
        ctx.fillStyle = '#ffe552';
        ctx.strokeStyle = OUTLINE;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(sx, sy, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    },

    renderPortrait(canvas, unitDef, team = 0) {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const path = unitDef.visual && unitDef.visual.sprite;
      const img = path ? this.loadSprite(path) : null;
      if (img && img._loaded && img.naturalWidth > 0) {
        const pad = 4;
        const maxW = canvas.width - pad * 2;
        const maxH = canvas.height - pad * 2;
        const ratio = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight);
        const w = img.naturalWidth * ratio;
        const h = img.naturalHeight * ratio;
        ctx.save();
        ctx.translate(canvas.width * 0.5, canvas.height * 0.5);
        if (team === 1) ctx.scale(-1, 1);
        ctx.drawImage(img, -w * 0.5, -h * 0.5, w, h);
        ctx.restore();
        return;
      }

      const scale = Math.min(canvas.width, canvas.height) / 92;
      this.drawFrog(ctx, canvas.width * 0.5, canvas.height * 0.86, {
        team,
        visual: unitDef.visual,
        scale,
        facing: team === 0 ? 1 : -1,
        isPortrait: true,
      });
    },
  };

  MF.FrogRenderer = FrogRenderer;
})();
