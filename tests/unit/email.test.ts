import { beforeEach, describe, expect, test } from "vitest";
import { clearMemoryOutbox, getMemoryOutbox, sendEmail } from "@/shared/email/send";
import { alertTemplate, invitationTemplate, resetPasswordTemplate, verifyEmailTemplate } from "@/shared/email/templates";
import ar from "@/shared/i18n/messages/ar.json";
import en from "@/shared/i18n/messages/en.json";

beforeEach(() => {
  clearMemoryOutbox();
});

describe("sendEmail (memory transport in tests)", () => {
  test("stores the message instead of sending it", async () => {
    await sendEmail({ to: "sara@clinic.com", subject: "Hi", html: "<p>Hi</p>", text: "Hi" });
    expect(getMemoryOutbox()).toEqual([{ to: "sara@clinic.com", subject: "Hi", html: "<p>Hi</p>", text: "Hi" }]);
  });

  test("clearMemoryOutbox empties it", async () => {
    await sendEmail({ to: "a@b.com", subject: "s", html: "h", text: "t" });
    clearMemoryOutbox();
    expect(getMemoryOutbox()).toHaveLength(0);
  });
});

describe("email templates", () => {
  const url = "http://localhost:3000/api/auth/verify-email?token=abc";

  test("verification email includes the link in html and text, in both languages", () => {
    for (const locale of ["ar", "en"] as const) {
      const t = verifyEmailTemplate(locale, url);
      expect(t.subject.length).toBeGreaterThan(0);
      expect(t.html).toContain(url);
      expect(t.text).toContain(url);
    }
  });

  test("arabic and english versions differ and set direction", () => {
    const ar = resetPasswordTemplate("ar", url);
    const en = resetPasswordTemplate("en", url);
    expect(ar.subject).not.toBe(en.subject);
    expect(ar.html).toContain('dir="rtl"');
    expect(en.html).toContain('dir="ltr"');
  });

  test("invitation names the workspace and inviter", () => {
    const t = invitationTemplate("ar", { workspaceName: "عيادة النخبة", inviterName: "سارة", url });
    expect(t.text).toContain("عيادة النخبة");
    expect(t.text).toContain("سارة");
    expect(t.html).toContain(url);
  });

  test("user-provided names are escaped in html", () => {
    const t = invitationTemplate("en", { workspaceName: '<script>alert("x")</script>', inviterName: "A & B", url });
    expect(t.html).not.toContain("<script>");
    expect(t.html).toContain("&lt;script&gt;");
    expect(t.html).toContain("A &amp; B");
  });
});

describe("alert email (Part 4b)", () => {
  const input = {
    workspaceName: "عيادة النخبة",
    contactName: "<b>سارة</b>",
    reasonText: "طلب التحدث مع موظف",
    url: "http://localhost:3000/open/ws1/conv1",
    settingsUrl: "http://localhost:3000/settings/notifications",
  };

  test("subject is workspace name + reason; both bodies carry the link and the settings link", () => {
    for (const locale of ["ar", "en"] as const) {
      const t = alertTemplate(locale, input);
      expect(t.subject).toContain("عيادة النخبة");
      expect(t.subject).toContain("طلب التحدث مع موظف");
      for (const body of [t.html, t.text]) {
        expect(body).toContain(input.url);
        expect(body).toContain(input.settingsUrl);
      }
      expect(t.text).toContain("سارة");
    }
  });

  test("no 'ignore this email' line; names are escaped in html", () => {
    for (const [locale, copy] of [["ar", ar], ["en", en]] as const) {
      const t = alertTemplate(locale, input);
      expect(t.text).not.toContain(copy.emails.ignore);
      expect(t.html).not.toContain(copy.emails.ignore);
    }
    const t = alertTemplate("en", input);
    expect(t.html).not.toContain("<b>");
    expect(t.html).toContain("&lt;b&gt;");
  });
});
