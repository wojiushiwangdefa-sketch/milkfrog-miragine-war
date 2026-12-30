'use strict';

/**
 * 奶蛙米拉奇战记 - 零依赖局域网联机服务 (HTTP 静态服务 + RFC 6455 WebSocket 房间同步)
 * 只需 Node.js，无需 npm install，双击 启动联机服务.bat 即可和同 Wi-Fi 同学开黑！
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

// ================= Minimal RFC 6455 WebSocket Helper =================
function createWsFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function createPongFrame(payload) {
  const len = Math.min(payload.length, 125);
  const header = Buffer.from([0x8a, len]);
  return Buffer.concat([header, payload.subarray(0, len)]);
}

class WsClient {
  constructor(socket) {
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.closed = false;
    this.roomCode = null;
    this.team = -1;
    this.handlers = { message: () => {}, close: () => {} };

    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._close());
    socket.on('error', () => this._close());
  }

  on(ev, fn) {
    this.handlers[ev] = fn;
  }

  send(obj) {
    if (this.closed || this.socket.destroyed) return;
    try {
      this.socket.write(createWsFrame(JSON.stringify(obj)));
    } catch (_) {
      this._close();
    }
  }

  _close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.socket.destroy();
    } catch (_) {}
    this.handlers.close();
  }

  _onData(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    while (this.buf.length >= 2) {
      const b0 = this.buf[0];
      const b1 = this.buf[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buf.length < 4) return;
        payloadLen = this.buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buf.length < 10) return;
        payloadLen = Number(this.buf.readBigUInt64BE(2));
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      const frameLen = offset + maskLen + payloadLen;
      if (this.buf.length < frameLen) return;

      let payload = this.buf.subarray(offset + maskLen, frameLen);
      if (masked) {
        const mask = this.buf.subarray(offset, offset + 4);
        const decoded = Buffer.alloc(payloadLen);
        for (let i = 0; i < payloadLen; i++) {
          decoded[i] = payload[i] ^ mask[i & 3];
        }
        payload = decoded;
      }

      this.buf = this.buf.subarray(frameLen);

      if (opcode === 0x08) {
        this._close();
        return;
      }
      if (opcode === 0x09) {
        // Ping -> Pong
        try {
          this.socket.write(createPongFrame(payload));
        } catch (_) {}
        continue;
      }
      if (opcode === 0x01) {
        try {
          const msg = JSON.parse(payload.toString('utf8'));
          this.handlers.message(msg);
        } catch (_) {}
      }
    }
  }
}

// ================= Room & Deterministic Tick Sync Manager =================
const rooms = new Map();
const TICK_RATE = 60;
const SYNC_INTERVAL_MS = 50; // 20Hz authoritative tick heartbeat (3 ticks per step)
const CMD_LEAD_TICKS = 4; // ~66ms buffer so LAN peers execute on exact same tick

function genRoomCode() {
  for (let i = 0; i < 50; i++) {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    if (!rooms.has(code)) return code;
  }
  return String(Date.now()).slice(-4);
}

function broadcast(room, msg) {
  room.players.forEach((p) => {
    if (p && !p.closed) p.send(msg);
  });
}

function stopRoomLoop(room) {
  if (room.timer) {
    clearInterval(room.timer);
    room.timer = null;
  }
}

function startMatch(room) {
  stopRoomLoop(room);
  room.seed = (Math.floor(Math.random() * 0x7fffffff) ^ Date.now()) >>> 0;
  room.tick = 0;
  room.started = true;
  room.rematchVotes = new Set();
  const startMs = Date.now();

  broadcast(room, {
    type: 'start',
    code: room.code,
    mode: room.mode || 'pvp',
    seed: room.seed,
    profiles: room.profiles || [null, null],
  });

  room.timer = setInterval(() => {
    if (!room.started) return;
    const targetTick = Math.floor(((Date.now() - startMs) / 1000) * TICK_RATE);
    if (targetTick > room.tick) {
      room.tick = targetTick;
      broadcast(room, { type: 'sync', tick: room.tick });
    }
  }, SYNC_INTERVAL_MS);
}

function leaveRoom(client) {
  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  const code = client.roomCode;
  client.roomCode = null;
  client.team = -1;
  if (!room) return;

  room.players = room.players.map((p) => (p === client ? null : p));
  stopRoomLoop(room);
  room.started = false;

  const remaining = room.players.filter((p) => p && !p.closed);
  if (remaining.length === 0) {
    rooms.delete(code);
    console.log(`[Room ${code}] 已关闭`);
  } else {
    remaining.forEach((p) => p.send({ type: 'peer_left' }));
    console.log(`[Room ${code}] 有玩家退出，等待重连或返回大厅`);
  }
}

function handleMessage(client, msg) {
  if (!msg || typeof msg.type !== 'string') return;

  if (msg.type === 'create') {
    leaveRoom(client);
    const code = genRoomCode();
    const roomMode = msg.mode === 'ai_duel' ? 'ai_duel' : 'pvp';
    const room = {
      code,
      mode: roomMode,
      players: [client, null],
      profiles: [msg.profile || null, null],
      started: false,
      seed: 0,
      tick: 0,
      timer: null,
      rematchVotes: new Set(),
    };
    rooms.set(code, room);
    client.roomCode = code;
    client.team = 0;
    client.send({ type: 'created', code, team: 0, mode: roomMode });
    console.log(`[Room ${code}] 房主创建房间 (${roomMode})`);
    return;
  }

  if (msg.type === 'join') {
    leaveRoom(client);
    const code = String(msg.code || '').trim();
    const room = rooms.get(code);
    if (!room) {
      client.send({ type: 'error', message: `房间 ${code} 不存在，请核对房号` });
      return;
    }
    const slot = room.players.findIndex((p) => !p || p.closed);
    if (slot === -1) {
      client.send({ type: 'error', message: `房间 ${code} 已满（2/2）` });
      return;
    }
    room.players[slot] = client;
    if (msg.profile) room.profiles[slot] = msg.profile;
    client.roomCode = code;
    client.team = slot;
    client.send({ type: 'joined', code, team: slot, mode: room.mode });
    console.log(`[Room ${code}] 玩家加入（阵营 ${slot === 0 ? '蓝方' : '红方'}，模式 ${room.mode}），开始对战！`);

    if (room.players[0] && !room.players[0].closed && room.players[1] && !room.players[1].closed) {
      startMatch(room);
    }
    return;
  }

  if (msg.type === 'cmd') {
    const room = rooms.get(client.roomCode);
    if (!room || !room.started) return;
    const execTick = room.tick + CMD_LEAD_TICKS;
    broadcast(room, {
      type: 'cmd',
      tick: execTick,
      team: client.team,
      action: msg.action,
      unitId: msg.unitId || null,
    });
    return;
  }

  if (msg.type === 'rematch') {
    const room = rooms.get(client.roomCode);
    if (!room) return;
    room.rematchVotes.add(client.team);
    broadcast(room, {
      type: 'rematch_status',
      readyCount: room.rematchVotes.size,
      fromTeam: client.team,
    });
    if (
      room.rematchVotes.size >= 2 &&
      room.players[0] && !room.players[0].closed &&
      room.players[1] && !room.players[1].closed
    ) {
      console.log(`[Room ${room.code}] 双方同意再来一局！`);
      startMatch(room);
    }
    return;
  }

  if (msg.type === 'leave') {
    leaveRoom(client);
  }
}

// ================= HTTP Static Server + WS Upgrade =================
function getLanAddresses() {
  const nets = os.networkInterfaces();
  const list = [];
  for (const name of Object.keys(nets)) {
    for (const ni of nets[name]) {
      if (ni.family === 'IPv4' && !ni.internal) {
        list.push(ni.address);
      }
    }
  }
  return list;
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);

  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, uptime: Math.round(process.uptime()) }));
    return;
  }

  if (urlPath === '/api/lan-info') {
    const ips = getLanAddresses();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, port: PORT, ips }));
    return;
  }

  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const fullPath = path.resolve(ROOT, rel);

  // Prevent path traversal outside game folder
  if (!fullPath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(fullPath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(fullPath).pipe(res);
  });
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash('sha1')
    .update(key + WS_GUID)
    .digest('base64');

  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );

  const client = new WsClient(socket);
  client.on('message', (msg) => handleMessage(client, msg));
  client.on('close', () => leaveRoom(client));
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLanAddresses();
  console.log('====================================================');
  console.log('  🐸 奶蛙米拉奇战记 - 局域网联机服务已启动！');
  console.log(`  本机打开:  http://localhost:${PORT}`);
  if (ips.length) {
    ips.forEach((ip) => {
      console.log(`  同学打开:  http://${ip}:${PORT}  (同一 Wi-Fi / 局域网)`);
    });
  } else {
    console.log('  未检测到局域网 IP，请检查 Wi-Fi 连接。');
  }
  console.log('  关闭此窗口即可停止联机服务。');
  console.log('====================================================');
});
