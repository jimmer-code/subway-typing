"use client";

import {
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import TypingGame from "@/components/TypingGame";
import {
  buildPkInviteText,
  normalizePkRoomCode,
  parsePkServerMessage,
  pkWebSocketUrl,
  sendPkMessage,
} from "@/lib/pk-client";
import {
  PK_DURATION_SECONDS,
  type PkClientMessage,
  type PkFinalResult,
  type PkMatchCancelReason,
  type PkProgress,
  type PkResultView,
  type PkRole,
  type PkRoomConfig,
  type PkServerMessage,
} from "@/lib/pk-types";
import { CITY_ORDER, getCityData, getLineData } from "@/lib/metro-data";
import { loadCityMapScene } from "@/lib/map-scene-loader";
import {
  getSettings,
  saveSettings,
  setSelectedCity,
  type GameSettings,
} from "@/lib/storage";
import type { CityMapScene, ShuangpinScheme } from "@/lib/types";
import { schemeNames } from "@/lib/shuangpin";
import {
  INPUT_METHOD_LABELS,
  normalizeInputMethodForCity,
  preferredInputMethodForCitySelection,
} from "@/lib/input-method";

type PkPhase =
  | "menu"
  | "connecting"
  | "queueing"
  | "queue_timeout"
  | "matched"
  | "waiting"
  | "ready"
  | "countdown"
  | "playing"
  | "ended"
  | "error";

type PkNotice = {
  id: number;
  kind: "copy-success" | "copy-error" | "connection";
  tone: "success" | "error" | "info";
  title: string;
  detail: string;
};

const PK_NICKNAME_KEY = "subway-typing:pk-nickname";
const nicknameSegmenter = new Intl.Segmenter("zh-CN", {
  granularity: "grapheme",
});

function formatRoomExpiry(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function formatWaitTime(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes.toString().padStart(2, "0")}:${seconds
    .toString()
    .padStart(2, "0")}`;
}

const QUEUE_HINT_SECONDS = 18;

const MATCH_CANCEL_REASON_TEXT: Record<PkMatchCancelReason, string> = {
  peer_left: "对手已离开",
  peer_not_ready: "对手未准备",
  ready_timeout: "准备超时，匹配已取消",
};

async function copyText(text: string): Promise<void> {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (copied) return;

  if (navigator.clipboard?.writeText) {
    let timeoutId: number | undefined;
    try {
      await Promise.race([
        navigator.clipboard.writeText(text),
        new Promise<never>((_, reject) => {
          timeoutId = window.setTimeout(
            () => reject(new Error("clipboard timeout")),
            1_000
          );
        }),
      ]);
      return;
    } catch {
      // Some embedded browsers expose the API but never complete the write.
    } finally {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    }
  }

  throw new Error("clipboard copy failed");
}

export default function PkCityPage({
  params,
}: {
  params: Promise<{ city: string }>;
}) {
  const { city } = use(params);
  const router = useRouter();
  const cityData = getCityData(city);
  const [mounted, setMounted] = useState(false);
  const [settings, setSettings] = useState<GameSettings>(() => getSettings());
  const [nickname, setNickname] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [isInviteEntry, setIsInviteEntry] = useState(false);
  const [menuView, setMenuView] = useState<"entry" | "friends">("entry");
  const [selectedLineId, setSelectedLineId] = useState(
    cityData?.lines[0]?.id ?? ""
  );
  // 创建房间表单的比赛城市：本地切换不跳转路由，
  // 静态导出下 /pk/{city} 是独立页面，跳转会重挂并重置好友对战视图
  const [createCity, setCreateCity] = useState(city);
  const [phase, setPhase] = useState<PkPhase>("menu");
  const [role, setRole] = useState<PkRole>();
  const [roomCode, setRoomCode] = useState("");
  const [roomConfig, setRoomConfig] = useState<PkRoomConfig>();
  const [peerNickname, setPeerNickname] = useState("");
  const [hostReady, setHostReady] = useState(false);
  const [guestReady, setGuestReady] = useState(false);
  const [countdown, setCountdown] = useState(3);
  const [gameStartKey, setGameStartKey] = useState<string>();
  const [peerProgress, setPeerProgress] = useState<PkProgress>();
  const [localFinished, setLocalFinished] = useState(false);
  const [matchResult, setMatchResult] =
    useState<Extract<PkServerMessage, { type: "match_result" }>>();
  const [roomExpiresInSeconds, setRoomExpiresInSeconds] =
    useState<number>();
  const [queueElapsedSeconds, setQueueElapsedSeconds] = useState(0);
  const [queuedPlayers, setQueuedPlayers] = useState(0);
  const [readyExpiresInSeconds, setReadyExpiresInSeconds] =
    useState<number>();
  const [connectionError, setConnectionError] = useState("");
  const [notice, setNotice] = useState<PkNotice | null>(null);
  const [mapScene, setMapScene] = useState<CityMapScene>();
  const socketRef = useRef<WebSocket | null>(null);
  const intentionalCloseRef = useRef(false);
  const gameStartedRef = useRef(false);
  const matchResultRef = useRef(false);
  const countdownIntervalRef = useRef<number | undefined>(undefined);
  const countdownTimeoutRef = useRef<number | undefined>(undefined);
  const nicknameInputRef = useRef<HTMLInputElement>(null);
  const joinSubmitRef = useRef<HTMLButtonElement>(null);
  const inviteFocusedRef = useRef(false);
  const noticeIdRef = useRef(0);
  const roomExpiryDeadlineRef = useRef<number | undefined>(undefined);
  const queueStartedAtRef = useRef<number | undefined>(undefined);
  const readyDeadlineRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    setMounted(true);
    const storedSettings = getSettings();
    setSettings({
      ...storedSettings,
      inputMethod: normalizeInputMethodForCity(
        city,
        storedSettings.inputMethod
      ),
    });
    const inviteCode = normalizePkRoomCode(
      new URL(window.location.href).searchParams.get("code")
    );
    try {
      setNickname(localStorage.getItem(PK_NICKNAME_KEY) ?? "");
    } catch {
      // Private browsing may reject localStorage.
    }
    if (inviteCode.length === 6) {
      setJoinCode(inviteCode);
      setIsInviteEntry(true);
    }
  }, [city]);

  useEffect(() => {
    if (!isInviteEntry || inviteFocusedRef.current) return;
    inviteFocusedRef.current = true;
    if (nickname.trim()) {
      joinSubmitRef.current?.focus();
    } else {
      nicknameInputRef.current?.focus();
    }
  }, [isInviteEntry, nickname]);

  useEffect(() => {
    setCreateCity(city);
    setSelectedLineId(getCityData(city)?.lines[0]?.id ?? "");
  }, [city]);

  const activeCity = roomConfig?.city ?? city;
  const createCityData = getCityData(createCity) ?? cityData;

  useEffect(() => {
    let cancelled = false;
    setMapScene(undefined);
    void loadCityMapScene(activeCity).then((scene) => {
      if (!cancelled) setMapScene(scene);
    });
    return () => {
      cancelled = true;
    };
  }, [activeCity]);

  useEffect(() => {
    gameStartedRef.current = Boolean(gameStartKey);
  }, [gameStartKey]);

  useEffect(() => {
    matchResultRef.current = Boolean(matchResult);
  }, [matchResult]);

  const showNotice = useCallback(
    (
      kind: PkNotice["kind"],
      tone: PkNotice["tone"],
      title: string,
      detail: string
    ) => {
      noticeIdRef.current += 1;
      setNotice({
        id: noticeIdRef.current,
        kind,
        tone,
        title,
        detail,
      });
    },
    []
  );

  useEffect(() => {
    if (!notice) return;
    const timeoutId = window.setTimeout(() => {
      setNotice((current) => (current?.id === notice.id ? null : current));
    }, 3_000);
    return () => window.clearTimeout(timeoutId);
  }, [notice]);

  const clearCountdownTimers = useCallback(() => {
    if (countdownIntervalRef.current !== undefined) {
      window.clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = undefined;
    }
    if (countdownTimeoutRef.current !== undefined) {
      window.clearTimeout(countdownTimeoutRef.current);
      countdownTimeoutRef.current = undefined;
    }
  }, []);

  const clearRoomExpiry = useCallback(() => {
    roomExpiryDeadlineRef.current = undefined;
    setRoomExpiresInSeconds(undefined);
  }, []);

  const clearQueueElapsed = useCallback(() => {
    queueStartedAtRef.current = undefined;
    setQueueElapsedSeconds(0);
  }, []);

  const clearReadyCountdown = useCallback(() => {
    readyDeadlineRef.current = undefined;
    setReadyExpiresInSeconds(undefined);
  }, []);

  const closeSocket = useCallback((sendLeave: boolean) => {
    const socket = socketRef.current;
    if (!socket) return;
    intentionalCloseRef.current = true;
    if (sendLeave) sendPkMessage(socket, { type: "leave" });
    socket.close(1000, "client leave");
    socketRef.current = null;
  }, []);

  useEffect(() => {
    if (
      phase !== "waiting" ||
      role !== "host" ||
      roomExpiryDeadlineRef.current === undefined
    ) {
      return;
    }
    const updateRoomExpiry = () => {
      const deadline = roomExpiryDeadlineRef.current;
      if (deadline === undefined) return;
      setRoomExpiresInSeconds(
        Math.max(0, Math.ceil((deadline - performance.now()) / 1_000))
      );
    };
    updateRoomExpiry();
    const intervalId = window.setInterval(updateRoomExpiry, 1_000);
    return () => window.clearInterval(intervalId);
  }, [phase, role]);

  useEffect(() => {
    if (phase !== "queueing") return;
    const updateQueueElapsed = () => {
      const startedAt = queueStartedAtRef.current;
      if (startedAt === undefined) return;
      setQueueElapsedSeconds(
        Math.max(0, Math.floor((performance.now() - startedAt) / 1_000))
      );
    };
    updateQueueElapsed();
    const intervalId = window.setInterval(updateQueueElapsed, 1_000);
    return () => window.clearInterval(intervalId);
  }, [phase]);

  useEffect(() => {
    if (phase !== "matched" || readyDeadlineRef.current === undefined) {
      return;
    }
    const updateReadyExpiry = () => {
      const deadline = readyDeadlineRef.current;
      if (deadline === undefined) return;
      setReadyExpiresInSeconds(
        Math.max(0, Math.ceil((deadline - performance.now()) / 1_000))
      );
    };
    updateReadyExpiry();
    const intervalId = window.setInterval(updateReadyExpiry, 1_000);
    return () => window.clearInterval(intervalId);
  }, [phase]);

  useEffect(() => {
    if (phase !== "waiting" || roomExpiresInSeconds !== 0) return;
    clearRoomExpiry();
    closeSocket(true);
    setConnectionError("配对码已过期，请重新配对");
    setPhase("error");
  }, [clearRoomExpiry, closeSocket, phase, roomExpiresInSeconds]);

  useEffect(
    () => () => {
      clearCountdownTimers();
      closeSocket(true);
    },
    [clearCountdownTimers, closeSocket]
  );

  const beginCountdown = useCallback(
    (message: Extract<PkServerMessage, { type: "start" }>) => {
      clearCountdownTimers();
      setPhase("countdown");
      const finishAt = performance.now() + message.countdownMs;
      const finish = () => {
        clearCountdownTimers();
        setCountdown(0);
        setGameStartKey(message.matchId);
        setPhase("playing");
      };
      if (message.countdownMs <= 0) {
        finish();
        return;
      }
      setCountdown(Math.max(1, Math.ceil(message.countdownMs / 1_000)));
      countdownIntervalRef.current = window.setInterval(() => {
        setCountdown(
          Math.max(0, Math.ceil((finishAt - performance.now()) / 1_000))
        );
      }, 100);
      countdownTimeoutRef.current = window.setTimeout(
        finish,
        message.countdownMs
      );
    },
    [clearCountdownTimers]
  );

  const handleServerMessage = useCallback(
    (message: PkServerMessage) => {
      switch (message.type) {
        case "room_created":
          setRole("host");
          setRoomCode(message.roomCode);
          setRoomConfig(message.config);
          if (
            Number.isFinite(message.expiresInMs) &&
            message.expiresInMs > 0
          ) {
            roomExpiryDeadlineRef.current =
              performance.now() + message.expiresInMs;
            setRoomExpiresInSeconds(
              Math.ceil(message.expiresInMs / 1_000)
            );
          } else {
            clearRoomExpiry();
          }
          setPhase("waiting");
          return;
        case "room_joined":
          clearRoomExpiry();
          setRole("guest");
          setRoomCode(message.roomCode);
          setRoomConfig(message.config);
          setPeerNickname(message.peerNickname);
          setPhase("ready");
          return;
        case "peer_joined":
          clearRoomExpiry();
          setPeerNickname(message.peerNickname);
          setPhase("ready");
          return;
        case "queue_joined":
          if (queueStartedAtRef.current === undefined) {
            queueStartedAtRef.current = performance.now();
          }
          setQueuedPlayers(message.queuedPlayers);
          setPhase("queueing");
          return;
        case "queue_status":
          setQueuedPlayers(message.queuedPlayers);
          return;
        case "match_found":
          setRole(message.role);
          setRoomConfig(message.config);
          setPeerNickname(message.peerNickname);
          setHostReady(false);
          setGuestReady(false);
          if (
            Number.isFinite(message.readyExpiresInMs) &&
            message.readyExpiresInMs > 0
          ) {
            readyDeadlineRef.current =
              performance.now() + message.readyExpiresInMs;
            setReadyExpiresInSeconds(
              Math.ceil(message.readyExpiresInMs / 1_000)
            );
          } else {
            clearReadyCountdown();
          }
          setPhase("matched");
          return;
        case "match_cancelled": {
          clearReadyCountdown();
          setRole(undefined);
          setRoomConfig(undefined);
          setPeerNickname("");
          setHostReady(false);
          setGuestReady(false);
          const reasonText = MATCH_CANCEL_REASON_TEXT[message.reason];
          if (message.requeued) {
            showNotice(
              "connection",
              "info",
              "重新排队",
              `${reasonText}，已为你重新排队`
            );
            setPhase("queueing");
            return;
          }
          closeSocket(false);
          clearQueueElapsed();
          setQueuedPlayers(0);
          setConnectionError(reasonText);
          setPhase("menu");
          return;
        }
        case "ready_state":
          setHostReady(message.hostReady);
          setGuestReady(message.guestReady);
          return;
        case "start":
          beginCountdown(message);
          return;
        case "peer_progress":
          setPeerNickname(message.peerNickname);
          setPeerProgress({
            seq: message.seq,
            stationsCompleted: message.stationsCompleted,
            currentStationIndex: message.currentStationIndex,
            currentTargetTyped: message.currentTargetTyped,
            currentTargetTotal: message.currentTargetTotal,
            wpm: message.wpm,
            accuracy: message.accuracy,
          });
          return;
        case "match_result":
          setMatchResult(message);
          setPhase("ended");
          return;
        case "peer_left":
          clearRoomExpiry();
          clearCountdownTimers();
          intentionalCloseRef.current = true;
          socketRef.current?.close(1000, "peer left");
          socketRef.current = null;
          setGameStartKey(undefined);
          setConnectionError(message.message);
          setPhase("error");
          return;
        case "error":
          clearRoomExpiry();
          if (message.recoverable && message.code === "queue_timeout") {
            setPhase("queue_timeout");
            return;
          }
          if (message.recoverable && gameStartedRef.current) {
            showNotice(
              "connection",
              "info",
              "联机提示",
              message.message
            );
            return;
          }
          intentionalCloseRef.current = true;
          socketRef.current?.close(1000, "room error");
          socketRef.current = null;
          setConnectionError(message.message);
          setPhase("error");
      }
    },
    [
      beginCountdown,
      clearCountdownTimers,
      clearQueueElapsed,
      clearReadyCountdown,
      clearRoomExpiry,
      closeSocket,
      showNotice,
    ]
  );

  const connectAndSend = useCallback(
    (initialMessage: PkClientMessage) => {
      closeSocket(false);
      intentionalCloseRef.current = false;
      setConnectionError("");
      setNotice(null);
      clearRoomExpiry();
      setPhase("connecting");
      const socket = new WebSocket(pkWebSocketUrl());
      socketRef.current = socket;
      socket.addEventListener("open", () => {
        sendPkMessage(socket, initialMessage);
      });
      socket.addEventListener("message", (event) => {
        const message = parsePkServerMessage(event.data);
        if (message) handleServerMessage(message);
      });
      socket.addEventListener("close", () => {
        if (socketRef.current === socket) socketRef.current = null;
        if (intentionalCloseRef.current) {
          intentionalCloseRef.current = false;
          return;
        }
        if (!matchResultRef.current) {
          clearCountdownTimers();
          setGameStartKey(undefined);
          setConnectionError("联机连接已断开，请重新配对");
          setPhase("error");
        }
      });
    },
    [
      clearCountdownTimers,
      clearRoomExpiry,
      closeSocket,
      handleServerMessage,
    ]
  );

  const normalizedNickname = nickname.trim();
  const nicknameLength = [
    ...nicknameSegmenter.segment(normalizedNickname),
  ].length;
  const nicknameValid =
    nicknameLength >= 2 && nicknameLength <= 12;
  const pkShuangpinScheme = Object.prototype.hasOwnProperty.call(
    schemeNames,
    settings.shuangpinScheme
  )
    ? (settings.shuangpinScheme as ShuangpinScheme)
    : "xiaohe";
  const createInputMethod = normalizeInputMethodForCity(
    createCity,
    settings.inputMethod
  );

  const rememberNickname = () => {
    try {
      localStorage.setItem(PK_NICKNAME_KEY, normalizedNickname);
    } catch {
      // The match can continue without persistence.
    }
  };

  const changeCity = (nextCity: string) => {
    if (nextCity === createCity) return;
    const inputMethod = preferredInputMethodForCitySelection(
      nextCity,
      settings.inputMethod
    );
    if (inputMethod !== settings.inputMethod) {
      const nextSettings = { ...settings, inputMethod };
      saveSettings(nextSettings);
      setSettings(nextSettings);
    }
    // 只切本地表单状态：跳转 /pk/{city} 会重挂页面并重置好友对战视图
    setSelectedCity(nextCity);
    setCreateCity(nextCity);
    setSelectedLineId(getCityData(nextCity)?.lines[0]?.id ?? "");
  };

  const copyInvitation = async () => {
    if (!roomCode || !roomConfig) return;
    try {
      await copyText(
        buildPkInviteText(
          window.location.origin,
          roomConfig.city,
          roomCode
        )
      );
      showNotice(
        "copy-success",
        "success",
        "邀请已复制",
        "现在可以直接粘贴发送给朋友"
      );
    } catch {
      showNotice(
        "copy-error",
        "error",
        "复制失败",
        "请手动记下配对码后发送给朋友"
      );
    }
  };

  const createRoom = (event: FormEvent) => {
    event.preventDefault();
    if (!nicknameValid || !selectedLineId) {
      setConnectionError("请输入 2–12 个字符的昵称并选择线路");
      return;
    }
    rememberNickname();
    connectAndSend({
      type: "create_room",
      nickname: normalizedNickname,
      config: {
        city: createCity,
        lineId: selectedLineId,
        inputMethod: createInputMethod,
        shuangpinScheme: pkShuangpinScheme,
        durationSeconds: PK_DURATION_SECONDS,
      },
    });
  };

  const joinRoom = (event: FormEvent) => {
    event.preventDefault();
    if (!nicknameValid || joinCode.length !== 6) {
      setConnectionError("请输入 2–12 个字符的昵称和 6 位配对码");
      return;
    }
    rememberNickname();
    connectAndSend({
      type: "join_room",
      nickname: normalizedNickname,
      roomCode: joinCode,
    });
  };

  const startQuickMatch = () => {
    if (!nicknameValid) {
      setConnectionError("请输入 2–12 个字符的昵称");
      return;
    }
    rememberNickname();
    clearQueueElapsed();
    setQueuedPlayers(0);
    connectAndSend({
      type: "join_queue",
      nickname: normalizedNickname,
      inputMethod: "quanpin",
    });
  };

  const rejoinQueue = () => {
    setConnectionError("");
    setNotice(null);
    const message: PkClientMessage = {
      type: "join_queue",
      nickname: normalizedNickname,
      inputMethod: "quanpin",
    };
    if (sendPkMessage(socketRef.current, message)) {
      setPhase("queueing");
      return;
    }
    connectAndSend(message);
  };

  const cancelQueue = () => {
    sendPkMessage(socketRef.current, { type: "cancel_queue" });
    closeSocket(false);
    clearQueueElapsed();
    setQueuedPlayers(0);
    setPhase("menu");
  };

  const cancelQueueToFriends = () => {
    sendPkMessage(socketRef.current, { type: "cancel_queue" });
    closeSocket(false);
    clearQueueElapsed();
    setQueuedPlayers(0);
    setMenuView("friends");
    setPhase("menu");
  };

  const exitQueueToFriends = () => {
    closeSocket(false);
    clearQueueElapsed();
    setQueuedPlayers(0);
    setMenuView("friends");
    setPhase("menu");
  };

  const markReady = () => {
    sendPkMessage(socketRef.current, { type: "ready" });
  };

  const resetLobby = useCallback(() => {
    clearCountdownTimers();
    closeSocket(true);
    setPhase("menu");
    setMenuView("entry");
    setRole(undefined);
    setRoomCode("");
    setRoomConfig(undefined);
    setPeerNickname("");
    setHostReady(false);
    setGuestReady(false);
    setCountdown(3);
    setGameStartKey(undefined);
    setPeerProgress(undefined);
    setLocalFinished(false);
    setMatchResult(undefined);
    setConnectionError("");
    setNotice(null);
    clearRoomExpiry();
    clearQueueElapsed();
    clearReadyCountdown();
    setQueuedPlayers(0);
  }, [
    clearCountdownTimers,
    clearQueueElapsed,
    clearReadyCountdown,
    clearRoomExpiry,
    closeSocket,
  ]);

  const sendProgress = useCallback((progress: PkProgress) => {
    sendPkMessage(socketRef.current, { type: "progress", ...progress });
  }, []);

  const finishMatch = useCallback((result: PkFinalResult) => {
    setLocalFinished(true);
    sendPkMessage(socketRef.current, { type: "finish", ...result });
  }, []);

  const activeLine = roomConfig
    ? getLineData(roomConfig.city, roomConfig.lineId)
    : undefined;
  const activeCityName = getCityData(activeCity)?.city ?? activeCity;
  const ownReady = role === "host" ? hostReady : guestReady;
  const peerReady = role === "host" ? guestReady : hostReady;
  const roomInputLabel =
    roomConfig?.inputMethod === "hanzi"
      ? "汉字"
      : roomConfig?.inputMethod === "shuangpin"
        ? schemeNames[roomConfig.shuangpinScheme]
        : roomConfig
          ? INPUT_METHOD_LABELS[roomConfig.inputMethod]
          : "全拼";
  const showRoomExpiry =
    phase === "waiting" &&
    role === "host" &&
    roomExpiresInSeconds !== undefined;

  const resultView = useMemo<PkResultView | undefined>(() => {
    if (!localFinished) return undefined;
    if (!matchResult || !role) {
      return {
        status: "waiting",
        opponentNickname: peerNickname || "对手",
      };
    }
    const opponentRole: PkRole = role === "host" ? "guest" : "host";
    return {
      status: "complete",
      outcome:
        matchResult.winner === "draw"
          ? "draw"
          : matchResult.winner === role
            ? "win"
            : "lose",
      opponentNickname: peerNickname || "对手",
      opponentResult: matchResult.results[opponentRole],
    };
  }, [localFinished, matchResult, peerNickname, role]);
  const inviteCopied = notice?.kind === "copy-success";
  const noticeToast = notice ? (
    <div
      key={notice.id}
      className={`pk-toast is-${notice.tone}`}
      role={notice.tone === "error" ? "alert" : "status"}
      aria-live={notice.tone === "error" ? "assertive" : "polite"}
      aria-atomic="true"
    >
      <span className="pk-toast-icon" aria-hidden="true">
        {notice.tone === "success"
          ? "✓"
          : notice.tone === "error"
            ? "!"
            : "i"}
      </span>
      <span className="pk-toast-copy">
        <strong>{notice.title}</strong>
        <small>{notice.detail}</small>
      </span>
    </div>
  ) : null;
  const nicknameRow = (
    <section className="pk-lobby-card pk-profile-row">
      <label htmlFor="pk-nickname">你的昵称</label>
      <input
        id="pk-nickname"
        ref={nicknameInputRef}
        value={nickname}
        onChange={(event) => {
          setNickname(event.target.value);
          setConnectionError("");
        }}
        maxLength={12}
        placeholder="2–12 个字符"
        autoComplete="nickname"
      />
      <span>
        当前输入：
        {createInputMethod === "hanzi"
          ? "汉字"
          : createInputMethod === "shuangpin"
            ? schemeNames[pkShuangpinScheme]
            : INPUT_METHOD_LABELS[createInputMethod]}
      </span>
    </section>
  );

  if (!mounted) return null;
  if (!cityData) {
    return (
      <main className="pk-lobby-page">
        <div className="pk-lobby-card">
          <h1>这座城市暂不支持联机</h1>
          <button type="button" className="pk-primary-btn" onClick={() => router.push("/")}>
            返回首页
          </button>
        </div>
      </main>
    );
  }

  if (gameStartKey && activeLine) {
    return (
      <>
        <TypingGame
          key={gameStartKey}
          stations={activeLine.stations}
          lineColor={activeLine.color}
          lineName={activeLine.name}
          lineId={activeLine.id}
          cityPinyin={activeCity}
          mapScene={mapScene}
          timeLimit={roomConfig?.durationSeconds}
          inputMethodOverride={roomConfig?.inputMethod}
          shuangpinSchemeOverride={roomConfig?.shuangpinScheme}
          autoStartKey={gameStartKey}
          pkOpponent={{
            nickname: peerNickname || "对手",
            progress: peerProgress,
          }}
          pkResult={resultView}
          onPkProgress={sendProgress}
          onComplete={(stats) => finishMatch(stats)}
          onRetry={resetLobby}
          onExit={() => {
            closeSocket(true);
            router.push("/");
          }}
        />
        {noticeToast}
      </>
    );
  }

  if (phase === "countdown") {
    return (
      <main className="pk-countdown-page">
        <div className="pk-countdown-card">
          <span>双方已就绪</span>
          <strong>{countdown || "GO"}</strong>
          <p>{activeLine?.name} · 60 秒速度对决</p>
        </div>
      </main>
    );
  }

  return (
    <main className="pk-lobby-page">
      <div className="pk-lobby-shell">
        <header className="pk-lobby-header">
          <button
            type="button"
            className="pk-back-btn"
            onClick={() => router.push("/")}
          >
            ← 返回首页
          </button>
          <div>
            <span className="pk-eyebrow">BETA · 1 对 1</span>
            <h1>联机模式</h1>
            <p>同线路、同输入方式、60 秒同步开跑</p>
          </div>
          <span className="pk-city-chip">{cityData.city}</span>
        </header>

        {connectionError && phase !== "error" ? (
          <div className="pk-alert" role="alert">
            {connectionError}
          </div>
        ) : null}

        {phase === "connecting" ? (
          <section className="pk-lobby-card pk-status-card">
            <span className="pk-pulse" aria-hidden="true" />
            <h2>正在连接联机服务</h2>
            <p>通常只需要一两秒</p>
          </section>
        ) : phase === "error" ? (
          <section className="pk-lobby-card pk-status-card">
            <span className="pk-status-icon">!</span>
            <h2>本次配对已结束</h2>
            <p>{connectionError}</p>
            <button type="button" className="pk-primary-btn" onClick={resetLobby}>
              重新配对
            </button>
          </section>
        ) : phase === "waiting" || phase === "ready" ? (
          <section className="pk-lobby-card pk-room-card">
            <div className="pk-room-heading">
              <div className="pk-room-config">
                <b>{activeLine?.name}</b>
                <span aria-hidden="true">·</span>
                <span>{roomInputLabel}</span>
                <span aria-hidden="true">·</span>
                <span>60 秒</span>
              </div>
              <span className="pk-room-label">房间配对码</span>
              <button
                type="button"
                className="pk-room-code"
                onClick={copyInvitation}
                title="复制邀请链接和配对码"
                aria-label={`复制邀请链接和配对码 ${roomCode}`}
              >
                {roomCode}
                <span className="pk-room-code-hint">
                  点击配对码即可复制完整邀请
                </span>
              </button>
              <div
                className={`pk-room-tools${showRoomExpiry ? "" : " is-single"}`}
              >
                <button
                  type="button"
                  className={`pk-copy-invite-btn${inviteCopied ? " is-copied" : ""}`}
                  onClick={copyInvitation}
                  aria-label="复制邀请链接和配对码"
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    width="16"
                    height="16"
                    fill="none"
                  >
                    <rect x="8" y="8" width="11" height="11" rx="2" />
                    <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
                  </svg>
                  {inviteCopied
                    ? "已复制，可直接发送"
                    : "复制邀请链接和配对码"}
                </button>
                {showRoomExpiry ? (
                  <div
                    className={`pk-room-expiry${
                      roomExpiresInSeconds <= 60 ? " is-urgent" : ""
                    }`}
                    role="timer"
                    aria-live="off"
                    aria-label={`配对码将在 ${formatRoomExpiry(
                      roomExpiresInSeconds
                    )} 后过期`}
                  >
                    <span>配对码将在</span>
                    <strong>
                      {formatRoomExpiry(roomExpiresInSeconds)}
                    </strong>
                    <span>后过期</span>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="pk-player-list">
              <div className={`pk-player-row ${hostReady ? "is-ready" : ""}`}>
                <span className="pk-player-role">房主</span>
                <strong>
                  {role === "host" ? normalizedNickname : peerNickname}
                </strong>
                <span>{hostReady ? "已准备" : "等待准备"}</span>
              </div>
              <div className={`pk-player-row ${guestReady ? "is-ready" : ""}`}>
                <span className="pk-player-role">玩家 2</span>
                <strong>
                  {role === "guest"
                    ? normalizedNickname
                    : peerNickname || "等待输入配对码加入…"}
                </strong>
                <span>
                  {peerNickname
                    ? guestReady
                      ? "已准备"
                      : "等待准备"
                    : "尚未加入"}
                </span>
              </div>
            </div>

            <button
              type="button"
              className="pk-primary-btn"
              disabled={ownReady}
              onClick={markReady}
            >
              {ownReady
                ? peerReady
                  ? "即将开始…"
                  : "已准备，等待对手"
                : "我准备好了"}
            </button>
            <p className="pk-room-tip">
              发给朋友后，对方点链接即可带入配对码。
            </p>
          </section>
        ) : phase === "queueing" ? (
          <section className="pk-lobby-card pk-status-card">
            <span className="pk-pulse" aria-hidden="true" />
            <h2>正在寻找对手</h2>
            <div
              className="pk-queue-elapsed"
              role="timer"
              aria-live="off"
              aria-label={`已等待 ${formatWaitTime(queueElapsedSeconds)}`}
            >
              <span>已等待</span>
              <strong>{formatWaitTime(queueElapsedSeconds)}</strong>
            </div>
            <div className="pk-queue-meta">
              <span>匹配范围：全部城市 · 随机线路 · 全拼</span>
              <span>
                当前 <strong>{queuedPlayers}</strong> 人等待
              </span>
            </div>
            <button
              type="button"
              className="pk-secondary-btn"
              onClick={cancelQueue}
            >
              取消匹配
            </button>
            {queueElapsedSeconds >= QUEUE_HINT_SECONDS ? (
              <button
                type="button"
                className="pk-use-other-code"
                onClick={cancelQueueToFriends}
              >
                暂时没有对手，也可以邀请好友对战
              </button>
            ) : null}
          </section>
        ) : phase === "queue_timeout" ? (
          <section className="pk-lobby-card pk-status-card">
            <span className="pk-status-icon" aria-hidden="true">
              !
            </span>
            <h2>暂时没有找到对手</h2>
            <p>
              已等待 {formatWaitTime(queueElapsedSeconds)}
              ，可以继续排队，或邀请好友对战。
            </p>
            <div className="pk-status-actions">
              <button
                type="button"
                className="pk-primary-btn"
                onClick={rejoinQueue}
              >
                继续等待
              </button>
              <button
                type="button"
                className="pk-secondary-btn"
                onClick={exitQueueToFriends}
              >
                好友对战
              </button>
            </div>
          </section>
        ) : phase === "matched" ? (
          <section className="pk-lobby-card pk-status-card pk-match-card">
            <h2>匹配成功</h2>
            <div className="pk-room-config">
              <b>{activeCityName}</b>
              <span aria-hidden="true">·</span>
              <b>{activeLine?.name ?? "未知线路"}</b>
              <span aria-hidden="true">·</span>
              <span>全拼</span>
              <span aria-hidden="true">·</span>
              <span>60 秒</span>
            </div>
            <div className="pk-player-list">
              <div className={`pk-player-row ${ownReady ? "is-ready" : ""}`}>
                <span className="pk-player-role">你</span>
                <strong>{normalizedNickname}</strong>
                <span>{ownReady ? "已准备" : "等待准备"}</span>
              </div>
              <div className={`pk-player-row ${peerReady ? "is-ready" : ""}`}>
                <span className="pk-player-role">对手</span>
                <strong>{peerNickname}</strong>
                <span>{peerReady ? "已准备" : "等待准备"}</span>
              </div>
            </div>
            <div className="pk-status-actions">
              {readyExpiresInSeconds !== undefined ? (
                <div
                  className={`pk-room-expiry${
                    readyExpiresInSeconds <= 5 ? " is-urgent" : ""
                  }`}
                  role="timer"
                  aria-live="off"
                  aria-label={`请在 ${formatWaitTime(
                    readyExpiresInSeconds
                  )} 内准备`}
                >
                  <span>请在</span>
                  <strong>{formatWaitTime(readyExpiresInSeconds)}</strong>
                  <span>内准备</span>
                </div>
              ) : null}
              <button
                type="button"
                className="pk-primary-btn"
                disabled={ownReady}
                onClick={markReady}
              >
                {ownReady
                  ? peerReady
                    ? "即将开始…"
                    : "已准备，等待对手"
                  : "我准备好了"}
              </button>
              <button
                type="button"
                className="pk-use-other-code"
                onClick={resetLobby}
              >
                退出
              </button>
            </div>
          </section>
        ) : menuView === "entry" && !isInviteEntry ? (
          <>
            {nicknameRow}
            <div className="pk-choice-grid">
              <div className="pk-lobby-card">
                <span className="pk-card-number">01</span>
                <h2>快速匹配</h2>
                <p>随机城市 · 随机线路 · 全拼</p>
                <button
                  type="button"
                  className="pk-primary-btn"
                  onClick={startQuickMatch}
                >
                  开始匹配
                </button>
              </div>
              <div className="pk-lobby-card">
                <span className="pk-card-number">02</span>
                <h2>好友对战</h2>
                <p>创建邀请或输入朋友的配对码</p>
                <button
                  type="button"
                  className="pk-secondary-btn"
                  onClick={() => setMenuView("friends")}
                >
                  进入好友对战
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            {nicknameRow}
            {!isInviteEntry ? (
              <button
                type="button"
                className="pk-menu-back"
                onClick={() => setMenuView("entry")}
              >
                ← 返回对战方式
              </button>
            ) : null}
            <div
              className={`pk-choice-grid${isInviteEntry ? " is-invite-entry" : ""}`}
            >
              {!isInviteEntry ? (
                <form className="pk-lobby-card" onSubmit={createRoom}>
                <span className="pk-card-number">01</span>
                <h2>创建房间</h2>
                <p>选一条线路，生成 6 位配对码发给朋友。</p>
                <div className="pk-route-fields">
                  <label className="pk-route-field" htmlFor="pk-city">
                    <span>比赛城市</span>
                    <select
                      id="pk-city"
                      value={createCity}
                      onChange={(event) => changeCity(event.target.value)}
                    >
                      {CITY_ORDER.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="pk-route-field" htmlFor="pk-line">
                    <span>比赛线路</span>
                    <select
                      id="pk-line"
                      value={selectedLineId}
                      onChange={(event) =>
                        setSelectedLineId(event.target.value)
                      }
                    >
                      {(createCityData?.lines ?? []).map((line) => (
                        <option key={line.id} value={line.id}>
                          {line.name} · {line.stations.length} 站
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <button type="submit" className="pk-primary-btn">
                  创建配对码
                </button>
                </form>
              ) : null}

              <form
                className={`pk-lobby-card${isInviteEntry ? " pk-invite-card" : ""}`}
                onSubmit={joinRoom}
              >
                <span className={isInviteEntry ? "pk-invite-badge" : "pk-card-number"}>
                  {isInviteEntry ? "好友邀请" : "02"}
                </span>
                <h2>加入房间</h2>
                <p>
                  {isInviteEntry
                    ? "配对码已自动填好，输入昵称即可加入；比赛城市和线路会在加入后同步。"
                    : "输入朋友发来的配对码，规则会自动同步。"}
                </p>
                <label htmlFor="pk-code">
                  {isInviteEntry ? "已带入配对码" : "6 位配对码"}
                </label>
                <input
                  id="pk-code"
                  className="pk-code-input"
                  value={joinCode}
                  onChange={(event) =>
                    setJoinCode(normalizePkRoomCode(event.target.value))
                  }
                  placeholder="ABC234"
                  maxLength={6}
                  autoCapitalize="characters"
                  autoComplete="off"
                  readOnly={isInviteEntry}
                />
                <button
                  ref={joinSubmitRef}
                  type="submit"
                  className="pk-secondary-btn"
                >
                  加入对局
                </button>
                {isInviteEntry ? (
                  <button
                    type="button"
                    className="pk-use-other-code"
                    onClick={() => {
                      setIsInviteEntry(false);
                      setMenuView("friends");
                      inviteFocusedRef.current = false;
                      router.replace(`/pk/${city}`, { scroll: false });
                    }}
                  >
                    改用其他配对码
                  </button>
                ) : null}
              </form>
            </div>

          </>
        )}
      </div>
      {noticeToast}
    </main>
  );
}
