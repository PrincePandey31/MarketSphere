import "dotenv/config";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";

let db: Client;
const id = () => randomUUID();

async function seller() {
  const user = id();
  const sellerId = id();
  await db.query(`INSERT INTO "User" (id,email,"passwordHash",name,role,"updatedAt") VALUES ($1,$2,'test-only','Fixture','SELLER',now())`, [user, `${user}@example.invalid`]);
  await db.query(`INSERT INTO "Seller" (id,"userId","storeName",slug,status) VALUES ($1,$2,'Fixture',$1,'APPROVED')`, [sellerId, user]);
  return sellerId;
}

async function stock() {
  const owner = await seller();
  const category = id(), product = id(), sku = id(), warehouse = id(), inventory = id();
  await db.query(`INSERT INTO "Category" (id,name,slug) VALUES ($1,'Fixture',$1)`, [category]);
  await db.query(`INSERT INTO "Product" (id,"sellerId","categoryId",name,slug,description,"updatedAt") VALUES ($1,$2,$3,'Fixture',$1,'Test',now())`, [product, owner, category]);
  await db.query(`INSERT INTO "SKU" (id,"sellerId","productId",code,"priceMinor") VALUES ($1,$2,$3,$1,10000)`, [sku, owner, product]);
  await db.query(`INSERT INTO "Warehouse" (id,"sellerId",code,name) VALUES ($1,$2,$1,'Fixture')`, [warehouse, owner]);
  await db.query(`INSERT INTO "Inventory" (id,"sellerId","skuId","warehouseId","onHand","updatedAt") VALUES ($1,$2,$3,$4,1,now())`, [inventory, owner, sku, warehouse]);
  return { owner, sku, warehouse, inventory };
}

describe("Commerce database constraints", () => {
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.pathname !== "/marketsphere_db" || url.port !== (process.env.MARKETSPHERE_ISOLATED_TEST === "1" ? "55443" : "5443")) {
      throw new Error("Tests require the local MarketSphere development database on port 5443");
    }
    db = new Client({ connectionString: url.toString(), connectionTimeoutMillis: 5000, statement_timeout: 5000 });
    await db.connect();
  });
  afterAll(async () => { if (db) await db.end(); });
  beforeEach(async () => { await db.query("BEGIN"); });
  afterEach(async () => { await db.query("ROLLBACK"); });

  it("stores a valid inventory record", async () => {
    const row = await stock();
    const result = await db.query(`SELECT "onHand",reserved FROM "Inventory" WHERE id=$1`, [row.inventory]);
    expect(result.rows[0]).toEqual({ onHand: 1, reserved: 0 });
  });
  it("rejects negative stock", async () => {
    const row = await stock();
    await expect(db.query(`UPDATE "Inventory" SET "onHand"=-1 WHERE id=$1`, [row.inventory])).rejects.toMatchObject({ code: "23514" });
  });
  it("rejects reservations exceeding physical stock", async () => {
    const row = await stock();
    await expect(db.query(`UPDATE "Inventory" SET reserved=2 WHERE id=$1`, [row.inventory])).rejects.toMatchObject({ code: "23514" });
  });
  it("rejects a warehouse belonging to another seller", async () => {
    const row = await stock();
    const other = await seller();
    const warehouse = id();
    await db.query(`INSERT INTO "Warehouse" (id,"sellerId",code,name) VALUES ($1,$2,$1,'Other')`, [warehouse, other]);
    await expect(db.query(`UPDATE "Inventory" SET "warehouseId"=$2 WHERE id=$1`, [row.inventory, warehouse])).rejects.toMatchObject({ code: "23503" });
  });
  it("rejects duplicate provider events", async () => {
    const event = id();
    const insert = `INSERT INTO "WebhookEvent" (id,provider,"eventId","eventType","payloadHash") VALUES ($1,'sandbox',$2,'payment.success','fixture')`;
    await db.query(insert, [id(), event]);
    await expect(db.query(insert, [id(), event])).rejects.toMatchObject({ code: "23505" });
  });
  it("enables pgvector and rejects invalid seller document scope", async () => {
    const result = await db.query(`SELECT extname FROM pg_extension WHERE extname='vector'`);
    expect(result.rowCount).toBe(1);
    await expect(db.query(`INSERT INTO "KnowledgeDocument" (id,scope,"allowedRoles","sourceRef",title,"updatedAt") VALUES ($1,'SELLER',ARRAY['SELLER']::"Role"[],'fixture','Fixture',now())`, [id()])).rejects.toMatchObject({ code: "23514" });
  });
});
