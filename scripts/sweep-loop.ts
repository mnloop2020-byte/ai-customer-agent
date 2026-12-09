// Calls the sweep route every 60 seconds while testing locally (on hosting, the host's cron calls it).
// Usage: npm run sweep:loop   (needs `npm run dev` running, and CRON_SECRET in .env — at least 32 characters)
// Prints the time, the HTTP status and the counts; never the secret.

const base = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const secret = process.env.CRON_SECRET;
const INTERVAL_MS = 60_000;

async function once(): Promise<void> {
  try {
    const res = await fetch(`${base}/api/internal/sweep`, { method: "POST", headers: { authorization: `Bearer ${secret}` } });
    console.log(new Date().toISOString(), res.status, res.ok ? await res.text() : "");
  } catch (error) {
    console.error(new Date().toISOString(), "sweep call failed:", error instanceof Error ? error.message : error);
  }
}

async function main(): Promise<void> {
  if (!secret) {
    console.error("Set CRON_SECRET in .env (at least 32 characters) first.");
    process.exitCode = 1;
    return;
  }
  console.log(`Calling ${base}/api/internal/sweep every 60 s. Ctrl+C to stop.`);
  for (;;) {
    await once();
    await new Promise((resolve) => setTimeout(resolve, INTERVAL_MS));
  }
}

void main();
