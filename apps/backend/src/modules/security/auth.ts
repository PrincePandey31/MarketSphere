import "dotenv/config";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { Router, type Request, type Response, type NextFunction, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { prisma } from "../../config/database.js";
import type { Actor, Role } from "./policy.js";

const secret = z.string().min(32).refine(v => !v.startsWith("replace_with_")).parse(process.env.AUTH_ACCESS_SECRET);
const issuer = "marketsphere";
const audience = "marketsphere-api";
const sessionLifetime = 7 * 24 * 60 * 60 * 1000;
const password = z.string().min(12).max(72).refine(v => Buffer.byteLength(v, "utf8") <= 72);
const email = z.string().trim().email().max(254).transform(v => v.toLowerCase());
const registration = z.object({ email, password, name: z.string().trim().min(2).max(100) }).strict();
const login = z.object({ email, password }).strict();
const refresh = z.object({ refreshToken: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const newToken = () => randomBytes(32).toString("hex");
const safeUser = { id: true, email: true, name: true, role: true } as const;

export const wrap = (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => { void fn(req, res, next).catch(next); };
export const fail = (res: Response, status: number, error: string) => res.status(status).json({ success: false, error });
export const getActor = (res: Response): Actor => res.locals.actor as Actor;

function accessToken(userId: string, sessionId: string) {
  return jwt.sign({ sid: sessionId }, secret, { algorithm: "HS256", subject: userId, issuer, audience, expiresIn: "10m" });
}

export const authenticate = wrap(async (req, res, next) => {
  const match = /^Bearer ([^ ]+)$/.exec(req.get("authorization") ?? "");
  if (!match) return fail(res, 401, "Authentication required");
  let claims: jwt.JwtPayload | string;
  try {
    claims = jwt.verify(match[1], secret, { algorithms: ["HS256"], issuer, audience });
  } catch { return fail(res, 401, "Invalid or expired access token"); }
  if (typeof claims === "string" || typeof claims.sub !== "string" || typeof claims.sid !== "string") return fail(res, 401, "Invalid access token");
  const session = await prisma.authSession.findFirst({
    where: { id: claims.sid, userId: claims.sub, revokedAt: null, expiresAt: { gt: new Date() }, user: { active: true } },
    select: { id: true, user: { select: { id: true, role: true, seller: { select: { id: true, status: true } } } } }
  });
  if (!session) return fail(res, 401, "Session is no longer active");
  res.locals.actor = { id: session.user.id, role: session.user.role, sellerId: session.user.seller?.status === "APPROVED" ? session.user.seller.id : null, sessionId: session.id } satisfies Actor;
  next();
});

export function allowRoles(...roles: Role[]): RequestHandler {
  return (_req, res, next) => {
    const actor = res.locals.actor as Actor | undefined;
    if (!actor) { fail(res, 401, "Authentication required"); return; }
    if (!roles.includes(actor.role)) { fail(res, 403, "Forbidden"); return; }
    next();
  };
}

async function startSession(userId: string) {
  const token = newToken();
  const session = await prisma.authSession.create({ data: { userId, tokenHash: digest(token), expiresAt: new Date(Date.now() + sessionLifetime) } });
  return { accessToken: accessToken(userId, session.id), refreshToken: token, expiresIn: 600 };
}

const router = Router();
router.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
const loginLimit = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: "draft-7", legacyHeaders: false, handler: (_req, res) => { fail(res, 429, "Too many authentication attempts"); } });
const refreshLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: (_req, res) => { fail(res, 429, "Too many refresh attempts"); } });

router.post("/register", loginLimit, wrap(async (req, res) => {
  const parsed = registration.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, "Invalid registration details");
  const { email, name, password } = parsed.data;
  try {
    const user = await prisma.user.create({ data: { email, name, passwordHash: await bcrypt.hash(password, 12), role: "CUSTOMER" }, select: safeUser });
    return res.status(201).json({ success: true, data: { user } });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") return fail(res, 409, "Registration could not be completed");
    throw error;
  }
}));

router.post("/login", loginLimit, wrap(async (req, res) => {
  const parsed = login.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, "Invalid login details");
  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  const valid = user ? await bcrypt.compare(parsed.data.password, user.passwordHash) : (await bcrypt.hash(parsed.data.password, 12), false);
  if (!user || !user.active || !valid) return fail(res, 401, "Invalid credentials");
  const tokens = await startSession(user.id);
  return res.json({ success: true, data: { user: { id: user.id, email: user.email, name: user.name, role: user.role }, ...tokens } });
}));

router.post("/refresh", refreshLimit, wrap(async (req, res) => {
  const parsed = refresh.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, "Invalid refresh request");
  const oldHash = digest(parsed.data.refreshToken);
  const token = newToken();
  const now = new Date();
  const result = await prisma.$transaction(async tx => {
    const session = await tx.authSession.findFirst({ where: { tokenHash: oldHash, revokedAt: null, expiresAt: { gt: now }, user: { active: true } } });
    if (!session) return null;
    const updated = await tx.authSession.updateMany({ where: { id: session.id, tokenHash: oldHash, revokedAt: null, expiresAt: { gt: now } }, data: { tokenHash: digest(token) } });
    return updated.count === 1 ? session : null;
  });
  if (!result) return fail(res, 401, "Invalid or expired refresh token");
  return res.json({ success: true, data: { accessToken: accessToken(result.userId, result.id), refreshToken: token, expiresIn: 600 } });
}));

router.post("/logout", authenticate, wrap(async (_req, res) => {
  const actor = getActor(res);
  await prisma.authSession.updateMany({ where: { id: actor.sessionId, userId: actor.id, revokedAt: null }, data: { revokedAt: new Date() } });
  return res.status(204).end();
}));

router.get("/me", authenticate, wrap(async (_req, res) => {
  const actor = getActor(res);
  const user = await prisma.user.findUnique({ where: { id: actor.id }, select: safeUser });
  return res.json({ success: true, data: { ...user, sellerId: actor.sellerId } });
}));

export default router;
