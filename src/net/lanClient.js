(function () {
  'use strict';

  const MF = (window.MilkFrog = window.MilkFrog || {});

  /**
   * Frontend LAN WebSocket Client for deterministic tick-synced 1v1 battles.
   */
  class LanClient {
    constructor() {
      this.ws = null;
      this.connected = false;
      this.roomCode = null;
      this.team = -1; // 0 = Blue (host), 1 = Red (guest)
      this.targetTick = 0;
      this.cmdQueue = new Map(); // tick -> Array<cmd>
      this.handlers = {};
    }

    on(event, fn) {
      this.handlers[event] = fn;
    }

    _emit(event, payload) {
      if (this.handlers[event]) this.handlers[event](payload);
    }

    getDefaultWsUrl() {
      if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
        const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        return `${wsProto}//${window.location.host}`;
      }
      return 'ws://127.0.0.1:3000';
    }

    async fetchLanInfo() {
      try {
        const base =
          window.location.protocol === 'http:' || window.location.protocol === 'https:'
            ? ''
            : 'http://127.0.0.1:3000';
        const res = await fetch(`${base}/api/lan-info`, { cache: 'no-store' });
        if (!res.ok) return null;
        return await res.json();
      } catch (_) {
        return null;
      }
    }

    connect(customUrl) {
      return new Promise((resolve, reject) => {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          resolve();
          return;
        }
        this.disconnect();
        const url = customUrl || this.getDefaultWsUrl();
        let settled = false;

        try {
          this.ws = new WebSocket(url);
        } catch (err) {
          reject(err);
          return;
        }

        const timeout = setTimeout(() => {
          if (!settled) {
            settled = true;
            this.disconnect();
            reject(new Error('连接联机服务超时，请确认已双击运行 启动联机服务.bat'));
          }
        }, 3500);

        this.ws.onopen = () => {
          clearTimeout(timeout);
          this.connected = true;
          if (!settled) {
            settled = true;
            resolve();
          }
        };

        this.ws.onerror = () => {
          clearTimeout(timeout);
          if (!settled) {
            settled = true;
            reject(new Error('无法连接到局域网联机服务，请先运行 启动联机服务.bat'));
          }
        };

        this.ws.onclose = () => {
          const wasConnected = this.connected;
          this.connected = false;
          this.ws = null;
          if (wasConnected) {
            this._emit('disconnected');
          }
        };

        this.ws.onmessage = (ev) => {
          let msg;
          try {
            msg = JSON.parse(ev.data);
          } catch (_) {
            return;
          }
          this._handleMessage(msg);
        };
      });
    }

    _handleMessage(msg) {
      if (msg.type === 'created') {
        this.roomCode = msg.code;
        this.team = msg.team;
        this._emit('created', msg);
      } else if (msg.type === 'joined') {
        this.roomCode = msg.code;
        this.team = msg.team;
        this._emit('joined', msg);
      } else if (msg.type === 'start') {
        this.targetTick = 0;
        this.cmdQueue.clear();
        this._emit('start', msg);
      } else if (msg.type === 'sync') {
        if (msg.tick > this.targetTick) {
          this.targetTick = msg.tick;
        }
      } else if (msg.type === 'cmd') {
        const t = msg.tick;
        if (!this.cmdQueue.has(t)) this.cmdQueue.set(t, []);
        this.cmdQueue.get(t).push(msg);
      } else if (msg.type === 'rematch_status') {
        this._emit('rematch_status', msg);
      } else if (msg.type === 'peer_left') {
        this._emit('peer_left', msg);
      } else if (msg.type === 'error') {
        this._emit('error', msg);
      }
    }

    _send(obj) {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(obj));
        return true;
      }
      return false;
    }

    createRoom(mode = 'pvp', profile = null) {
      return this._send({ type: 'create', mode, profile });
    }

    joinRoom(code, profile = null) {
      return this._send({ type: 'join', code: String(code || '').trim(), profile });
    }

    sendCmd(action, unitId) {
      return this._send({ type: 'cmd', action, unitId: unitId || null });
    }

    requestRematch() {
      return this._send({ type: 'rematch' });
    }

    leaveRoom() {
      this._send({ type: 'leave' });
      this.roomCode = null;
      this.team = -1;
      this.targetTick = 0;
      this.cmdQueue.clear();
    }

    disconnect() {
      if (this.ws) {
        try {
          this.ws.close();
        } catch (_) {}
        this.ws = null;
      }
      this.connected = false;
      this.roomCode = null;
      this.team = -1;
      this.targetTick = 0;
      this.cmdQueue.clear();
    }

    consumeCommands(tick) {
      const list = this.cmdQueue.get(tick);
      if (list) {
        this.cmdQueue.delete(tick);
        return list;
      }
      return null;
    }
  }

  MF.LanClient = LanClient;
})();
