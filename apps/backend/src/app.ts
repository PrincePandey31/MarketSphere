import agentRoutes from "./modules/agent/routes.js";
import fulfillmentRoutes, { webhookRoutes as sandboxWebhookRoutes } from "./modules/fulfillment/routes.js";
import discoveryRoutes from "./modules/discovery/routes.js";
import commerceRoutes from "./modules/commerce/routes.js";
import inventoryRoutes from "./modules/inventory/routes.js";
import catalogRoutes from "./modules/catalog/routes.js";
import authRoutes from "./modules/security/auth.js";
import securityRoutes from "./modules/security/routes.js";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { pinoHttp } from "pino-http";
import { randomUUID } from "node:crypto";
import { env } from "./config/env.js";
import { prisma } from "./config/database.js";
import { redis } from "./config/redis.js";

export const app = express();
if (process.env.MARKETSPHERE_TRUST_PROXY === "1") app.set("trust proxy", 1);

app.disable("x-powered-by");

app.use(pinoHttp({
  genReqId: () => randomUUID(),
  redact: ["req.headers.authorization", "req.headers.cookie"]
}));

app.use(helmet());

app.use(cors({
  origin: env.FRONTEND_URL,
  credentials: true
}));

app.use("/api/v1/webhooks", sandboxWebhookRoutes);
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

app.get("/", (_req, res) => {
  res.json({
    name: "MarketSphere API",
    version: "0.1.0",
    status: "running"
  });
});

app.get("/health", (_req, res) => {
  res.json({
    status: "healthy",
    service: "marketsphere-api"
  });
});

app.get("/ready", async (_req, res) => {
  const results = await Promise.allSettled([
    prisma.$queryRaw`SELECT 1`,
    redis.ping()
  ]);

  const database = results[0].status === "fulfilled";
  const cache = results[1].status === "fulfilled";
  const ready = database && cache;

  res.status(ready ? 200 : 503).json({
    status: ready ? "ready" : "unavailable",
    database: database ? "connected" : "unavailable",
    redis: cache ? "connected" : "unavailable"
  });
});

app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/security", securityRoutes);

app.use("/api/v1/catalog", catalogRoutes);

app.use("/api/v1/inventory", inventoryRoutes);

app.use("/api/v1/commerce", commerceRoutes);

app.use("/api/v1/discovery", discoveryRoutes);

app.use("/api/v1/fulfillment", fulfillmentRoutes);

app.use("/api/v1/agent", agentRoutes);

app.use((_req, res) => {
  res.status(404).json({
    success: false,
    error: "Route not found"
  });
});

app.use((
  error: unknown,
  req: express.Request,
  res: express.Response,
  _next: express.NextFunction
) => {
  req.log.error({
    errorType: error instanceof Error ? error.name : "Unknown"
  }, "Request failed");

  const status = error instanceof SyntaxError ? 400 : 500;

  res.status(status).json({
    success: false,
    error: status === 400 ? "Invalid request" : "Internal server error"
  });
});

