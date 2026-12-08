import "dotenv/config";
import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import request from "supertest";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { app } from "../src/app.js";
import { prisma } from "../src/config/database.js";

const base = "/api/v1/catalog";
const suffix = randomUUID();
const password = "Catalog-fixture-2026";
const users: string[] = [];
let customerToken = "", adminToken = "", otherToken = "", sellerId = "", categoryId = "", productId = "", skuId = "";
const bearer = (token: string) => `Bearer ${token}`;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1"].includes(url.hostname) || url.port !== (process.env.MARKETSPHERE_ISOLATED_TEST === "1" ? "55443" : "5443") || url.pathname !== "/marketsphere_db") throw new Error("Local development database only");
  const hash = await bcrypt.hash(password, 12);
  for (const role of ["CUSTOMER", "ADMIN", "SELLER"] as const) {
    const email = `${role.toLowerCase()}-${suffix}@example.invalid`;
    const user = await prisma.user.create({ data: { name: "Catalog fixture", email, passwordHash: hash, role } });
    users.push(user.id);
    if (role === "SELLER") await prisma.seller.create({ data: { userId: user.id, storeName: "Other seller", slug: `other-${suffix}`, status: "APPROVED" } });
    const login = await request(app).post("/api/v1/auth/login").send({ email, password });
    expect(login.status).toBe(200);
    if (role === "CUSTOMER") customerToken = login.body.data.accessToken;
    else if (role === "ADMIN") adminToken = login.body.data.accessToken;
    else otherToken = login.body.data.accessToken;
  }
}, 30000);
afterAll(async () => {
  try {
    if (!users.length) return;
    const sellers = await prisma.seller.findMany({ where: { userId: { in: users } }, select: { id: true } });
    const sellerIds = sellers.map(s => s.id);
    await prisma.auditLog.deleteMany({ where: { actorId: { in: users } } });
    await prisma.sKU.deleteMany({ where: { sellerId: { in: sellerIds } } });
    await prisma.product.deleteMany({ where: { sellerId: { in: sellerIds } } });
    await prisma.seller.deleteMany({ where: { id: { in: sellerIds } } });
    if (categoryId) await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  } finally { await prisma.$disconnect(); }
}, 20000);

describe("Seller onboarding and product catalog", () => {
  it("blocks anonymous applications", async () => {
    expect((await request(app).post(`${base}/seller/applications`).send({ storeName: "Fixture", slug: suffix })).status).toBe(401);
  });
  it("creates pending applications and rejects duplicates", async () => {
    const body = { storeName: "Fixture Store", slug: suffix };
    const res = await request(app).post(`${base}/seller/applications`).set("Authorization", bearer(customerToken)).send(body);
    expect(res.status).toBe(201);
    sellerId = res.body.data.id;
    expect(res.body.data.status).toBe("PENDING");
    expect((await request(app).post(`${base}/seller/applications`).set("Authorization", bearer(customerToken)).send(body)).status).toBe(409);
  });
  it("rejects self approval and pending seller product creation", async () => {
    expect((await request(app).post(`${base}/admin/applications/${sellerId}/approve`).set("Authorization", bearer(customerToken))).status).toBe(403);
    expect((await request(app).post(`${base}/seller/products`).set("Authorization", bearer(customerToken)).send({})).status).toBe(403);
  });
  it("approves a seller exactly once even under concurrent requests", async () => {
    const calls = await Promise.all([1,2].map(() => request(app).post(`${base}/admin/applications/${sellerId}/approve`).set("Authorization", bearer(adminToken))));
    expect(calls.map(r => r.status).sort()).toEqual([200,409]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: users[0] } })).role).toBe("SELLER");
  });
  it("allows an existing seller-role account without a profile to apply and requires admin approval", async () => {
    const email = `orphan-seller-${suffix}@example.invalid`;
    const user = await prisma.user.create({ data: { name: "Unapproved seller", email, passwordHash: await bcrypt.hash(password, 12), role: "SELLER" } });
    users.push(user.id);
    const login = await request(app).post("/api/v1/auth/login").send({ email, password });
    expect(login.status).toBe(200);
    const token = login.body.data.accessToken;
    const body = { storeName: "New Store", slug: `orphan-${suffix}` };
    const applied = await request(app).post(`${base}/seller/applications`).set("Authorization", bearer(token)).send(body);
    expect(applied.status).toBe(201);
    expect(applied.body.data.status).toBe("PENDING");
    expect((await request(app).get(`${base}/seller/products`).set("Authorization", bearer(token))).status).toBe(403);
    expect((await request(app).post(`${base}/admin/applications/${applied.body.data.id}/approve`).set("Authorization", bearer(token))).status).toBe(403);
    expect((await request(app).post(`${base}/admin/applications/${applied.body.data.id}/approve`).set("Authorization", bearer(adminToken))).status).toBe(200);
    expect((await request(app).get(`${base}/seller/products`).set("Authorization", bearer(token))).status).toBe(200);
    expect((await request(app).post(`${base}/seller/applications`).set("Authorization", bearer(token)).send(body)).status).toBe(409);
  });
  it("creates categories and draft products", async () => {
    const cat = await request(app).post(`${base}/admin/categories`).set("Authorization", bearer(adminToken)).send({ name: "Fixture category", slug: suffix });
    expect(cat.status).toBe(201);
    categoryId = cat.body.data.id;
    const res = await request(app).post(`${base}/seller/products`).set("Authorization", bearer(customerToken)).send({ name: `Fixture ${suffix}`, slug: suffix, categoryId, description: "Test item" });
    expect(res.status).toBe(201);
    productId = res.body.data.id;
    expect(res.body.data.active).toBe(false);
    expect((await request(app).get(`${base}/products/${productId}`)).status).toBe(404);
  });
  it("blocks cross seller product and SKU writes", async () => {
    expect((await request(app).patch(`${base}/seller/products/${productId}`).set("Authorization", bearer(otherToken)).send({ name: "Unauthorized" })).status).toBe(404);
    expect((await request(app).post(`${base}/seller/products/${productId}/skus`).set("Authorization", bearer(otherToken)).send({ code: "X", priceMinor: 100 })).status).toBe(404);
  });
  it("requires an active SKU before publishing", async () => {
    expect((await request(app).patch(`${base}/seller/products/${productId}`).set("Authorization", bearer(customerToken)).send({ active: true })).status).toBe(409);
  });
  it("validates SKU prices and rejects duplicate SKU codes", async () => {
    const path = `${base}/seller/products/${productId}/skus`;
    expect((await request(app).post(path).set("Authorization", bearer(customerToken)).send({ code: "X", priceMinor: -1 })).status).toBe(400);
    const body = { code: "X", priceMinor: 49900, attributes: { color: "Blue" } };
    const res = await request(app).post(path).set("Authorization", bearer(customerToken)).send(body);
    expect(res.status).toBe(201);
    skuId = res.body.data.id;
    expect((await request(app).post(path).set("Authorization", bearer(customerToken)).send(body)).status).toBe(409);
  });
  it("publishes a searchable product with public-safe fields", async () => {
    expect((await request(app).patch(`${base}/seller/products/${productId}`).set("Authorization", bearer(customerToken)).send({ active: true })).status).toBe(200);
    const res = await request(app).get(`${base}/products`).query({ q: suffix, categoryId });
    expect(res.status).toBe(200);
    expect(res.body.data.items.map((p: { id: string }) => p.id)).toEqual([productId]);
    expect(res.body.data.items[0].seller.userId).toBeUndefined();
    expect(res.body.data.items[0].skus[0].priceMinor).toBe(49900);
  });
  it("hides products with no active SKU and rejects invalid pagination", async () => {
    expect((await request(app).patch(`${base}/seller/products/${productId}/skus/${skuId}`).set("Authorization", bearer(customerToken)).send({ active: false })).status).toBe(200);
    expect((await request(app).get(`${base}/products/${productId}`)).status).toBe(404);
    expect((await request(app).get(`${base}/products?limit=1000`)).status).toBe(400);
  });
});
