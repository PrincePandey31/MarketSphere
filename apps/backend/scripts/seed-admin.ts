import "dotenv/config";
import bcrypt from "bcrypt";
import { prisma } from "../src/config/database.js";

async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1"].includes(url.hostname) || url.port !== "5443" || url.pathname !== "/marketsphere_db") throw new Error("Local development database only");
  const password = process.env.DEMO_ADMIN_PASSWORD;
  if (!password || password.length < 12 || Buffer.byteLength(password) > 72) throw new Error("Set DEMO_ADMIN_PASSWORD to a local-only password of 12–72 bytes");
  const email = "admin@marketsphere.test";
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    if (existing.role !== "ADMIN" || !existing.active || !await bcrypt.compare(password, existing.passwordHash)) throw new Error("Existing account differs; no changes made");
    console.log("Local demo admin already exists");
    return;
  }
  await prisma.user.create({ data: { name: "Demo Admin", email, passwordHash: await bcrypt.hash(password, 12), role: "ADMIN" } });
  console.log("Local demo admin created: " + email);
}
main().catch(e => { console.error(e instanceof Error ? e.message : "Seed failed"); process.exitCode = 1; }).finally(() => prisma.$disconnect());
