(function () {
  'use strict';

  const MF = (window.MilkFrog = window.MilkFrog || {});
  const $ = (id) => document.getElementById(id);

  const P1_KEYS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0'];
  const P1_LABELS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
  const P2_KEYS = ['KeyU', 'KeyI', 'KeyO', 'KeyJ', 'KeyK', 'KeyL', 'KeyM', 'Comma', 'Period', 'Slash'];
  const P2_LABELS = ['U', 'I', 'O', 'J', 'K', 'L', 'M', ',', '.', '/'];

  const app = {
    screen: 'home',
    core: null,
    view: null,
    ai: new MF.BattleAI(1),
    evoAi0: null,
    evoAi1: null,
    evoChallengerGenome: null,
    evoSpeed: 1,
    evoRestartTimer: null,
    lan: new MF.LanClient(),
    lanTeam: 0,
    rafId: null,
    lastTs: 0,
    accum: 0,
    FIXED_DT: 1 / 60,
    toastTimer: null,
    currentStageIndex: 0,

    init() {
      if (MF.AIEvolver) MF.AIEvolver.init();
      MF.FrogRenderer.preloadAll(() => {
        this.renderHeroPreview();
        if (this.screen === 'battle' && this.core) {
          this.buildUnitButtons(0);
          if (this.core.mode === 'local2p') this.buildUnitButtons(1);
          this.syncHUD();
        }
      });
      this.renderHeroPreview();
      this.buildStageList();
      this.bindEvents();
      this.bindLanEvents();
      this.updateSoundButtons();
      this.view = new MF.BattleView($('battleCanvas'), $('minimapCanvas'));
      this.bindCameraControls();
      window.addEventListener('resize', () => this.view && this.view.resize());
    },

    bindCameraControls() {
      const cv = $('battleCanvas');
      let dragging = false;
      let lastX = 0;

      cv.addEventListener('pointerdown', (e) => {
        if (this.screen !== 'battle') return;
        dragging = true;
        lastX = e.clientX;
        cv.setPointerCapture(e.pointerId);
      });
      cv.addEventListener('pointermove', (e) => {
        if (!dragging || !this.view) return;
        const dx = e.clientX - lastX;
        lastX = e.clientX;
        const scale = this.view.getWorldScale();
        this.view.panBy(-dx / Math.max(0.2, scale));
      });
      const endDrag = () => { dragging = false; };
      cv.addEventListener('pointerup', endDrag);
      cv.addEventListener('pointercancel', endDrag);

      cv.addEventListener('wheel', (e) => {
        if (this.screen !== 'battle' || !this.view) return;
        e.preventDefault();
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        this.view.panBy(delta * 1.4);
      }, { passive: false });

      // Minimap click / drag to jump camera
      const mm = $('minimapCanvas');
      let mmDrag = false;
      const jumpFromMinimap = (e) => {
        if (!this.view) return;
        const rect = mm.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        this.view.jumpToWorldX(ratio * MF.CONST.WORLD_W);
      };
      mm.addEventListener('pointerdown', (e) => {
        mmDrag = true;
        jumpFromMinimap(e);
        mm.setPointerCapture(e.pointerId);
      });
      mm.addEventListener('pointermove', (e) => {
        if (mmDrag) jumpFromMinimap(e);
      });
      mm.addEventListener('pointerup', () => { mmDrag = false; });
      mm.addEventListener('pointercancel', () => { mmDrag = false; });

      $('btnFollowCam').addEventListener('click', () => {
        if (!this.view) return;
        this.view.enableAutoFollow();
        MF.Sound.select();
        this.toast('已切换：自动追踪前线');
      });
    },

    renderHeroPreview() {
      const box = $('heroPreview');
      box.innerHTML = '';
      MF.UNITS.forEach((u) => {
        const div = document.createElement('div');
        div.className = 'preview-item';
        const img = document.createElement('img');
        img.src = u.visual.sprite;
        img.alt = u.name;
        img.decoding = 'async';
        const label = document.createElement('span');
        label.textContent = u.name;
        div.appendChild(img);
        div.appendChild(label);
        box.appendChild(div);
      });
    },

    buildStageList() {
      const list = $('stageList');
      list.innerHTML = '';
      const cleared = this.getClearedStages();
      MF.STAGES.forEach((st, idx) => {
        const btn = document.createElement('button');
        btn.className = 'stage-item';
        const isDone = cleared.includes(st.id);
        btn.innerHTML = `
          <div>
            <strong>第 ${st.id} 关 · ${st.name} ${isDone ? '✓' : ''}</strong>
            <small>${st.desc}</small>
          </div>
          <span class="stage-tag">${isDone ? '已通关' : st.rewardText}</span>
        `;
        btn.addEventListener('click', () => {
          $('stageModal').classList.add('hidden');
          this.startBattle({ mode: 'campaign', stageIndex: idx });
        });
        list.appendChild(btn);
      });
    },

    getClearedStages() {
      try {
        const raw = localStorage.getItem('milkfrog_cleared_stages');
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
      } catch (_) {
        return [];
      }
    },

    markStageCleared(stageId) {
      try {
        const cleared = this.getClearedStages();
        if (!cleared.includes(stageId)) {
          cleared.push(stageId);
          localStorage.setItem('milkfrog_cleared_stages', JSON.stringify(cleared));
        }
        this.buildStageList();
      } catch (_) {}
    },

    bindEvents() {
      $('btnCampaign').addEventListener('click', () => {
        MF.Sound.select();
        $('stageModal').classList.remove('hidden');
      });
      $('btnCloseStages').addEventListener('click', () => $('stageModal').classList.add('hidden'));

      $('btnSkirmish').addEventListener('click', () => {
        MF.Sound.select();
        this.startBattle({ mode: 'skirmish', difficulty: $('diffSelect').value });
      });

      $('btnLocal2P').addEventListener('click', () => {
        MF.Sound.select();
        this.startBattle({ mode: 'local2p' });
      });

      $('btnLan').addEventListener('click', () => {
        MF.Sound.select();
        this.openLanModal();
      });
      $('btnCloseLan').addEventListener('click', () => this.closeLanModal());
      $('btnLanCancel').addEventListener('click', () => {
        this.lan.leaveRoom();
        this.setLanView('idle');
      });
      $('btnLanCreate').addEventListener('click', () => this.handleLanCreate());
      $('btnLanJoin').addEventListener('click', () => this.handleLanJoin());
      $('lanCodeInput').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') this.handleLanJoin();
      });

      $('btnToggleSoundHome').addEventListener('click', () => this.toggleSound());
      if ($('btnEvoLab')) {
        $('btnEvoLab').addEventListener('click', () => {
          MF.Sound.select();
          this.startEvoMatch();
        });
      }
      document.querySelectorAll('.evo-btn[data-speed]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.evoSpeed = Number(btn.dataset.speed) || 1;
          document.querySelectorAll('.evo-btn[data-speed]').forEach((b) =>
            b.classList.toggle('active', b === btn)
          );
          this.toast(`进化观战倍速：${this.evoSpeed}x`);
        });
      });
      if ($('btnEvoFast')) {
        $('btnEvoFast').addEventListener('click', () => {
          if (!MF.AIEvolver) return;
          MF.Sound.upgrade();
          const res = MF.AIEvolver.runGAGeneration();
          this.syncEvoPanel(res.summary);
          this.toast(`🧬 ${res.summary}`);
          this.startEvoMatch();
        });
      }
      if ($('btnEvoFight')) {
        $('btnEvoFight').addEventListener('click', () => {
          MF.Sound.select();
          if (this.evoRestartTimer) clearTimeout(this.evoRestartTimer);
          this.startBattle({ mode: 'skirmish', difficulty: 'hard' });
          this.toast(`⚔️ 正在挑战 GA Gen ${MF.AIEvolver.state.generation} [${MF.AIEvolver.state.championStyle}] 冠军！`);
        });
      }
      if ($('btnEvoReset')) {
        $('btnEvoReset').addEventListener('click', () => {
          MF.AIEvolver.resetToRookie();
          MF.Sound.select();
          this.syncEvoPanel('已随机重置 8 个体 GA 初始种群，观察多流派自然演化！');
          this.toast('已重置 8 个体 GA 随机种群');
          this.startEvoMatch();
        });
      }
      $('btnSound').addEventListener('click', () => this.toggleSound());
      if ($('btnBgm')) {
        $('btnBgm').addEventListener('click', () => this.toggleBgm());
      }

      $('btnPause').addEventListener('click', () => this.togglePause());
      $('btnHome').addEventListener('click', () => this.goHome());
      $('btnBackHome').addEventListener('click', () => this.goHome());
      $('btnReplay').addEventListener('click', () => {
        if (this.core && this.core.mode === 'lan') {
          this.lan.requestRematch();
          $('btnReplay').disabled = true;
          $('btnReplay').textContent = '已准备，等对手...';
          return;
        }
        this.startBattle({
          mode: this.core.mode,
          stageIndex: this.currentStageIndex,
          difficulty: $('diffSelect').value,
        });
      });
      $('btnNextStage').addEventListener('click', () => {
        const next = Math.min(MF.STAGES.length - 1, this.currentStageIndex + 1);
        this.startBattle({ mode: 'campaign', stageIndex: next });
      });

      $('btnHold0').addEventListener('click', () => this.doToggleHold(this.getPrimaryTeam()));
      $('btnUp0').addEventListener('click', () => this.doUpgrade(this.getPrimaryTeam()));
      $('btnLaugh0').addEventListener('click', () => this.doLaugh(this.getPrimaryTeam()));
      $('btnHold1').addEventListener('click', () => this.doToggleHold(1));
      $('btnUp1').addEventListener('click', () => this.doUpgrade(1));
      $('btnLaugh1').addEventListener('click', () => this.doLaugh(1));

      window.addEventListener('keydown', (e) => this.handleKey(e));
    },

    toggleSound() {
      MF.Sound.enabled = !MF.Sound.enabled;
      if (MF.Sound.enabled) MF.Sound.select();
      MF.Sound.syncBgmState(this.screen === 'battle' && this.core && this.core.status === 'playing');
      this.updateSoundButtons();
    },

    toggleBgm() {
      MF.Sound.bgmEnabled = !MF.Sound.bgmEnabled;
      MF.Sound.syncBgmState(this.screen === 'battle' && this.core && this.core.status === 'playing');
      this.updateSoundButtons();
      this.toast(MF.Sound.bgmEnabled ? '背景音乐：开' : '背景音乐：关');
    },

    updateSoundButtons() {
      $('btnToggleSoundHome').textContent = `音效：${MF.Sound.enabled ? '开' : '关'}`;
      $('btnSound').textContent = MF.Sound.enabled ? '🔊' : '🔇';
      if ($('btnBgm')) {
        $('btnBgm').textContent = MF.Sound.bgmEnabled ? '🎵' : '🔕';
      }
    },

    getPrimaryTeam() {
      return this.core && this.core.mode === 'lan' ? this.lanTeam : 0;
    },

    bindLanEvents() {
      this.lan.on('created', ({ code }) => {
        $('lanRoomCode').textContent = code;
        this.setLanView('waiting');
        this.showLanError('');
      });

      this.lan.on('joined', ({ code, team }) => {
        this.lanTeam = team;
        this.showLanError('');
        this.toast(`已加入房间 ${code}（红方）`);
      });

      this.lan.on('start', ({ code, seed }) => {
        this.lanTeam = this.lan.team;
        $('lanModal').classList.add('hidden');
        this.setLanView('idle');
        this.startBattle({ mode: 'lan', seed, roomCode: code });
      });

      this.lan.on('rematch_status', ({ readyCount }) => {
        if (this.screen === 'battle' && this.core && this.core.status === 'ended') {
          $('endDesc').textContent = `再来一局准备中 (${readyCount}/2)...`;
        }
      });

      this.lan.on('peer_left', () => {
        if (this.screen === 'battle' && this.core && this.core.mode === 'lan') {
          this.core.status = 'paused';
          MF.Sound.stopBgm();
          $('endTitle').textContent = '对手已离开房间';
          $('endDesc').textContent = '对方断开了连接，点击返回菜单可重新建房。';
          $('btnReplay').hidden = true;
          $('btnNextStage').hidden = true;
          $('endModal').classList.remove('hidden');
        } else {
          this.setLanView('idle');
          this.showLanError('对方离开了房间');
        }
      });

      this.lan.on('disconnected', () => {
        if (this.screen === 'battle' && this.core && this.core.mode === 'lan' && this.core.status !== 'ended') {
          this.core.status = 'paused';
          MF.Sound.stopBgm();
          $('endTitle').textContent = '与联机服务断开';
          $('endDesc').textContent = '请检查局域网或联机服务是否仍在运行。';
          $('btnReplay').hidden = true;
          $('btnNextStage').hidden = true;
          $('endModal').classList.remove('hidden');
        }
      });

      this.lan.on('error', ({ message }) => {
        this.showLanError(message || '房间操作失败');
      });
    },

    setLanView(view) {
      $('lanIdleView').classList.toggle('hidden', view !== 'idle');
      $('lanWaitingView').classList.toggle('hidden', view !== 'waiting');
    },

    showLanError(msg) {
      const el = $('lanError');
      if (!msg) {
        el.classList.add('hidden');
        el.textContent = '';
      } else {
        el.textContent = msg;
        el.classList.remove('hidden');
      }
    },

    async openLanModal() {
      $('lanModal').classList.remove('hidden');
      this.setLanView('idle');
      this.showLanError('');
      $('lanAddrBox').innerHTML = '正在检测局域网联机服务...';

      const info = await this.lan.fetchLanInfo();
      if (info && info.ok) {
        const isPublic = window.location.protocol === 'https:' ||
          (window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1' && !/^192\.168\.|^10\.|^172\./.test(window.location.hostname));
        if (isPublic) {
          $('lanAddrBox').innerHTML = `✅ 公网联机服务已就绪！直接把当前网址发给同学（手机流量也能连）：<br><code>${window.location.origin}</code>`;
        } else {
          const urls = (info.ips && info.ips.length)
            ? info.ips.map((ip) => `<code>http://${ip}:${info.port}</code>`).join(' 或 ')
            : `<code>http://localhost:${info.port}</code>`;
          $('lanAddrBox').innerHTML = `✅ 联机服务已就绪！同 Wi-Fi 同学用浏览器打开：<br>${urls}`;
        }
      } else {
        $('lanAddrBox').innerHTML =
          '⚠️ 未检测到联机服务。<br>请先双击游戏文件夹中的 <code>启动联机服务.bat</code>（需 Node.js），再打开 <code>http://localhost:3000</code>。';
      }
    },

    closeLanModal() {
      if (this.lan.roomCode && this.screen !== 'battle') {
        this.lan.leaveRoom();
      }
      $('lanModal').classList.add('hidden');
      this.setLanView('idle');
    },

    async handleLanCreate() {
      MF.Sound.select();
      this.showLanError('');
      try {
        await this.lan.connect();
        this.lan.createRoom();
      } catch (err) {
        this.showLanError(err.message);
      }
    },

    async handleLanJoin() {
      MF.Sound.select();
      const code = $('lanCodeInput').value.trim();
      if (!/^\d{4}$/.test(code)) {
        this.showLanError('请输入 4 位数字房号');
        return;
      }
      this.showLanError('');
      try {
        await this.lan.connect();
        this.lan.joinRoom(code);
      } catch (err) {
        this.showLanError(err.message);
      }
    },

    buildUnitButtons(barIndex, displayTeam = barIndex) {
      const grid = $(`unitGrid${barIndex}`);
      grid.innerHTML = '';
      MF.UNITS.forEach((u, idx) => {
        const btn = document.createElement('button');
        btn.className = 'unit-card';
        btn.dataset.unitId = u.id;
        const keyLabel = barIndex === 0 ? P1_LABELS[idx] : P2_LABELS[idx];

        const img = document.createElement('img');
        img.src = u.visual.sprite;
        img.alt = u.name;
        img.decoding = 'async';
        if (displayTeam === 1) img.className = 'flip-x';

        btn.innerHTML = `
          <span class="u-key">${keyLabel}</span>
          <span class="u-cost">${u.cost}g</span>
        `;
        btn.appendChild(img);

        const nameEl = document.createElement('span');
        nameEl.className = 'u-name';
        nameEl.textContent = u.name;
        const tipEl = document.createElement('span');
        tipEl.className = 'u-tip';
        tipEl.textContent = u.tip;
        btn.appendChild(nameEl);
        btn.appendChild(tipEl);

        btn.addEventListener('click', () => {
          if (!this.core || this.core.status !== 'playing') return;
          const targetTeam = barIndex === 0 ? this.getPrimaryTeam() : 1;
          this.dispatchSelect(targetTeam, u.id);
        });

        btn.addEventListener('dblclick', (e) => {
          e.preventDefault();
          const targetTeam = barIndex === 0 ? this.getPrimaryTeam() : 1;
          this.doToggleHold(targetTeam);
        });

        grid.appendChild(btn);
      });
    },

    startEvoMatch() {
      if (this.evoRestartTimer) {
        clearTimeout(this.evoRestartTimer);
        this.evoRestartTimer = null;
      }
      const evo = MF.AIEvolver;
      if (!evo.state) evo.init();
      this.evoChallengerGenome = evo.breedLiveChallenger();
      this.evoAi0 = new MF.BattleAI(0, evo.state.champion);
      this.evoAi1 = new MF.BattleAI(1, this.evoChallengerGenome.genome);
      this.startBattle({ mode: 'evo' });
      const ch = this.evoChallengerGenome;
      this.syncEvoPanel(
        `蓝[${evo.state.championStyle}] vs 红[${ch.style} · ${ch.origin}]（胜者需通过名人堂多流派复核）`
      );
    },

    syncEvoPanel(logText) {
      const s = MF.AIEvolver && MF.AIEvolver.state;
      if (!s) return;
      $('evoGen').textContent = `Gen ${s.generation}`;
      if ($('evoStyle')) $('evoStyle').textContent = s.championStyle || MF.AIEvolver.classifyStyle(s.champion);
      $('evoRating').textContent = Number(s.championFitness || 50).toFixed(1);
      if ($('evoDiv')) $('evoDiv').textContent = `${s.diversity ?? 50}%`;
      if ($('evoSigma')) $('evoSigma').textContent = Number(s.mutationSigma || 0.3).toFixed(2);
      $('evoTotal').textContent = s.totalMatches;
      if (logText) $('evoLog').textContent = logText;

      const g = s.champion;
      const items = [
        ['前排', g.needFrontlineBoost / 8.5],
        ['奶妈', g.healerSynergyBoost / 7.5],
        ['巨炮', g.cannonLateBoost / 7.5],
        ['反骑', g.counterCavalryToSpear / 8.0],
        ['强化', g.upgradeAggression],
      ];
      $('evoDnaBars').innerHTML = items
        .map(([label, ratio]) => {
          const pct = Math.max(8, Math.min(100, Math.round(ratio * 100)));
          return `<span class="dna-item">${label}<span class="dna-track"><i style="width:${pct}%"></i></span></span>`;
        })
        .join('');
    },

    startBattle(opts) {
      if (this.evoRestartTimer) {
        clearTimeout(this.evoRestartTimer);
        this.evoRestartTimer = null;
      }
      MF.Sound.unlock();
      this.currentStageIndex = opts.stageIndex ?? 0;
      const stage = opts.mode === 'campaign' ? MF.STAGES[this.currentStageIndex] : null;

      this.core = new MF.BattleCore({
        mode: opts.mode,
        stage,
        seed: opts.seed || Date.now(),
        difficulty: opts.mode === 'evo' ? 'hard' : (opts.difficulty || $('diffSelect').value),
        onEvent: (type, payload) => this.handleBattleEvent(type, payload),
      });
      this.ai.reset();

      $('homeScreen').classList.add('hidden');
      $('battleScreen').classList.remove('hidden');
      $('endModal').classList.add('hidden');
      $('btnReplay').hidden = false;
      $('btnReplay').disabled = false;
      $('btnReplay').textContent = '再来一局';

      const is2P = opts.mode === 'local2p';
      const isLan = opts.mode === 'lan';
      const isEvo = opts.mode === 'evo';
      document.querySelector('.p1-bar').classList.toggle('hidden', isEvo);
      $('p2Bar').classList.toggle('hidden', !is2P);
      if ($('evoBar')) $('evoBar').classList.toggle('hidden', !isEvo);
      $('bottomHud').classList.toggle('two-p', is2P);
      document.querySelector('.p1-bar').classList.toggle('as-red', isLan && this.lanTeam === 1);

      $('keyHint').textContent = isEvo
        ? '🧬 AI 进化观战中：蓝方【卫冕冠军】 vs 红方【变异挑战者】· 拖拽画布或点小地图自由观战'
        : is2P
        ? 'P1: 1-0 选兵 / S 憋钱 / Q 强化 / E 大笑  |  P2: U-L,M,./ 选兵 / ; 憋钱 / P / Enter'
        : isLan
        ? `局域网联机 · 你是【${this.lanTeam === 0 ? '蓝方(左)' : '红方(右)'}】· 1-9,0 选10兵 · S 停兵憋钱 · Q 强化 · E 大笑`
        : '1-9,0 选10兵 · 双击兵种卡或按 S 停兵憋钱 · Q 全军强化 · E 大笑 · A/D或拖拽看长地图';

      const diffNames = { easy: '简单', normal: '普通', hard: '困难', master: '大师' };
      $('modeTag').textContent =
        isEvo
          ? `进化 Gen ${MF.AIEvolver.state.generation}`
          : opts.mode === 'campaign'
          ? `第${stage.id}关 ${stage.name}`
          : is2P
          ? '本地双人'
          : isLan
          ? `房号 ${opts.roomCode || this.lan.roomCode}`
          : `自由战·${diffNames[this.core.difficulty] || this.core.difficulty}`;

      $('btnPause').textContent = '暂停';

      if (!isEvo) {
        this.buildUnitButtons(0, isLan ? this.lanTeam : 0);
        if (is2P) this.buildUnitButtons(1, 1);
      }

      this.screen = 'battle';
      this.view.resize();
      this.view.resetCamera();
      this.syncHUD();
      if (!isEvo) MF.Sound.startBgm();
      this.toast(
        isEvo
          ? `🧬 第 ${MF.AIEvolver.state.totalMatches + 1} 局：蓝方 Gen ${MF.AIEvolver.state.generation} 冠军 vs 红方变异挑战者！`
          : isLan
          ? `联机开战！你是${this.lanTeam === 0 ? '蓝方（左侧城堡）' : '红方（右侧城堡）'}`
          : opts.mode === 'campaign'
          ? stage.desc
          : '超长战场开启！可拖拽/滚轮看全局，选兵自动对推！'
      );

      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.lastTs = performance.now();
      this.accum = 0;
      const loop = (ts) => {
        this.tick(ts);
        this.rafId = requestAnimationFrame(loop);
      };
      this.rafId = requestAnimationFrame(loop);
    },

    goHome() {
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.rafId = null;
      if (this.evoRestartTimer) {
        clearTimeout(this.evoRestartTimer);
        this.evoRestartTimer = null;
      }
      if (this.core && this.core.mode === 'lan') {
        this.lan.leaveRoom();
      }
      MF.Sound.stopBgm();
      this.screen = 'home';
      $('battleScreen').classList.add('hidden');
      $('endModal').classList.add('hidden');
      $('homeScreen').classList.remove('hidden');
    },

    togglePause() {
      if (!this.core || this.core.status === 'ended') return;
      if (this.core.mode === 'lan') {
        this.toast('局域网联机对战中无法暂停');
        return;
      }
      if (this.core.status === 'playing') {
        this.core.status = 'paused';
        MF.Sound.syncBgmState(false);
        $('btnPause').textContent = '继续';
        this.toast('已暂停');
      } else {
        this.core.status = 'playing';
        MF.Sound.syncBgmState(true);
        $('btnPause').textContent = '暂停';
        this.lastTs = performance.now();
      }
    },

    dispatchSelect(teamId, unitId) {
      if (!this.core || this.core.status !== 'playing') return;
      if (this.core.mode === 'lan') {
        this.lan.sendCmd('select', unitId);
        MF.Sound.select();
        return;
      }
      this.core.selectUnit(teamId, unitId);
      MF.Sound.select();
      this.syncHUD();
    },

    doToggleHold(teamId) {
      if (!this.core || this.core.status !== 'playing') return;
      if (this.core.mode === 'lan') {
        this.lan.sendCmd('hold');
        MF.Sound.select();
        return;
      }
      const holding = this.core.toggleHoldSpawn(teamId);
      MF.Sound.select();
      const side = teamId === 0 ? '蓝方' : '红方';
      this.toast(holding ? `${side} 已暂停出兵（憋钱模式）` : `${side} 恢复自动出兵！`);
      this.syncHUD();
    },

    doUpgrade(teamId) {
      if (!this.core || this.core.status !== 'playing') return;
      if (this.core.mode === 'lan') {
        if (this.core.teams[teamId].gold < this.core.getPowerUpgradeCost(teamId)) {
          this.toast('金币不足');
          return;
        }
        this.lan.sendCmd('upgrade');
        return;
      }
      if (this.core.upgradePower(teamId)) {
        const lv = this.core.teams[teamId].powerLevel;
        MF.Sound.upgrade();
        this.toast(`${teamId === 0 ? '蓝方' : '红方'} 全军强化 Lv.${lv}（攻血 +${lv * 15}%）！`);
        this.syncHUD();
      } else {
        this.toast('金币不足');
      }
    },

    doLaugh(teamId) {
      if (!this.core || this.core.status !== 'playing') return;
      if (this.core.mode === 'lan') {
        if (this.core.teams[teamId].energy < MF.CONST.LAUGH_MAX_ENERGY) {
          this.toast('大笑能量未满');
          return;
        }
        this.lan.sendCmd('laugh');
        return;
      }
      if (this.core.castLaugh(teamId)) {
        MF.Sound.laugh();
        this.toast(`${teamId === 0 ? '蓝方' : '红方'} 奶蛙大笑震场！`);
        this.syncHUD();
      } else {
        this.toast('大笑能量未满');
      }
    },

    applyLanCommand(cmd) {
      if (!this.core || this.core.status !== 'playing') return;
      const side = cmd.team === 0 ? '蓝方' : '红方';
      if (cmd.action === 'select' && cmd.unitId) {
        this.core.selectUnit(cmd.team, cmd.unitId);
      } else if (cmd.action === 'hold') {
        const holding = this.core.toggleHoldSpawn(cmd.team);
        if (cmd.team === this.lanTeam) {
          this.toast(holding ? `${side} 已暂停出兵（憋钱模式）` : `${side} 恢复自动出兵！`);
        }
      } else if (cmd.action === 'upgrade') {
        if (this.core.upgradePower(cmd.team)) {
          const lv = this.core.teams[cmd.team].powerLevel;
          MF.Sound.upgrade();
          this.toast(`${side} 全军强化 Lv.${lv}！`);
        }
      } else if (cmd.action === 'laugh') {
        if (this.core.castLaugh(cmd.team)) {
          MF.Sound.laugh();
          this.toast(`${side} 奶蛙大笑震场！`);
        }
      }
    },

    handleKey(e) {
      if (this.screen !== 'battle' || !this.core) return;
      if (e.code === 'Space') {
        e.preventDefault();
        this.togglePause();
        return;
      }
      if (this.core.status !== 'playing') return;

      const primaryTeam = this.getPrimaryTeam();
      const p1Idx = P1_KEYS.indexOf(e.code);
      if (p1Idx >= 0) {
        this.dispatchSelect(primaryTeam, MF.UNITS[p1Idx].id);
        return;
      }
      if (e.code === 'KeyS') {
        this.doToggleHold(primaryTeam);
        return;
      }
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
        this.view.panBy(-220);
        return;
      }
      if (e.code === 'ArrowRight' || e.code === 'KeyD') {
        this.view.panBy(220);
        return;
      }
      if (e.code === 'KeyF') {
        this.view.enableAutoFollow();
        this.toast('自动追踪前线');
        return;
      }
      if (e.code === 'KeyQ') {
        this.doUpgrade(primaryTeam);
        return;
      }
      if (e.code === 'KeyE') {
        this.doLaugh(primaryTeam);
        return;
      }

      if (this.core.mode === 'local2p') {
        const p2Idx = P2_KEYS.indexOf(e.code);
        if (p2Idx >= 0) {
          this.core.selectUnit(1, MF.UNITS[p2Idx].id);
          MF.Sound.select();
          this.syncHUD();
          return;
        }
        if (e.code === 'Semicolon') {
          this.doToggleHold(1);
          return;
        }
        if (e.code === 'KeyP') {
          this.doUpgrade(1);
          return;
        }
        if (e.code === 'Enter') {
          this.doLaugh(1);
        }
      }
    },

    handleBattleEvent(type, payload) {
      if (this.core && this.core.mode === 'evo') {
        if (type === 'end') this.finishEvoMatch(payload.winner);
        return;
      }
      if (type === 'wave') MF.Sound.waveHorn();
      else if (type === 'overdrive') {
        MF.Sound.waveHorn();
        this.toast('🔥 总攻时刻！全军移速/攻速与收入提升 25%！');
      } else if (type === 'spawn') MF.Sound.spawn();
      else if (type === 'heal') MF.Sound.heal();
      else if (type === 'shoot') MF.Sound.shoot(payload.kind);
      else if (type === 'hit') {
        if (payload.bubble) MF.Sound.bubble();
        else MF.Sound.hit(payload.heavy);
      } else if (type === 'kill') MF.Sound.kill();
      else if (type === 'end') this.showEndModal(payload.winner);
    },

    finishEvoMatch(winner) {
      if (!this.core || this.core.mode !== 'evo') return;
      this.core.status = 'ended';
      const res = MF.AIEvolver.recordEvolutionMatch(
        this.evoChallengerGenome,
        winner,
        this.core.time,
        this.core.teams[0].hp,
        this.core.teams[1].hp,
        this.core.teams[0].kills,
        this.core.teams[1].kills,
        this.core.getFrontlineX()
      );
      this.syncEvoPanel(res.summary);
      this.toast(res.summary);
      if (res.promoted) MF.Sound.upgrade();
      this.evoRestartTimer = setTimeout(() => {
        if (this.screen === 'battle' && this.core && this.core.mode === 'evo') {
          this.startEvoMatch();
        }
      }, this.evoSpeed >= 12 ? 650 : 1400);
    },

    showEndModal(winner) {
      const is2P = this.core.mode === 'local2p';
      const isLan = this.core.mode === 'lan';
      if (isLan) {
        const iWon = winner === this.lanTeam;
        iWon ? MF.Sound.win() : MF.Sound.lose();
        $('endTitle').textContent = iWon ? '联机胜利！' : '惜败一局...';
        $('endDesc').textContent = iWon
          ? `你的${this.lanTeam === 0 ? '蓝方' : '红方'}奶蛙军团推平了对手城堡！`
          : '点击「再来一局」可直接在同房间重开复仇！';
      } else if (winner === 0) {
        MF.Sound.win();
        if (this.core.mode === 'campaign' && this.core.stage) {
          this.markStageCleared(this.core.stage.id);
        }
        let evoNote = '';
        if (this.core.mode === 'skirmish' && (this.core.difficulty === 'hard' || this.core.difficulty === 'master') && MF.AIEvolver) {
          const learned = MF.AIEvolver.learnFromPlayerWin(this.core);
          evoNote = `（🧬 AI 赛后进化至 Gen ${learned.gen}：${learned.lesson}！）`;
        }
        $('endTitle').textContent = is2P ? '蓝方获胜！' : '守城并反推成功！';
        $('endDesc').textContent = is2P
          ? '蓝方奶蛙成功拆掉了红方城堡。'
          : `你的兵种搭配碾压了红方奶蛙军团！${evoNote}`;
      } else {
        is2P ? MF.Sound.win() : MF.Sound.lose();
        $('endTitle').textContent = is2P ? '红方获胜！' : '基地失守了...';
        $('endDesc').textContent = is2P
          ? '红方奶蛙成功拆掉了蓝方城堡。'
          : '试试调整克制兵种，或适时停兵憋钱点全军强化！';
      }

      const t0 = this.core.teams[0];
      const t1 = this.core.teams[1];
      $('endStats').innerHTML = `
        <div class="stat-box">总波次<b>${this.core.wave}</b></div>
        <div class="stat-box">蓝方击杀<b>${t0.kills}</b></div>
        <div class="stat-box">红方击杀<b>${t1.kills}</b></div>
      `;

      const canNext =
        this.core.mode === 'campaign' &&
        winner === 0 &&
        this.currentStageIndex < MF.STAGES.length - 1;
      $('btnNextStage').hidden = !canNext;
      $('endModal').classList.remove('hidden');
    },

    toast(msg) {
      const el = $('toast');
      el.textContent = msg;
      el.classList.add('show');
      if (this.toastTimer) clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => el.classList.remove('show'), 2100);
    },

    tick(ts) {
      const rawDt = Math.min(0.05, Math.max(0, (ts - this.lastTs) / 1000));
      this.lastTs = ts;

      if (this.core && this.core.status === 'playing') {
        if (this.core.mode === 'lan') {
          // Deterministic lockstep catch-up up to server's authoritative tick
          let steps = 0;
          while (this.core.tick < this.lan.targetTick && steps < 10 && this.core.status === 'playing') {
            const cmds = this.lan.consumeCommands(this.core.tick);
            if (cmds) cmds.forEach((cmd) => this.applyLanCommand(cmd));
            this.core.step(this.FIXED_DT);
            steps += 1;
          }
        } else if (this.core.mode === 'evo') {
          this.accum += rawDt * this.evoSpeed;
          let steps = 0;
          const maxSteps = this.evoSpeed * 4;
          while (this.accum >= this.FIXED_DT && steps < maxSteps && this.core.status === 'playing') {
            this.evoAi0.update(this.FIXED_DT, this.core);
            this.evoAi1.update(this.FIXED_DT, this.core);
            this.core.step(this.FIXED_DT);
            this.accum -= this.FIXED_DT;
            steps += 1;
            // Only fallback-end in extreme 360s stalemate; normally always play until a castle falls!
            if (this.core.time >= 360 && this.core.status === 'playing') {
              this.finishEvoMatch(null);
              break;
            }
          }
          if (this.accum > this.FIXED_DT * 4) this.accum = 0;
        } else {
          this.accum += rawDt;
          while (this.accum >= this.FIXED_DT) {
            if (this.core.mode !== 'local2p') {
              this.ai.update(this.FIXED_DT, this.core);
            }
            this.core.step(this.FIXED_DT);
            this.accum -= this.FIXED_DT;
          }
        }
        this.syncHUD();
      }

      if (this.view && this.core) {
        this.view.render(this.core, rawDt);
      }
    },

    syncHUD() {
      const c = this.core;
      if (!c) return;

      $('waveLabel').textContent = `第 ${Math.max(1, c.wave)} 波`;
      $('waveTimer').textContent = Math.max(0, c.waveTimer).toFixed(1);
      if (this.view && $('btnFollowCam')) {
        $('btnFollowCam').classList.toggle('active', this.view.autoFollow);
      }

      for (let i = 0; i < 2; i++) {
        const t = c.teams[i];
        $(`hpText${i}`).textContent = `${Math.ceil(t.hp)} / ${t.maxHp}`;
        $(`hpBar${i}`).style.width = `${Math.max(0, (t.hp / t.maxHp) * 100)}%`;
        $(`goldText${i}`).textContent = Math.floor(t.gold);
        $(`incText${i}`).textContent = c.getIncomePerSec(i).toFixed(1);
      }

      if (c.mode === 'evo') return;

      const barConfigs = c.mode === 'local2p'
        ? [{ bar: 0, team: 0 }, { bar: 1, team: 1 }]
        : [{ bar: 0, team: this.getPrimaryTeam() }];

      barConfigs.forEach(({ bar, team }) => {
        const t = c.teams[team];
        const grid = $(`unitGrid${bar}`);
        grid.classList.toggle('holding', t.holdSpawn);
        Array.from(grid.children).forEach((btn) => {
          btn.classList.toggle('active', btn.dataset.unitId === t.selectedUnitId);
        });

        const holdBtn = $(`btnHold${bar}`);
        const holdTitle = $(`holdTitle${bar}`);
        if (holdBtn && holdTitle) {
          holdBtn.classList.toggle('holding', t.holdSpawn);
          holdTitle.textContent = t.holdSpawn ? '憋钱中·点恢复' : '停兵憋钱';
        }

        const upCost = c.getPowerUpgradeCost(team);
        const upBtn = $(`btnUp${bar}`);
        const upTitle = $(`upTitle${bar}`);
        const keyUp = bar === 0 ? 'Q' : 'P';
        if (upTitle) upTitle.textContent = `全军强化 Lv${t.powerLevel}`;
        $(`upCost${bar}`).textContent = `${upCost}g (${keyUp})`;
        upBtn.disabled = t.gold < upCost;

        const laughBtn = $(`btnLaugh${bar}`);
        const pct = Math.floor(t.energy);
        const ready = t.energy >= MF.CONST.LAUGH_MAX_ENERGY;
        const keyL = bar === 0 ? 'E' : 'Enter';
        $(`laughPct${bar}`).textContent = ready ? `就绪! (${keyL})` : `${pct}% (${keyL})`;
        laughBtn.disabled = !ready;
        laughBtn.classList.toggle('ready', ready);
      });
    },
  };

  window.addEventListener('DOMContentLoaded', () => app.init());
})();
