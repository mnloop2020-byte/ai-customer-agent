// Development demo data. Run with: npm run db:seed (refuses to run in production).
import { SEED_ACCOUNTS, SEED_PASSWORD, seedDevelopment } from "@/modules/dev/seed";
import { prisma } from "@/shared/db/client";
import { redis } from "@/shared/redis/client";

seedDevelopment()
  .then(() => {
    console.log("Seeded demo workspaces. Sign in with any of:");
    for (const email of Object.values(SEED_ACCOUNTS)) console.log(`  ${email}`);
    console.log(`Password: ${SEED_PASSWORD}`);
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    redis.disconnect();
  });
