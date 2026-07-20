import type {
  PkClientMessage,
  PkServerMessage,
} from "./pk-types";

const SERVER_MESSAGE_TYPES = new Set<PkServerMessage["type"]>([
  "room_created",
  "room_joined",
  "peer_joined",
  "queue_joined",
  "queue_status",
  "match_found",
  "match_cancelled",
  "ready_state",
  "start",
  "peer_progress",
  "match_result",
  "peer_left",
  "error",
]);

export function normalizePkRoomCode(value: string | null | undefined): string {
  return (value ?? "")
    .toUpperCase()
    .replace(/[^ABCDEFGHJKLMNPQRSTUVWXYZ23456789]/g, "")
    .slice(0, 6);
}

export function buildPkInviteText(
  origin: string,
  city: string,
  roomCode: string
): string {
  const normalizedCode = normalizePkRoomCode(roomCode);
  const inviteUrl = new URL(`/pk/${city}/`, origin);
  inviteUrl.searchParams.set("code", normalizedCode);
  return [
    "【地铁打字】1 对 1 PK 邀请",
    `点击链接直接加入：${inviteUrl.toString()}`,
  ].join("\n");
}

export function pkWebSocketUrl(): string {
  const configured = process.env.NEXT_PUBLIC_PK_WS_URL?.trim();
  if (configured) return configured;
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  if (
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1"
  ) {
    return `${protocol}//${window.location.hostname}:4320/api/pk/v1/ws`;
  }
  return `${protocol}//${window.location.host}/api/pk/v1/ws`;
}

export function parsePkServerMessage(
  raw: unknown
): PkServerMessage | null {
  if (typeof raw !== "string") return null;
  try {
    const value = JSON.parse(raw) as {
      type?: unknown;
    };
    if (
      !value ||
      typeof value !== "object" ||
      typeof value.type !== "string" ||
      !SERVER_MESSAGE_TYPES.has(value.type as PkServerMessage["type"])
    ) {
      return null;
    }
    return value as PkServerMessage;
  } catch {
    return null;
  }
}

export function sendPkMessage(
  socket: WebSocket | null,
  message: PkClientMessage
): boolean {
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  if (socket.bufferedAmount > 32 * 1024) return false;
  socket.send(JSON.stringify(message));
  return true;
}
