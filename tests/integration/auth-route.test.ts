import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { GET, POST } from "@/app/api/auth/[...all]/route";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox } from "@/shared/email/send";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { signUpVerified } from "../helpers/auth";

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
});

afterAll(async () => {
  await redis.quit();
});

const BASE = "http://localhost:3000";

function post(path: string, cookie: string | null, body: unknown) {
  return POST(
    new Request(`${BASE}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }),
  );
}

describe("public auth route", () => {
  test("workspace endpoints are not reachable over HTTP (validation, audit and the no-admin rule live in our modules)", async () => {
    const owner = await signUpVerified("owner@x.com");
    const cookie = owner.headers.get("cookie");
    const ws = await createWorkspace(owner.headers, { name: "Clinic" });

    expect((await post("/api/auth/organization/create", cookie, { name: "Bypass", slug: "bypass", timezone: "garbage" })).status).toBe(404);
    expect((await post("/api/auth/organization/update", cookie, { data: { name: "Renamed" } })).status).toBe(404);
    expect((await post("/api/auth/organization/invite-member", cookie, { email: "x@x.com", role: "admin" })).status).toBe(404);
    expect((await post("/api/auth/organization/delete", cookie, { organizationId: ws.id })).status).toBe(404);
    expect((await GET(new Request(`${BASE}/api/auth/organization/list`, { headers: { cookie: cookie ?? "" } }))).status).toBe(404);

    expect(await prisma.organization.count()).toBe(1);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: ws.id } })).name).toBe("Clinic");
    expect(await prisma.invitation.count()).toBe(0);
  });

  test.each([
    "/api/auth/organization",
    "/api/auth//organization/create",
    "/api/auth/%6Frganization/create",
    "/api/auth/Organization/create",
    "/api/auth/organization/create/",
  ])("look-alike path %s is blocked too", async (path) => {
    expect((await post(path, null, {})).status).toBe(404);
  });

  test("other auth endpoints keep working", async () => {
    const res = await post("/api/auth/sign-in/email", null, { email: "nobody@x.com", password: "wrong-password-1" });
    expect(res.status).toBe(401);
  });
});
