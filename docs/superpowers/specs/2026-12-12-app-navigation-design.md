# Signed-in app navigation — floating pill top bar (small change)

**Date:** 2026-12-12 · second step of the platform redesign (after the sign-in look, 2026-12-11)

## Why
The owner finds the app "very bad" and not modern. The current navigation is a narrow column of icons without
names: a new business owner cannot tell what each opens.

## Approaches
Shown in the browser twice. v1 (low-fidelity) was rejected as "bad"; v2 at higher fidelity
(`.superpowers/brainstorm/…/app-navigation-v2.html`): A floating night sidebar (Linear/Arc), B slim rail with
labels under the icons (Slack), **C floating pill top bar (Vercel) — chosen by the owner**, to be improved on the
live app.

## Design (first iteration)
- Desktop: a bar above the content. Start side: the workspace (dawn square with its initial, its name) and the
  agent's state under it (green dot "the assistant is on" / grey "off"; on = enabled and a model key configured),
  linking to the agent settings. Centre: a night pill with icon + name for each section; the open one is dawn
  amber; Inbox shows the attention count, Knowledge a dot for open unanswered questions. End side: settings icon
  and the account menu (opens downwards).
- The page content sits in one white rounded panel under the bar, filling the rest of the screen (inbox keeps its
  two columns inside it).
- Phone: the pill does not fit; a bottom bar with icons + short names replaces it.
- "المعرفة" is renamed "معلومات المساعد" (en "Assistant info"), clearer for a business owner.
- Night/dawn colours move to `:root`, so the app and the sign-in screens share them. The rest of the app's
  palette (blue primary buttons, links) is unchanged in this step.
- Behaviour kept from the rail: one attention poll, the "(n)" tab title, the alert sound, keyed by workspace.

## Later (not in this step)
A "Home" page (summary of the day, hot customers), the app-wide palette and font, then screen by screen;
a "More" menu if the pill grows past ~7 sections; customer temperature column (Part 5b).
