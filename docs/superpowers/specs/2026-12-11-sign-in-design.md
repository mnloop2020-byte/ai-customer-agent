# Signed-out screens — "night shift" look (small change)

**Date:** 2026-12-11 · first step of the platform redesign

## Why
The owner finds the platform's look "very bad" and wants to start the redesign with the sign-in page: it is the
first thing a business owner sees, and it should impress. The current page is a small white card on an empty
backdrop, with no identity.

## Goal / non-goals
- **Goal:** a striking, distinctive sign-in look that tells the product's story at a glance; it becomes the seed of
  the platform's visual identity.
- **Non-goals now:** the screens after sign-in (next steps of the redesign), the platform's name (later; it stays
  "وكيل العملاء" / "Customer Agent"), a logo.

## Approaches
Three directions were shown side by side in the browser (`.superpowers/brainstorm/…/sign-in-directions.html`):
**A "night shift"** (night blue + dawn amber, a live 2:14 am conversation), B "calm clinic" (teal, big headline +
message list), C "Sadu" (Saudi weave band, Kufi headline). **The owner chose A** and asked to build it straight into
the real page and iterate there (fewer throwaway mockups, real fonts and both languages).

## Design (as built)
- One shared component, `AuthCard`, so every signed-out screen changes together (sign in/up, forgot/reset password,
  verify email, invitation, create workspace).
- Wide screens: the form column on the start side, the night panel on the end side. The panel shows the time
  "2:14 ص / AM", the line "the clinic is closed, the conversation isn't", and a three-message WhatsApp-style
  exchange (customer asks a price at night → the assistant answers with the price and the opening time → thanks).
  The messages rise in once on load (CSS only, off under `prefers-reduced-motion`). The panel is decorative:
  `aria-hidden`.
- Narrow screens: the panel is hidden; a slim night band with the name sits above the form.
- Colours, scoped to `.auth-night` (tokens.css) so the signed-in app is untouched for now: night `#121A3A`, dawn
  `#F4A62A` (primary button, dark text `#1B1405`), form surface `#F4F5FA`, links and focus indigo `#3B4BB8`.
  Links on these screens use a new `text-brand` utility, because `primary` is the amber button here.
- Type: Readex Pro (next/font, self-hosted at build), only on these screens.
- Copy in `ar.json`/`en.json` (`auth.panel.*`); the sign-in title/subtitle become "أهلًا بعودتك" / "ادخل لترى ما ردّ
  عليه مساعدك أثناء غيابك." (en: "Welcome back" / "Sign in to see what your assistant answered while you were
  away.").

## Left to iterate with the owner
Exact copy, the sector wording in the panel ("العيادة"), spacing and sizes — adjusted on the live page.
