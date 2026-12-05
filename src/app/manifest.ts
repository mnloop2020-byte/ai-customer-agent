import type { MetadataRoute } from "next";
import { DEFAULT_LOCALE, directionOf } from "@/shared/i18n/config";
import ar from "@/shared/i18n/messages/ar.json";
import en from "@/shared/i18n/messages/en.json";

// The installable app (Part 4b): Push on iPhone needs the app added to the Home Screen. Served at
// /manifest.webmanifest (public in proxy.ts). Name and direction follow the default language; icons are drawn by
// .superpowers/tools/notifications/icons.mjs (kept out of the build).

const NAMES = { ar: ar.app.name, en: en.app.name };
const BRAND = "#2f62f0"; // --brand in the visual direction

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: NAMES[DEFAULT_LOCALE],
    short_name: NAMES[DEFAULT_LOCALE],
    start_url: "/inbox",
    scope: "/",
    display: "standalone",
    dir: directionOf(DEFAULT_LOCALE),
    lang: DEFAULT_LOCALE,
    theme_color: BRAND,
    background_color: "#ffffff",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
