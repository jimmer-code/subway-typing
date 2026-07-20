import { randomInt, randomUUID } from "node:crypto";
import { getLineData } from "../../src/lib/metro-data";
import {
  PK_DURATION_SECONDS,
  PK_MATCH_READY_MS,
  PK_QUEUE_TTL_MS,
  type PkClientMessage,
  type PkFinalResult,
  type PkHealth,
  type PkProgress,
  type PkRole,
  type PkRoomConfig,
  type PkRoomState,
  type PkServerMessage,
} from "../../src/lib/pk-types";
import type { InputMethod } from "../../src/lib/types";
import { parsePkClientMessage } from "./protocol";
import {
  buildQuickRoutePool,
  pickQuickRouteConfig,
  type QuickRoutePoolEntry,
} from "./random-route";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const WAITING_TTL_MS = 10 * 60_000;
const READY_TTL_MS = 5 * 60_000;
const FINISH_GRACE_MS = 10_000;
const FINISHED_TTL_MS = 2 * 60_000;
const SWEEP_INTERVAL_MS = 15_000;
const MESSAGE_RATE_PER_SECOND = 30;
const PROGRESS_RATE_PER_SECOND = 5;
const QUEUE_RATE_PER_MINUTE = 30;
const STATION_JUMP_WINDOW_MS = 500;

export interface PkPeer {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface PkUsageRecorder {
  recordRoomCreated(playerKey: string): void;
  recordRoomPaired(playerKey: string): void;
  recordMatchStarted(): void;
  recordMatchCompleted(): void;
  recordQuickQueueJoined(playerKey: string): void;
  recordQuickQueueCancelled(): void;
  recordQuickQueueTimedOut(): void;
  recordQuickMatchFound(waitMs: number): void;
  recordQuickReadyTimedOut(): void;
  recordQuickMatchStarted(): void;
  recordQuickMatchCompleted(): void;
}

interface Connection {
  peer: PkPeer;
  ipKey: string;
  roomCode?: string;
  role?: PkRole;
  nickname?: string;
  ticket?: MatchmakingTicket;
  invalidMessages: number;
  lastProgressSeq: number;
  lastProgressAt?: number;
  lastStationsCompleted?: number;
  lastStationIndex?: number;
  messageWindowAt: number;
  messageWindowCount: number;
  progressWindowAt: number;
  progressWindowCount: number;
}

interface Member {
  connection: Connection;
  nickname: string;
  role: PkRole;
}

interface Room {
  code: string;
  config: PkRoomConfig;
  source: "invite" | "quick";
  host: Member;
  guest?: Member;
  state: PkRoomState;
  ready: Set<PkRole>;
  progress: Partial<Record<PkRole, PkProgress>>;
  results: Partial<Record<PkRole, PkFinalResult>>;
  matchId?: string;
  startAt?: number;
  readyDeadline?: number;
  readyTimer?: ReturnType<typeof setTimeout>;
  expiresAt: number;
}

interface MatchmakingTicket {
  id: string;
  connection: Connection;
  nickname: string;
  joinedAt: number;
  expiresAt: number;
}

interface RateBucket {
  startedAt: number;
  count: number;
}

export interface PkRoomManagerOptions {
  now?: () => number;
  codeGenerator?: () => string;
  maxRooms?: number;
  maxConnections?: number;
  countdownMs?: number;
  queueTtlMs?: number;
  matchReadyMs?: number;
  maxQueue?: number;
  routePicker?: () => PkRoomConfig;
  disableRateLimits?: boolean;
  disableSweep?: boolean;
  usageRecorder?: PkUsageRecorder;
}

export class PkRoomManager {
  private readonly now: () => number;
  private readonly codeGenerator: () => string;
  private readonly maxRooms: number;
  private readonly maxConnections: number;
  private readonly countdownMs: number;
  private readonly queueTtlMs: number;
  private readonly matchReadyMs: number;
  private readonly maxQueue: number;
  private readonly routePicker?: () => PkRoomConfig;
  private readonly disableRateLimits: boolean;
  private readonly disableSweep: boolean;
  private readonly usageRecorder?: PkUsageRecorder;
  private readonly connections = new Map<PkPeer, Connection>();
  private readonly rooms = new Map<string, Room>();
  private readonly queue: MatchmakingTicket[] = [];
  private readonly queuedByPeer = new Map<PkPeer, MatchmakingTicket>();
  private readonly rateBuckets = new Map<string, RateBucket>();
  private readonly sweepTimer?: ReturnType<typeof setInterval>;
  private quickRoutePool?: QuickRoutePoolEntry[];

  constructor(options: PkRoomManagerOptions = {}) {
    this.now = options.now ?? Date.now;
    this.codeGenerator = options.codeGenerator ?? generateRoomCode;
    this.maxRooms = options.maxRooms ?? 100;
    this.maxConnections = options.maxConnections ?? 200;
    this.countdownMs = options.countdownMs ?? 3_000;
    this.queueTtlMs = options.queueTtlMs ?? PK_QUEUE_TTL_MS;
    this.matchReadyMs = options.matchReadyMs ?? PK_MATCH_READY_MS;
    this.maxQueue = options.maxQueue ?? 100;
    this.routePicker = options.routePicker;
    this.disableRateLimits = options.disableRateLimits ?? false;
    this.disableSweep = options.disableSweep ?? false;
    this.usageRecorder = options.usageRecorder;
    if (!this.disableSweep) {
      this.sweepTimer = setInterval(
        () => this.sweepExpiredRooms(),
        SWEEP_INTERVAL_MS
      );
      this.sweepTimer.unref?.();
    }
  }

  connect(peer: PkPeer, ipKey: string): boolean {
    if (this.connections.size >= this.maxConnections) {
      this.send(peer, {
        type: "error",
        code: "server_busy",
        message: "当前联机人数已满，请稍后再试",
        recoverable: false,
      });
      peer.close(1013, "server busy");
      return false;
    }
    this.connections.set(peer, {
      peer,
      ipKey,
      invalidMessages: 0,
      lastProgressSeq: 0,
      messageWindowAt: this.now(),
      messageWindowCount: 0,
      progressWindowAt: this.now(),
      progressWindowCount: 0,
    });
    return true;
  }

  receive(peer: PkPeer, raw: unknown): void {
    const connection = this.connections.get(peer);
    if (!connection) return;
    if (!this.allowConnectionMessage(connection, "message")) {
      this.sendError(
        connection,
        "message_rate_limited",
        "消息发送过快，请稍后再试",
        false
      );
      this.dropConnection(connection, 1008, "message rate limited");
      return;
    }

    const parsed = parsePkClientMessage(raw);
    if (!parsed.ok) {
      connection.invalidMessages += 1;
      this.sendError(connection, parsed.code, parsed.message, true);
      if (connection.invalidMessages >= 3) {
        this.dropConnection(connection, 1008, "invalid messages");
      }
      return;
    }

    this.handleMessage(connection, parsed.message);
  }

  disconnect(peer: PkPeer): void {
    const connection = this.connections.get(peer);
    if (!connection) return;
    this.removeConnection(connection, true);
  }

  stats(): PkHealth {
    let playingRooms = 0;
    let matchedReadyRooms = 0;
    for (const room of this.rooms.values()) {
      this.advanceRoomState(room);
      if (room.state === "playing" || room.state === "countdown") {
        playingRooms += 1;
      }
      if (room.source === "quick" && room.state === "ready") {
        matchedReadyRooms += 1;
      }
    }
    let activePlayers = 0;
    for (const connection of this.connections.values()) {
      if (connection.roomCode) activePlayers += 1;
    }
    return {
      status: "ok",
      rooms: this.rooms.size,
      connections: this.connections.size,
      activePlayers,
      playingRooms,
      queuedPlayers: this.queue.length,
      matchedReadyRooms,
      maxRooms: this.maxRooms,
      maxConnections: this.maxConnections,
    };
  }

  sweepExpiredRooms(): void {
    const current = this.now();
    if (this.pruneQueue() > 0) this.broadcastQueueStatus();
    for (const room of [...this.rooms.values()]) {
      this.advanceRoomState(room);
      if (
        room.source === "quick" &&
        room.state === "ready" &&
        room.readyDeadline !== undefined &&
        current >= room.readyDeadline
      ) {
        this.handleQuickReadyTimeout(room);
        continue;
      }
      if (current < room.expiresAt) continue;
      if (room.state === "playing" || room.state === "countdown") {
        this.finalizeRoom(room);
      } else {
        this.destroyRoom(
          room,
          room.state === "finished" ? undefined : "房间已过期，请重新配对",
          true
        );
      }
    }
  }

  shutdown(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    for (const room of this.rooms.values()) {
      this.clearReadyTimer(room);
    }
    for (const connection of [...this.connections.values()]) {
      this.sendError(
        connection,
        "server_restart",
        "联机服务正在重启，请稍后重新连接",
        false
      );
      connection.peer.close(1012, "service restart");
    }
    this.rooms.clear();
    this.connections.clear();
    this.queue.length = 0;
    this.queuedByPeer.clear();
    this.rateBuckets.clear();
  }

  private handleMessage(
    connection: Connection,
    message: PkClientMessage
  ): void {
    switch (message.type) {
      case "create_room":
        this.createRoom(connection, message.nickname, message.config);
        return;
      case "join_room":
        this.joinRoom(connection, message.nickname, message.roomCode);
        return;
      case "join_queue":
        this.joinQueue(connection, message.nickname, message.inputMethod);
        return;
      case "cancel_queue":
        this.cancelQueue(connection);
        return;
      case "ready":
        this.markReady(connection);
        return;
      case "progress":
        this.updateProgress(connection, message);
        return;
      case "finish":
        this.finish(connection, message);
        return;
      case "leave":
        this.dropConnection(connection, 1000, "left room");
    }
  }

  private createRoom(
    connection: Connection,
    nickname: string,
    config: PkRoomConfig
  ): void {
    if (connection.roomCode) {
      this.sendError(connection, "already_in_room", "你已经在一个房间里", true);
      return;
    }
    if (
      !this.allowIpAction(connection.ipKey, "create", 10, 60 * 60_000)
    ) {
      this.sendError(
        connection,
        "create_rate_limited",
        "创建房间过于频繁，请稍后再试",
        true
      );
      return;
    }
    if (this.rooms.size >= this.maxRooms) {
      this.sendError(
        connection,
        "server_busy",
        "当前房间数已满，请稍后再试",
        true
      );
      return;
    }
    if (!getLineData(config.city, config.lineId)) {
      this.sendError(
        connection,
        "invalid_line",
        "所选城市或线路不存在",
        true
      );
      return;
    }

    const code = this.uniqueRoomCode();
    if (!code) {
      this.sendError(
        connection,
        "server_busy",
        "暂时无法生成配对码，请重试",
        true
      );
      return;
    }

    connection.roomCode = code;
    connection.role = "host";
    connection.nickname = nickname;
    const room: Room = {
      code,
      config,
      source: "invite",
      host: { connection, nickname, role: "host" },
      state: "waiting",
      ready: new Set(),
      progress: {},
      results: {},
      expiresAt: this.now() + WAITING_TTL_MS,
    };
    this.rooms.set(code, room);
    if (this.dropTicket(connection)) this.broadcastQueueStatus();
    this.recordUsage("roomCreated", connection.ipKey);
    this.send(connection.peer, {
      type: "room_created",
      role: "host",
      roomCode: code,
      config,
      expiresInMs: WAITING_TTL_MS,
    });
  }

  private joinRoom(
    connection: Connection,
    nickname: string,
    roomCode: string
  ): void {
    if (connection.roomCode) {
      this.sendError(connection, "already_in_room", "你已经在一个房间里", true);
      return;
    }
    if (!this.allowIpAction(connection.ipKey, "join", 30, 60_000)) {
      this.sendError(
        connection,
        "join_rate_limited",
        "尝试加入过于频繁，请稍后再试",
        true
      );
      return;
    }

    const room = this.rooms.get(roomCode);
    if (!room || this.now() >= room.expiresAt) {
      if (room) {
        this.destroyRoom(room, "房间已过期，请重新配对", true);
      }
      this.sendError(
        connection,
        "room_not_found",
        "配对码无效或房间已过期",
        true
      );
      return;
    }
    if (room.guest || room.state !== "waiting") {
      this.sendError(connection, "room_full", "这个房间已经满了", true);
      return;
    }

    connection.roomCode = room.code;
    connection.role = "guest";
    connection.nickname = nickname;
    room.guest = { connection, nickname, role: "guest" };
    room.state = "ready";
    room.expiresAt = this.now() + READY_TTL_MS;
    if (this.dropTicket(connection)) this.broadcastQueueStatus();
    this.recordUsage("roomPaired", connection.ipKey);

    this.send(connection.peer, {
      type: "room_joined",
      role: "guest",
      roomCode: room.code,
      config: room.config,
      peerNickname: room.host.nickname,
    });
    this.send(room.host.connection.peer, {
      type: "peer_joined",
      peerNickname: nickname,
    });
    this.broadcastReadyState(room);
    this.startIfReady(room);
  }

  private joinQueue(
    connection: Connection,
    nickname: string,
    inputMethod: InputMethod
  ): void {
    if (connection.roomCode) {
      this.sendError(connection, "already_in_room", "你已经在一个房间里", true);
      return;
    }
    if (connection.ticket) {
      this.sendError(connection, "already_queued", "你已经在匹配队列中", true);
      return;
    }
    if (inputMethod !== "quanpin") {
      this.sendError(
        connection,
        "unsupported_input_method",
        "快速匹配当前只支持全拼输入",
        true
      );
      return;
    }
    if (
      !this.allowIpAction(
        connection.ipKey,
        "queue",
        QUEUE_RATE_PER_MINUTE,
        60_000
      )
    ) {
      this.sendError(
        connection,
        "queue_rate_limited",
        "加入匹配过于频繁，请稍后再试",
        true
      );
      return;
    }
    this.pruneQueue();
    if (this.rooms.size >= this.maxRooms) {
      this.sendError(
        connection,
        "server_busy",
        "当前房间数已满，请稍后再试",
        true
      );
      return;
    }
    if (this.queue.length >= this.maxQueue) {
      this.sendError(
        connection,
        "queue_full",
        "匹配队列已满，请稍后再试",
        true
      );
      return;
    }

    connection.nickname = nickname;
    this.recordQuickUsage("queueJoined", connection.ipKey);
    const now = this.now();
    const opponent = this.queue.shift();
    if (opponent) {
      this.queuedByPeer.delete(opponent.connection.peer);
      if (opponent.connection.ticket === opponent) {
        opponent.connection.ticket = undefined;
      }
      // The joiner gets a transient ticket that is consumed immediately.
      const joinerTicket: MatchmakingTicket = {
        id: randomUUID(),
        connection,
        nickname,
        joinedAt: now,
        expiresAt: now + this.queueTtlMs,
      };
      this.matchPair(opponent, joinerTicket);
      return;
    }

    const ticket: MatchmakingTicket = {
      id: randomUUID(),
      connection,
      nickname,
      joinedAt: now,
      expiresAt: now + this.queueTtlMs,
    };
    this.queue.push(ticket);
    this.queuedByPeer.set(connection.peer, ticket);
    connection.ticket = ticket;
    this.send(connection.peer, {
      type: "queue_joined",
      ticketId: ticket.id,
      joinedAt: ticket.joinedAt,
      expiresInMs: this.queueTtlMs,
      queuedPlayers: this.queue.length,
    });
    this.broadcastQueueStatus();
  }

  private cancelQueue(connection: Connection): void {
    if (this.dropTicket(connection)) {
      this.recordQuickUsage("queueCancelled");
      this.broadcastQueueStatus();
    }
    this.send(connection.peer, {
      type: "queue_status",
      queuedPlayers: this.queue.length,
    });
  }

  /**
   * Pair two tickets into a quick room. The earlier player becomes the
   * host. Returns false when no room code could be allocated; both tickets
   * are then put back at the head of the queue.
   */
  private matchPair(
    hostTicket: MatchmakingTicket,
    guestTicket: MatchmakingTicket
  ): boolean {
    const code = this.uniqueRoomCode();
    if (!code) {
      for (const ticket of [hostTicket, guestTicket]) {
        ticket.connection.ticket = ticket;
        this.queuedByPeer.set(ticket.connection.peer, ticket);
      }
      this.queue.unshift(hostTicket, guestTicket);
      this.sendError(
        hostTicket.connection,
        "server_busy",
        "当前房间数已满，请稍后再试",
        true
      );
      this.sendError(
        guestTicket.connection,
        "server_busy",
        "当前房间数已满，请稍后再试",
        true
      );
      this.broadcastQueueStatus();
      return false;
    }

    const now = this.now();
    const config = this.pickQuickRoute();
    const matchId = randomUUID();
    const hostConnection = hostTicket.connection;
    const guestConnection = guestTicket.connection;
    hostConnection.roomCode = code;
    hostConnection.role = "host";
    hostConnection.nickname = hostTicket.nickname;
    guestConnection.roomCode = code;
    guestConnection.role = "guest";
    guestConnection.nickname = guestTicket.nickname;
    const room: Room = {
      code,
      config,
      source: "quick",
      host: {
        connection: hostConnection,
        nickname: hostTicket.nickname,
        role: "host",
      },
      guest: {
        connection: guestConnection,
        nickname: guestTicket.nickname,
        role: "guest",
      },
      state: "ready",
      ready: new Set(),
      progress: {},
      results: {},
      matchId,
      readyDeadline: now + this.matchReadyMs,
      expiresAt: now + this.matchReadyMs,
    };
    this.rooms.set(code, room);
    if (!this.disableSweep) {
      room.readyTimer = setTimeout(
        () => this.handleQuickReadyTimeout(room),
        this.matchReadyMs
      );
      room.readyTimer.unref?.();
    }
    this.recordQuickUsage(
      "matchFound",
      now - Math.min(hostTicket.joinedAt, guestTicket.joinedAt)
    );
    this.send(hostConnection.peer, {
      type: "match_found",
      role: "host",
      matchId,
      config,
      peerNickname: guestTicket.nickname,
      readyExpiresInMs: this.matchReadyMs,
    });
    this.send(guestConnection.peer, {
      type: "match_found",
      role: "guest",
      matchId,
      config,
      peerNickname: hostTicket.nickname,
      readyExpiresInMs: this.matchReadyMs,
    });
    this.broadcastQueueStatus();
    return true;
  }

  /**
   * Ready-check timeout for quick rooms: a player who readied in time is
   * requeued at the head (and may be matched again immediately); everyone
   * else is dropped. Called by the ready timer and by sweepExpiredRooms.
   */
  private handleQuickReadyTimeout(room: Room): void {
    if (room.source !== "quick" || room.state !== "ready") return;
    if (this.rooms.get(room.code) !== room) return;
    this.clearReadyTimer(room);
    this.rooms.delete(room.code);
    this.recordQuickUsage("readyTimedOut");
    const members = [room.host, room.guest].filter(
      (member): member is Member => Boolean(member)
    );
    for (const member of members) {
      member.connection.roomCode = undefined;
      member.connection.role = undefined;
    }
    let requeued = false;
    for (const member of members) {
      const alive =
        this.connections.has(member.connection.peer) &&
        member.connection.peer.readyState === 1;
      if (room.ready.has(member.role) && alive) {
        this.send(member.connection.peer, {
          type: "match_cancelled",
          reason: "peer_not_ready",
          requeued: true,
        });
        this.requeueAtHead(member.connection, member.nickname);
        requeued = true;
      } else {
        this.send(member.connection.peer, {
          type: "match_cancelled",
          reason: "ready_timeout",
          requeued: false,
        });
      }
    }
    if (requeued) this.tryMatchQueueHead();
    this.broadcastQueueStatus();
  }

  private requeueAtHead(connection: Connection, nickname: string): void {
    const now = this.now();
    const ticket: MatchmakingTicket = {
      id: randomUUID(),
      connection,
      nickname,
      joinedAt: now,
      expiresAt: now + this.queueTtlMs,
    };
    this.queue.unshift(ticket);
    this.queuedByPeer.set(connection.peer, ticket);
    connection.ticket = ticket;
    this.send(connection.peer, {
      type: "queue_joined",
      ticketId: ticket.id,
      joinedAt: ticket.joinedAt,
      expiresInMs: this.queueTtlMs,
      queuedPlayers: this.queue.length,
    });
  }

  private tryMatchQueueHead(): void {
    this.pruneQueue();
    while (this.queue.length >= 2 && this.rooms.size < this.maxRooms) {
      const first = this.queue.shift();
      const second = this.queue.shift();
      if (!first || !second) return;
      this.queuedByPeer.delete(first.connection.peer);
      this.queuedByPeer.delete(second.connection.peer);
      if (first.connection.ticket === first) {
        first.connection.ticket = undefined;
      }
      if (second.connection.ticket === second) {
        second.connection.ticket = undefined;
      }
      if (!this.matchPair(first, second)) return;
    }
  }

  /**
   * Drop stale tickets: disconnected ones silently, expired ones with a
   * recoverable queue_timeout. Returns the number of tickets removed.
   */
  private pruneQueue(): number {
    const now = this.now();
    let removed = 0;
    for (const ticket of [...this.queue]) {
      const gone =
        !this.connections.has(ticket.connection.peer) ||
        ticket.connection.peer.readyState !== 1;
      if (gone) {
        this.removeTicket(ticket);
        removed += 1;
        continue;
      }
      if (now >= ticket.expiresAt) {
        this.removeTicket(ticket);
        removed += 1;
        this.recordQuickUsage("queueTimedOut");
        this.sendError(
          ticket.connection,
          "queue_timeout",
          "暂时没有找到对手",
          true
        );
      }
    }
    return removed;
  }

  private removeTicket(ticket: MatchmakingTicket): void {
    const index = this.queue.indexOf(ticket);
    if (index >= 0) this.queue.splice(index, 1);
    this.queuedByPeer.delete(ticket.connection.peer);
    if (ticket.connection.ticket === ticket) {
      ticket.connection.ticket = undefined;
    }
  }

  private dropTicket(connection: Connection): boolean {
    const ticket = connection.ticket;
    if (!ticket) return false;
    this.removeTicket(ticket);
    return true;
  }

  private broadcastQueueStatus(): void {
    const message: PkServerMessage = {
      type: "queue_status",
      queuedPlayers: this.queue.length,
    };
    for (const ticket of this.queue) {
      this.send(ticket.connection.peer, message);
    }
  }

  private pickQuickRoute(): PkRoomConfig {
    if (this.routePicker) return this.routePicker();
    if (!this.quickRoutePool) {
      this.quickRoutePool = buildQuickRoutePool();
    }
    return pickQuickRouteConfig(this.quickRoutePool);
  }

  private clearReadyTimer(room: Room): void {
    if (room.readyTimer) {
      clearTimeout(room.readyTimer);
      room.readyTimer = undefined;
    }
  }

  private markReady(connection: Connection): void {
    const room = this.roomFor(connection);
    if (!room || !connection.role) {
      this.sendError(connection, "not_in_room", "请先创建或加入房间", true);
      return;
    }
    if (
      room.state === "countdown" ||
      room.state === "playing" ||
      room.state === "finished"
    ) {
      return;
    }
    room.ready.add(connection.role);
    room.expiresAt = this.now() + READY_TTL_MS;
    this.broadcastReadyState(room);
    this.startIfReady(room);
  }

  private startIfReady(room: Room): void {
    if (
      !room.guest ||
      room.state === "countdown" ||
      !room.ready.has("host") ||
      !room.ready.has("guest")
    ) {
      return;
    }
    room.state = this.countdownMs === 0 ? "playing" : "countdown";
    if (room.source === "quick") {
      this.clearReadyTimer(room);
      room.matchId ??= randomUUID();
    } else {
      room.matchId = randomUUID();
    }
    room.startAt = this.now() + this.countdownMs;
    room.expiresAt =
      room.startAt +
      PK_DURATION_SECONDS * 1_000 +
      FINISH_GRACE_MS;
    for (const member of [room.host, room.guest]) {
      if (!member) continue;
      member.connection.lastProgressSeq = 0;
      member.connection.lastProgressAt = undefined;
      member.connection.lastStationsCompleted = undefined;
      member.connection.lastStationIndex = undefined;
    }
    if (room.source === "quick") {
      this.recordQuickUsage("matchStarted");
    } else {
      this.recordUsage("matchStarted");
    }
    this.broadcast(room, {
      type: "start",
      matchId: room.matchId,
      countdownMs: this.countdownMs,
    });
  }

  private updateProgress(
    connection: Connection,
    progress: PkProgress
  ): void {
    const room = this.playingRoomFor(connection);
    if (!room || !connection.role || !room.guest) return;
    if (!this.allowConnectionMessage(connection, "progress")) return;
    if (progress.seq <= connection.lastProgressSeq) return;

    const line = getLineData(room.config.city, room.config.lineId);
    if (
      !line ||
      progress.stationsCompleted > line.stations.length ||
      progress.currentStationIndex >= line.stations.length
    ) {
      this.sendError(
        connection,
        "invalid_progress",
        "进度超出当前线路范围",
        true
      );
      return;
    }

    const now = this.now();
    if (
      connection.lastStationsCompleted !== undefined &&
      connection.lastStationIndex !== undefined &&
      connection.lastProgressAt !== undefined
    ) {
      if (
        progress.stationsCompleted < connection.lastStationsCompleted ||
        progress.currentStationIndex < connection.lastStationIndex
      ) {
        this.sendError(
          connection,
          "invalid_progress",
          "进度不能回退",
          true
        );
        return;
      }
      const maxJump = Math.max(
        1,
        Math.floor((now - connection.lastProgressAt) / STATION_JUMP_WINDOW_MS)
      );
      if (
        progress.stationsCompleted - connection.lastStationsCompleted >
        maxJump
      ) {
        this.sendError(
          connection,
          "invalid_progress",
          "进度跳跃超出合理速度",
          true
        );
        return;
      }
    }

    connection.lastProgressSeq = progress.seq;
    connection.lastProgressAt = now;
    connection.lastStationsCompleted = progress.stationsCompleted;
    connection.lastStationIndex = progress.currentStationIndex;
    const snapshot: PkProgress = {
      seq: progress.seq,
      stationsCompleted: progress.stationsCompleted,
      currentStationIndex: progress.currentStationIndex,
      currentTargetTyped: progress.currentTargetTyped,
      currentTargetTotal: progress.currentTargetTotal,
      wpm: progress.wpm,
      accuracy: progress.accuracy,
    };
    room.progress[connection.role] = snapshot;
    const peer =
      connection.role === "host" ? room.guest : room.host;
    this.send(peer.connection.peer, {
      ...snapshot,
      type: "peer_progress",
      peerNickname: connection.nickname ?? "对手",
    });
  }

  private finish(
    connection: Connection,
    result: PkFinalResult
  ): void {
    const room = this.playingRoomFor(connection);
    if (!room || !connection.role) return;
    const line = getLineData(room.config.city, room.config.lineId);
    if (!line || result.stationsCompleted > line.stations.length) {
      this.sendError(
        connection,
        "invalid_finish",
        "结算数据超出当前线路范围",
        true
      );
      return;
    }
    if (
      connection.lastStationsCompleted !== undefined &&
      result.stationsCompleted < connection.lastStationsCompleted
    ) {
      this.sendError(
        connection,
        "invalid_finish",
        "结算进度不能低于已上报进度",
        true
      );
      return;
    }
    if (room.results[connection.role]) return;
    // The client-reported score is never trusted; recompute it server-side.
    room.results[connection.role] = {
      score: Math.round(result.wpm * (result.accuracy / 100) ** 2),
      wpm: result.wpm,
      accuracy: result.accuracy,
      stationsCompleted: result.stationsCompleted,
    };
    if (room.results.host && room.results.guest) {
      this.finalizeRoom(room);
    }
  }

  private finalizeRoom(room: Room): void {
    if (room.state === "finished") return;
    const host =
      room.results.host ?? resultFromProgress(room.progress.host);
    const guest =
      room.results.guest ?? resultFromProgress(room.progress.guest);
    const winner = compareResults(host, guest);
    room.results = { host, guest };
    room.state = "finished";
    room.expiresAt = this.now() + FINISHED_TTL_MS;
    if (room.source === "quick") {
      this.recordQuickUsage("matchCompleted");
    } else {
      this.recordUsage("matchCompleted");
    }
    this.broadcast(room, {
      type: "match_result",
      matchId: room.matchId ?? randomUUID(),
      winner,
      results: { host, guest },
    });
  }

  private playingRoomFor(connection: Connection): Room | null {
    const room = this.roomFor(connection);
    if (!room) {
      this.sendError(connection, "not_in_room", "请先创建或加入房间", true);
      return null;
    }
    this.advanceRoomState(room);
    if (room.state !== "playing") {
      this.sendError(
        connection,
        "match_not_playing",
        room.state === "countdown" ? "倒计时尚未结束" : "对局尚未开始",
        true
      );
      return null;
    }
    return room;
  }

  private advanceRoomState(room: Room): void {
    if (
      room.state === "countdown" &&
      room.startAt !== undefined &&
      this.now() >= room.startAt
    ) {
      room.state = "playing";
    }
  }

  private roomFor(connection: Connection): Room | null {
    return connection.roomCode
      ? this.rooms.get(connection.roomCode) ?? null
      : null;
  }

  private broadcastReadyState(room: Room): void {
    this.broadcast(room, {
      type: "ready_state",
      hostReady: room.ready.has("host"),
      guestReady: room.ready.has("guest"),
    });
  }

  private broadcast(room: Room, message: PkServerMessage): void {
    this.send(room.host.connection.peer, message);
    if (room.guest) this.send(room.guest.connection.peer, message);
  }

  private sendError(
    connection: Connection,
    code: string,
    message: string,
    recoverable: boolean
  ): void {
    this.send(connection.peer, {
      type: "error",
      code,
      message,
      recoverable,
    });
  }

  private send(peer: PkPeer, message: PkServerMessage): void {
    if (peer.readyState !== 1) return;
    try {
      peer.send(JSON.stringify(message));
    } catch {
      // The adapter will emit a close/error event and remove the connection.
    }
  }

  private dropConnection(
    connection: Connection,
    code: number,
    reason: string
  ): void {
    this.removeConnection(connection, true);
    try {
      connection.peer.close(code, reason);
    } catch {
      // Already closed.
    }
  }

  private removeConnection(
    connection: Connection,
    notifyPeer: boolean
  ): void {
    this.connections.delete(connection.peer);
    if (this.dropTicket(connection)) this.broadcastQueueStatus();
    const room = this.roomFor(connection);
    if (!room) return;
    this.clearReadyTimer(room);
    this.rooms.delete(room.code);
    const other =
      connection.role === "host" ? room.guest : room.host;
    if (
      room.source === "quick" &&
      room.state === "ready" &&
      other &&
      other.connection !== connection
    ) {
      other.connection.roomCode = undefined;
      other.connection.role = undefined;
      const alive =
        this.connections.has(other.connection.peer) &&
        other.connection.peer.readyState === 1;
      if (room.ready.has(other.role) && alive) {
        this.send(other.connection.peer, {
          type: "match_cancelled",
          reason: "peer_left",
          requeued: true,
        });
        this.requeueAtHead(other.connection, other.nickname);
        this.tryMatchQueueHead();
        this.broadcastQueueStatus();
      } else {
        this.send(other.connection.peer, {
          type: "match_cancelled",
          reason: "peer_left",
          requeued: false,
        });
      }
    } else if (other && other.connection !== connection) {
      other.connection.roomCode = undefined;
      other.connection.role = undefined;
      if (notifyPeer && room.state !== "finished") {
        this.send(other.connection.peer, {
          type: "peer_left",
          message: "对手已离开，本局已结束",
        });
      }
    }
    connection.roomCode = undefined;
    connection.role = undefined;
  }

  private destroyRoom(
    room: Room,
    message?: string,
    closeConnections = false
  ): void {
    this.clearReadyTimer(room);
    this.rooms.delete(room.code);
    const members = [room.host, room.guest].filter(
      (member): member is Member => Boolean(member)
    );
    for (const member of members) {
      member.connection.roomCode = undefined;
      member.connection.role = undefined;
      if (message) {
        this.send(member.connection.peer, {
          type: "peer_left",
          message,
        });
      }
      if (closeConnections) {
        this.connections.delete(member.connection.peer);
        try {
          member.connection.peer.close(1000, "room expired");
        } catch {
          // Already closed.
        }
      }
    }
  }

  private allowConnectionMessage(
    connection: Connection,
    kind: "message" | "progress"
  ): boolean {
    if (this.disableRateLimits) return true;
    const current = this.now();
    if (kind === "message") {
      if (current - connection.messageWindowAt >= 1_000) {
        connection.messageWindowAt = current;
        connection.messageWindowCount = 0;
      }
      connection.messageWindowCount += 1;
      return connection.messageWindowCount <= MESSAGE_RATE_PER_SECOND;
    }
    if (current - connection.progressWindowAt >= 1_000) {
      connection.progressWindowAt = current;
      connection.progressWindowCount = 0;
    }
    connection.progressWindowCount += 1;
    return connection.progressWindowCount <= PROGRESS_RATE_PER_SECOND;
  }

  private allowIpAction(
    ipKey: string,
    action: string,
    limit: number,
    windowMs: number
  ): boolean {
    if (this.disableRateLimits) return true;
    const key = `${action}:${ipKey}`;
    const current = this.now();
    const bucket = this.rateBuckets.get(key);
    if (!bucket || current - bucket.startedAt >= windowMs) {
      this.rateBuckets.set(key, { startedAt: current, count: 1 });
      return true;
    }
    bucket.count += 1;
    return bucket.count <= limit;
  }

  private uniqueRoomCode(): string | null {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const code = this.codeGenerator();
      if (!this.rooms.has(code)) return code;
    }
    return null;
  }

  private recordUsage(
    event: "roomCreated" | "roomPaired" | "matchStarted" | "matchCompleted",
    playerKey?: string
  ): void {
    if (!this.usageRecorder) return;
    try {
      if (event === "roomCreated" && playerKey) {
        this.usageRecorder.recordRoomCreated(playerKey);
      } else if (event === "roomPaired" && playerKey) {
        this.usageRecorder.recordRoomPaired(playerKey);
      } else if (event === "matchStarted") {
        this.usageRecorder.recordMatchStarted();
      } else if (event === "matchCompleted") {
        this.usageRecorder.recordMatchCompleted();
      }
    } catch (error) {
      console.error("PK usage stats update failed", error);
    }
  }

  private recordQuickUsage(
    event:
      | "queueJoined"
      | "queueCancelled"
      | "queueTimedOut"
      | "matchFound"
      | "readyTimedOut"
      | "matchStarted"
      | "matchCompleted",
    value?: string | number
  ): void {
    if (!this.usageRecorder) return;
    try {
      if (event === "queueJoined" && typeof value === "string") {
        this.usageRecorder.recordQuickQueueJoined(value);
      } else if (event === "queueCancelled") {
        this.usageRecorder.recordQuickQueueCancelled();
      } else if (event === "queueTimedOut") {
        this.usageRecorder.recordQuickQueueTimedOut();
      } else if (event === "matchFound" && typeof value === "number") {
        this.usageRecorder.recordQuickMatchFound(value);
      } else if (event === "readyTimedOut") {
        this.usageRecorder.recordQuickReadyTimedOut();
      } else if (event === "matchStarted") {
        this.usageRecorder.recordQuickMatchStarted();
      } else if (event === "matchCompleted") {
        this.usageRecorder.recordQuickMatchCompleted();
      }
    } catch (error) {
      console.error("PK usage stats update failed", error);
    }
  }
}

function generateRoomCode(): string {
  let result = "";
  for (let index = 0; index < 6; index += 1) {
    result += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return result;
}

function resultFromProgress(progress?: PkProgress): PkFinalResult {
  if (!progress) {
    return { score: 0, wpm: 0, accuracy: 100, stationsCompleted: 0 };
  }
  return {
    score: Math.round(
      progress.wpm * (progress.accuracy / 100) ** 2
    ),
    wpm: progress.wpm,
    accuracy: progress.accuracy,
    stationsCompleted: progress.stationsCompleted,
  };
}

function compareResults(
  host: PkFinalResult,
  guest: PkFinalResult
): PkRole | "draw" {
  const fields: (keyof PkFinalResult)[] = [
    "score",
    "accuracy",
    "stationsCompleted",
  ];
  for (const field of fields) {
    if (host[field] === guest[field]) continue;
    return host[field] > guest[field] ? "host" : "guest";
  }
  return "draw";
}
