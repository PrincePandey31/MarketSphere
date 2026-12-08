import "dotenv/config";
import { prisma } from "../../config/database.js";
import { expireBatch } from "./engine.js";
let stopping = false;
let wake: (() => void) | undefined;
function stop() { stopping = true; wake?.(); }
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
async function main() {
  while (!stopping) {
    try {
      const expired = await expireBatch();
      if (expired) console.log(JSON.stringify({ event: "reservations_expired", orders: expired }));
    } catch (error) {
      console.error(JSON.stringify({ event: "expiry_failed", type: error instanceof Error ? error.name : "Unknown" }));
    }
    if (!stopping) await new Promise<void>(resolve => {
      const timer = setTimeout(() => { wake = undefined; resolve(); }, 10000);
      wake = () => { clearTimeout(timer); wake = undefined; resolve(); };
    });
  }
}
main().finally(() => prisma.$disconnect()).catch(() => { process.exitCode = 1; });
