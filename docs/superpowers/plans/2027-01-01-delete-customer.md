# Delete a Customer — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline), one task per owner OK.

**Goal:** the owner can permanently delete a customer and everything stored about them, files included.
**Architecture:** one module, `src/modules/crm/erase.ts`, does the deletion in one transaction and relies on the existing cascades; files are deleted before the commit. Small changes where something may run at the same moment.
**Tech Stack:** Prisma 7 / PostgreSQL, Next.js server actions, radix-ui (installed), Vitest.
**Spec:** `docs/superpowers/specs/2027-01-01-delete-customer-design.md`

## Global Constraints
- No schema change, no new dependency. Owner only: `requireWorkspaceContext(headers, { role: "owner" })`.
- Another workspace's customer → NOT_FOUND. Logs and audit: ids only, never the name, phone or text.
- UI strings in both `ar.json` and `en.json`; logical CSS classes only. Tests: real Postgres, `tempStorage` for files.

## Review Focus
1. An emoji or punctuation in the name must not make a customer impossible to delete (Task 1).
2. A file download that ends after the deletion must leave no file (Task 1).
3. A deletion and an agent turn on the same conversation at once: no deadlock, no message sent (Task 1).
4. A WhatsApp message arriving during the deletion is stored under a new customer, not lost (Task 2).
5. Two owners or two tabs deleting the same customer: the second gets NOT_FOUND, not a crash (Task 1).

---
### Task 1: The deletion
**Files:** Create `src/modules/crm/erase.ts`, `src/modules/crm/name-match.ts`; Modify `src/modules/media/prepare.ts` (`prepareOne`), the comment in `src/modules/media/storage.ts`; Test `tests/integration/contact-erase.test.ts`, `tests/unit/name-match.test.ts`, `tests/integration/media-prepare.test.ts`.

**Interfaces — Produces:**
- `nameMatches(typed: string, name: string): boolean` (pure, usable in the browser)
- `type DeletionSummary = { messages: number; images: number; voiceNotes: number; upcomingAppointment: Date | null; awaitingReply: boolean }`
- `contactDeletionSummary(headers: Headers, contactId: string): Promise<DeletionSummary>`
- `deleteContact(headers: Headers, contactId: string, typedName: string, deps?: { storage?: MediaStorage }): Promise<void>`

- [ ] **Step 1: Failing tests.** `nameMatches`: case, spaces, Arabic diacritics, emoji; an emoji-only name matches only itself; empty → false; another name → false. `deleteContact`: a customer with rows in every table that leads to a contact → none left, both files gone, another customer and another workspace untouched; exactly one audit entry `contact.deleted` without name or phone; staff → FORBIDDEN, other workspace → NOT_FOUND, wrong name → VALIDATION, each with nothing deleted; storage that throws → the customer is still there, and a second call succeeds; deleted twice at once → one success, one NOT_FOUND; a download that ends after the deletion → no file; an agent turn whose model answers after the deletion → no message, no error thrown; a turn and a deletion started together, 10 rounds → no deadlock. Summary: counts, next confirmed or pending appointment ahead, awaiting reply; owner only.
- [ ] **Step 2:** run them → FAIL. **Step 3:** implement (spec §4.1–4.3). In `prepareOne`, a final update with `count === 0` deletes `mediaKey(workspaceId, row.messageId)`.
- [ ] **Step 4:** a guard test reads `prisma/schema.prisma` and fails when a model with `contactId` or `conversationId` has a relation to Contact or Conversation without `onDelete: Cascade`, so a later table cannot escape the deletion.
- [ ] **Step 5:** full suite (`bash .superpowers/tools/test-parallel.sh <log dir>`) → all pass. Commit `feat(crm): permanently delete a customer with their files`.

### Task 2: Messages and open screens during a deletion
**Files:** Modify `src/modules/whatsapp/inbound.ts` (`receiveMessage`), `src/modules/messaging/visitor.ts` (`postAs`), `src/app/(app)/inbox/inbox-list.tsx`; Test `tests/integration/whatsapp-inbound.test.ts`, `tests/integration/web-chat-visitor.test.ts`, `tests/unit/inbox-removed.test.ts`.

**Interfaces — Consumes:** `deleteContact`. **Produces:** `listShrank(previousAll: number, nextAll: number): boolean` in `src/modules/inbox/merge.ts`.

- [ ] **Step 1: Failing tests.** WhatsApp: the customer vanishes between lookup and insert → message stored once under a new customer; writes again after the deletion → new customer, no old facts, notes or history. Web Chat: same race → NOT_FOUND; old cookie → NOT_FOUND, and a new start makes a new customer. Inbox: the total falls → page 1 is loaded again; the same or a higher total → merged as today.
- [ ] **Step 2:** FAIL. **Step 3:** implement: P2003 is retried like P2002 in `receiveMessage` and becomes NOT_FOUND in `postAs`; the list uses its existing "start over from page 1" path when `listShrank`.
- [ ] **Step 4:** full suite → pass. Commit `feat(messaging): a deleted customer who writes again is a new customer`.

### Task 3: The button and the dialog
**Files:** Create `src/shared/ui/components/alert-dialog.tsx`, `src/app/(app)/customers/[contactId]/delete-customer.tsx`; Modify `customer-header.tsx`, `page.tsx` (pass `isOwner`), `src/modules/crm/actions.ts` (`contactDeletionSummaryAction`, `deleteContactAction`), `ar.json`, `en.json`, `CLAUDE.md`; Test `tests/unit/delete-customer.test.tsx`.

**Interfaces — Consumes:** everything Task 1 produces.

- [ ] **Step 1: Failing tests.** Staff → no button; owner → button in the edit panel; the dialog shows the counts, appointment and waiting lines only when they apply; the red button is disabled until `nameMatches`; a failure keeps the dialog open and shows the error; focus starts on the name field.
- [ ] **Step 2:** FAIL. **Step 3:** implement. On success: refresh customers, appointments and Home, go to `/customers`, toast «حُذف العميل وكل بياناته.» / "The customer and all their data were deleted."
- [ ] **Step 4:** full suite, typecheck, lint, build → pass. Browser check on a demo customer with an image and a voice note: dialog, deletion, inbox in a second tab, files gone from `storage/`, writing again. Commit `feat(crm): delete customer button and confirmation`.
