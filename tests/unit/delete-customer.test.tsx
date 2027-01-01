import type { ComponentProps } from "react";
import { describe, expect, test, vi } from "vitest";
import ar from "@/shared/i18n/messages/ar.json";
import en from "@/shared/i18n/messages/en.json";
import { render } from "../helpers/render";

vi.mock("@/modules/crm/actions", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

const { CustomerEditPanel } = await import("@/app/(app)/customers/[contactId]/customer-header");
const { DeleteCustomerBody } = await import("@/app/(app)/customers/[contactId]/delete-customer");

const contact = { id: "c1", displayName: "🌸 Sara 🌸", primaryPhone: null, email: null };
const panel = (isOwner: boolean) =>
  render(<CustomerEditPanel contact={contact} isOwner={isOwner} timeZone="Europe/Istanbul" pending={false} onSave={() => {}} onClose={() => {}} />);

const summary = { messages: 12, images: 0, voiceNotes: 0, upcomingAppointment: null, pendingAppointment: false, awaitingReply: false };
type BodyProps = ComponentProps<typeof DeleteCustomerBody>;
const body = (props: Partial<BodyProps> = {}, locale: "ar" | "en" = "en") =>
  render(
    <DeleteCustomerBody name={contact.displayName} timeZone="Europe/Istanbul" summary={summary} typed="" error={null} pending={false} onType={() => {}} onCancel={() => {}} onConfirm={() => {}} {...props} />,
    locale,
  );
const confirmIsDisabled = (html: string) => /<button[^>]*type="submit"[^>]*>/.exec(html)![0].includes("disabled=\"\"");

describe("the button", () => {
  test("only the owner sees it, in the edit panel", () => {
    expect(panel(true)).toContain(ar.customer.delete.button);
    expect(panel(false)).not.toContain(ar.customer.delete.button);
    expect(panel(false)).toContain(ar.customer.save);
  });
});

describe("the confirmation", () => {
  test("counts what will be deleted; lines that do not apply are not shown", () => {
    const html = body();
    expect(html).toContain("12 messages");
    expect(html).not.toMatch(/image|voice note/);
    expect(html).not.toContain("appointment on");
    expect(html).not.toContain(en.customer.delete.pendingAppointment);
    expect(html).not.toContain(en.customer.delete.awaitingReply);
  });

  test("images, voice notes, appointments and an unanswered message when there are any", () => {
    const html = body({
      summary: { messages: 3, images: 2, voiceNotes: 1, upcomingAppointment: new Date("2027-01-05T21:30:00Z"), pendingAppointment: true, awaitingReply: true },
    });
    expect(html).toContain("2 images");
    expect(html).toContain("1 voice note");
    expect(html).toMatch(/January 6/); // the workspace's day, not UTC's
    expect(html).toContain(en.customer.delete.pendingAppointment);
    expect(html).toContain(en.customer.delete.awaitingReply);
  });

  test("Arabic counts read naturally", () => {
    const html = body({ summary: { ...summary, messages: 2, images: 1, voiceNotes: 5 } }, "ar");
    expect(html).toContain("رسالتان");
    expect(html).toContain("صورة واحدة");
    expect(html).toContain("5 رسائل صوتية");
  });

  test("the red button works only once the name matches and the summary is known", () => {
    expect(confirmIsDisabled(body())).toBe(true);
    expect(confirmIsDisabled(body({ typed: "sar" }))).toBe(true);
    expect(confirmIsDisabled(body({ typed: "sara" }))).toBe(false);
    expect(confirmIsDisabled(body({ typed: "sara", summary: null }))).toBe(true);
    expect(confirmIsDisabled(body({ typed: "sara", pending: true }))).toBe(true);
  });

  test("an error is announced and keeps what was typed; a renamed customer is explained", () => {
    const html = body({ typed: "sara", error: "INTERNAL" });
    expect(html).toMatch(/role="alert"/);
    expect(html).toContain(en.errors.INTERNAL);
    expect(html).toContain('value="sara"');
    expect(confirmIsDisabled(html)).toBe(false);
    expect(body({ typed: "sara", error: "VALIDATION" }, "ar")).toContain(ar.customer.delete.nameChanged);
  });
});
