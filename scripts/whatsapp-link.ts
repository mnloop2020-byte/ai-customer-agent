// Links a WhatsApp Business number to a workspace (one per workspace; relinking replaces it).
// Usage: npm run whatsapp:link -- <workspace-slug> <phoneNumberId> <wabaId> "<display phone number>"
// The ids come from Meta's WhatsApp → API Setup page. Until Embedded Signup exists, this is how a number is linked.
import { linkWhatsAppNumber } from "@/modules/whatsapp/numbers";
import { prisma } from "@/shared/db/client";
import { AppError } from "@/shared/errors/app-error";
import { redis } from "@/shared/redis/client";

const [workspaceSlug, phoneNumberId, wabaId, displayPhoneNumber] = process.argv.slice(2);

async function main(): Promise<void> {
  if (!workspaceSlug || !phoneNumberId || !wabaId || !displayPhoneNumber) {
    console.error('Usage: npm run whatsapp:link -- <workspace-slug> <phoneNumberId> <wabaId> "<display phone number>"');
    process.exitCode = 1;
    return;
  }
  await linkWhatsAppNumber({ workspaceSlug, phoneNumberId, wabaId, displayPhoneNumber });
  console.log(`Linked the number to workspace "${workspaceSlug}".`);
}

main()
  .catch((error: unknown) => {
    if (error instanceof AppError && error.code === "NOT_FOUND") console.error("No workspace with that slug.");
    else if (error instanceof AppError && error.code === "CONFLICT") console.error("That number is already linked to another workspace.");
    else console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    redis.disconnect();
  });
