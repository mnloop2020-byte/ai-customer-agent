import { describe, expect, test } from "vitest";
import { slugifyWorkspaceName } from "@/modules/workspaces/slug";

describe("slugifyWorkspaceName", () => {
  test("arabic-only names produce a non-empty url-safe slug", () => {
    expect(slugifyWorkspaceName("عيادة النخبة")).toMatch(/^[a-z0-9-]{4,}$/);
  });

  test("latin names stay readable", () => {
    expect(slugifyWorkspaceName("Elite Dental!")).toMatch(/^elite-dental-[a-z0-9]{6}$/);
  });

  test("mixed names keep the latin part", () => {
    expect(slugifyWorkspaceName("عيادة Smile 2")).toMatch(/^smile-2-[a-z0-9]{6}$/);
  });

  test("two calls with the same name differ", () => {
    expect(slugifyWorkspaceName("عيادة النخبة")).not.toBe(slugifyWorkspaceName("عيادة النخبة"));
  });

  test("very long names are capped", () => {
    expect(slugifyWorkspaceName("a".repeat(200)).length).toBeLessThanOrEqual(48);
  });
});
