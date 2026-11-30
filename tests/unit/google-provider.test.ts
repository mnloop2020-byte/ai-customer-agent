import { describe, expect, test } from "vitest";
import { googleProvider } from "@/modules/identity/google";

describe("googleProvider", () => {
  test("is configured only when both id and secret exist", () => {
    expect(googleProvider({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" })).toEqual({
      google: { clientId: "id", clientSecret: "secret" },
    });
    expect(googleProvider({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: undefined })).toEqual({});
    expect(googleProvider({ GOOGLE_CLIENT_ID: undefined, GOOGLE_CLIENT_SECRET: "secret" })).toEqual({});
    expect(googleProvider({ GOOGLE_CLIENT_ID: undefined, GOOGLE_CLIENT_SECRET: undefined })).toEqual({});
  });
});
