import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, test } from "vitest";

// public/sw.js opens the notification's URL on click: only paths of this app, never another site — even for a
// value the browser's URL parser would turn into "//other-host" (tabs and newlines are stripped while parsing).

function loadSafePath(): (value: unknown) => string {
  const context = createContext({ URL, self: { addEventListener() {}, location: { origin: "https://app.test" } } });
  runInContext(readFileSync("public/sw.js", "utf8"), context);
  return context.safePath as (value: unknown) => string;
}

describe("service worker safePath", () => {
  const safePath = loadSafePath();

  test("app paths are kept (with query and hash)", () => {
    expect(safePath("/open/ws_1/conv-2")).toBe("/open/ws_1/conv-2");
    expect(safePath("/settings/notifications?x=1#top")).toBe("/settings/notifications?x=1#top");
  });

  test("anything that would leave the app falls back to /inbox", () => {
    for (const value of [
      "https://evil.example/",
      "//evil.example/x",
      "/\\evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "\t//evil.example",
      "javascript:alert(1)",
      "",
      null,
      42,
    ]) {
      expect(safePath(value), JSON.stringify(value)).toBe("/inbox");
    }
  });
});
