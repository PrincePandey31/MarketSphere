import "dotenv/config";
import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import request from "supertest";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { app } from "../src/app.js";
import { prisma } from "../src/config/database.js";
import { canReadDocument, type Actor } from "../src/modules/security/policy.js";

const password = "Fixture-password-2026";
const suffix = randomUUID();
const customerEmail = `customer-${suffix}@example.invalid`;
const sellerEmail = `seller-${suffix}@example.invalid`;
const ids: string[] = [];
const products: string[] = [];
const sellers: string[] = [];
let categoryId: string | undefined;
let customerToken = "";
let refreshToken = "";
let sellerToken = "";
let ownProduct = "";
let otherProduct = "";
let customerId = "";
let orderId = "";
let otherOrderId = "";
const auth = "/api/v1/auth";
const security = "/api/v1/security";
const bearer = (token: string) => `Bearer ${token}`;

beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.pathname !== "/marketsphere_db" || url.port !== (process.env.MARKETSPHERE_ISOLATED_TEST === "1" ? "55443" : "5443")) throw new Error("Security tests require the local MarketSphere development database");
  const hash = await bcrypt.hash(password, 12);
  const makeUser = async (email: string, role: "CUSTOMER" | "SELLER") => {
    const user = await prisma.user.create({ data: { email, name: "Security fixture", passwordHash: hash, role } });
    ids.push(user.id);
    return user;
  };
  const sellerUser = await makeUser(sellerEmail, "SELLER");
  const otherSeller = await makeUser(`seller2-${suffix}@example.invalid`, "SELLER");
  const otherCustomer = await makeUser(`customer2-${suffix}@example.invalid`, "CUSTOMER");
  const cat = await prisma.category.create({ data: { name: "Fixture", slug: suffix } });
  categoryId = cat.id;
  for (const [i, user] of [sellerUser, otherSeller].entries()) {
    const seller = await prisma.seller.create({ data: { userId: user.id, storeName: "Fixture", slug: `${suffix}-${i}`, status: "APPROVED" } });
    sellers.push(seller.id);
    const product = await prisma.product.create({ data: { sellerId: seller.id, categoryId: cat.id, name: "Fixture", slug: suffix, description: "Fixture" } });
    products.push(product.id);
  }
  [ownProduct, otherProduct] = products;
  const order = await prisma.order.create({ data: { customerId: otherCustomer.id, subtotalMinor: 100, totalMinor: 100, shippingAddress: {}, idempotencyKey: suffix } });
  otherOrderId = order.id;
  const signedIn = await request(app).post(`${auth}/login`).send({ email: sellerEmail, password });
  expect(signedIn.status).toBe(200);
  sellerToken = signedIn.body.data.accessToken;
}, 30000);

afterAll(async () => {
  try {
    if (orderId || otherOrderId) await prisma.order.deleteMany({ where: { id: { in: [orderId, otherOrderId].filter(Boolean) } } });
    if (products.length) await prisma.product.deleteMany({ where: { id: { in: products } } });
    if (sellers.length) await prisma.seller.deleteMany({ where: { id: { in: sellers } } });
    if (categoryId) await prisma.category.deleteMany({ where: { id: categoryId } });
    if (ids.length) await prisma.user.deleteMany({ where: { id: { in: ids } } });
  } finally { await prisma.$disconnect(); }
}, 20000);

describe("Marketplace authentication and access control", () => {
  it("rejects self-assigned admin privileges", async () => {
    const res = await request(app).post(`${auth}/register`).send({ name: "Fixture", email: customerEmail, password, role: "ADMIN" });
    expect(res.status).toBe(400);
  });
  it("registers customers without exposing password hashes", async () => {
    const res = await request(app).post(`${auth}/register`).send({ name: "Fixture", email: customerEmail, password });
    expect(res.status).toBe(201);
    customerId = res.body.data.user.id;
    ids.push(customerId);
    expect(res.body.data.user.role).toBe("CUSTOMER");
    expect(res.body.data.user.passwordHash).toBeUndefined();
    const order = await prisma.order.create({ data: { customerId, subtotalMinor: 100, totalMinor: 100, shippingAddress: {}, idempotencyKey: suffix } });
    orderId = order.id;
  }, 20000);
  it("rejects an incorrect password", async () => {
    const res = await request(app).post(`${auth}/login`).send({ email: customerEmail, password: "incorrect-password" });
    expect(res.status).toBe(401);
  }, 20000);
  it("authenticates valid credentials", async () => {
    const res = await request(app).post(`${auth}/login`).send({ email: customerEmail, password });
    expect(res.status).toBe(200);
    customerToken = res.body.data.accessToken;
    refreshToken = res.body.data.refreshToken;
    expect(refreshToken).toMatch(/^[a-f0-9]{64}$/);
    const me = await request(app).get(`${auth}/me`).set("Authorization", bearer(customerToken));
    expect(me.status).toBe(200);
    expect(me.body.data.id).toBe(customerId);
  }, 20000);
  it("rejects missing and forged access tokens", async () => {
    expect((await request(app).get(`${auth}/me`)).status).toBe(401);
    expect((await request(app).get(`${auth}/me`).set("Authorization", bearer("forged"))).status).toBe(401);
  });
  it("prevents customers from accessing administrator data", async () => {
    expect((await request(app).get(`${security}/admin/summary`).set("Authorization", bearer(customerToken))).status).toBe(403);
  });
  it("isolates seller products", async () => {
    expect((await request(app).get(`${security}/seller/products/${ownProduct}`).set("Authorization", bearer(sellerToken))).status).toBe(200);
    expect((await request(app).get(`${security}/seller/products/${otherProduct}`).set("Authorization", bearer(sellerToken))).status).toBe(404);
  });
  it("isolates customer orders", async () => {
    expect((await request(app).get(`${security}/customer/orders/${orderId}`).set("Authorization", bearer(customerToken))).status).toBe(200);
    expect((await request(app).get(`${security}/customer/orders/${otherOrderId}`).set("Authorization", bearer(customerToken))).status).toBe(404);
  });
  it("allows only one concurrent refresh and rejects reuse", async () => {
    const old = refreshToken;
    const results = await Promise.all([1, 2].map(() => request(app).post(`${auth}/refresh`).send({ refreshToken: old })));
    expect(results.map(r => r.status).sort()).toEqual([200, 401]);
    const winner = results.find(r => r.status === 200)!;
    customerToken = winner.body.data.accessToken;
    refreshToken = winner.body.data.refreshToken;
    expect((await request(app).post(`${auth}/refresh`).send({ refreshToken: old })).status).toBe(401);
  });
  it("revokes the session and refresh token on logout", async () => {
    expect((await request(app).post(`${auth}/logout`).set("Authorization", bearer(customerToken))).status).toBe(204);
    expect((await request(app).get(`${auth}/me`).set("Authorization", bearer(customerToken))).status).toBe(401);
    expect((await request(app).post(`${auth}/refresh`).send({ refreshToken })).status).toBe(401);
  });
  it("denies AI cross-seller, revoked and expired documents", () => {
    const actor: Actor = { id: "user", role: "SELLER", sellerId: "seller-a", sessionId: "session" };
    const doc = { scope: "SELLER" as const, sellerId: "seller-a", allowedRoles: ["SELLER" as const], revokedAt: null, retentionUntil: null };
    expect(canReadDocument(actor, doc)).toBe(true);
    expect(canReadDocument(actor, { ...doc, sellerId: "seller-b" })).toBe(false);
    expect(canReadDocument(actor, { ...doc, revokedAt: new Date() })).toBe(false);
    expect(canReadDocument(actor, { ...doc, retentionUntil: new Date(0) })).toBe(false);
    expect(canReadDocument(actor, { ...doc, allowedRoles: ["ADMIN"] })).toBe(false);
  });
});
