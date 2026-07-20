import { upgradeWebSocket } from "@hono/node-server";
import { createHmac } from "node:crypto";
import { Hono } from "hono";
import { PK_API_BASE } from "../../src/lib/pk-types";
import { PkRoomManager } from "./room-manager";
import type { PkUsageStore } from "./usage-store";

export const DEFAULT_PK_ALLOWED_ORIGINS = [
  "http://localhost:3000",
  "http://localhost:3001",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3001",
  "https://typing.lemonation.cloud",
];

export interface CreatePkAppOptions {
  roomManager: PkRoomManager;
  allowedOrigins?: string[];
  ipHashSecret?: string;
  usageStore?: PkUsageStore;
}

export function createPkApp(options: CreatePkAppOptions) {
  const allowedOrigins = new Set(
    options.allowedOrigins?.length
      ? options.allowedOrigins
      : DEFAULT_PK_ALLOWED_ORIGINS
  );
  const ipHashSecret = options.ipHashSecret ?? "subway-typing-local-dev";
  const app = new Hono();

  app.get(`${PK_API_BASE}/health`, (c) => {
    c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
    return c.json(options.roomManager.stats());
  });

  app.get(`${PK_API_BASE}/stats`, (c) => {
    c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
    return c.json(
      options.usageStore?.snapshot(options.roomManager.stats()) ?? {
        status: "unavailable",
      }
    );
  });

  app.use(`${PK_API_BASE}/ws`, async (c, next) => {
    const origin = c.req.header("origin");
    if (!origin || !allowedOrigins.has(origin)) {
      return c.json(
        {
          error: {
            code: "origin_not_allowed",
            message: "不允许从这个来源连接联机服务",
          },
        },
        403
      );
    }
    await next();
  });

  app.get(
    `${PK_API_BASE}/ws`,
    upgradeWebSocket(
      (c) => {
        const rawIp =
          c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
          c.req.header("x-real-ip") ||
          "local";
        const ipKey = createHmac("sha256", ipHashSecret)
          .update(rawIp)
          .digest("hex")
          .slice(0, 24);
        return {
          onOpen(_event, ws) {
            options.roomManager.connect(ws, ipKey);
          },
          onMessage(event, ws) {
            options.roomManager.receive(ws, event.data);
          },
          onClose(_event, ws) {
            options.roomManager.disconnect(ws);
          },
          onError(_event, ws) {
            options.roomManager.disconnect(ws);
          },
        };
      },
      {
        onError(error) {
          console.error("PK WebSocket error", error);
        },
      }
    )
  );

  return app;
}
