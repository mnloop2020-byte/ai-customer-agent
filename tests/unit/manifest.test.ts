import { describe, expect, test } from "vitest";
import manifest from "@/app/manifest";
import ar from "@/shared/i18n/messages/ar.json";

// The installable app (Part 4b): required for Push on iPhone, and what "Install app" shows on desktop/Android.

describe("web app manifest", () => {
  test("manifest: standalone, start_url /inbox, icons 192/512/maskable, theme colour", () => {
    const m = manifest();
    expect(m).toMatchObject({
      name: ar.app.name,
      short_name: ar.app.name,
      start_url: "/inbox",
      scope: "/",
      display: "standalone",
      dir: "rtl",
      lang: "ar",
      theme_color: "#2f62f0",
    });
    expect(m.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" }),
        expect.objectContaining({ src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" }),
        expect.objectContaining({ src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }),
      ]),
    );
  });
});
