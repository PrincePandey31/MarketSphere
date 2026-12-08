import { app } from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./config/database.js";
import { redis } from "./config/redis.js";

async function main() {
  await prisma.$connect();
  await redis.connect();

  const server = app.listen(env.PORT, () => {
    console.log(`MarketSphere API running on port ${env.PORT}`);
  });

  let stopping = false;

  async function shutdown() {
    if (stopping) return;
    stopping = true;

    const timeout = setTimeout(() => process.exit(1), 10000);
    timeout.unref();

    server.close(async () => {
      await Promise.allSettled([
        prisma.$disconnect(),
        redis.quit()
      ]);

      clearTimeout(timeout);
      process.exit(0);
    });
  }

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch(async () => {
  console.error("Failed to start MarketSphere API");
  redis.disconnect();
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
