import ar from "@/shared/i18n/messages/ar.json";
import en from "@/shared/i18n/messages/en.json";
import type { Locale } from "@/shared/i18n/config";

type RenderedEmail = { subject: string; html: string; text: string };
type EmailCopy = (typeof ar)["emails"];

const copy: Record<Locale, EmailCopy> = { ar: ar.emails, en: en.emails };

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Replaces {name} placeholders. `escape` is applied to the inserted values only. */
function fill(template: string, values: Record<string, string>, escape: (v: string) => string = (v) => v): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? escape(values[key]) : match));
}

/** Builds the HTML body. `intro` and `action` must already be HTML-safe. */
function renderHtml(locale: Locale, parts: { intro: string; action: string; url: string }): string {
  const c = copy[locale];
  const dir = locale === "ar" ? "rtl" : "ltr";
  const url = escapeHtml(parts.url);
  return `<!doctype html>
<html lang="${locale}" dir="${dir}">
<body style="margin:0;padding:24px;background:#f4f5f7;font-family:'IBM Plex Sans Arabic',Tahoma,Arial,sans-serif;color:#15181f">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px;text-align:start">
    <p style="font-size:15px;line-height:1.7;margin:0 0 20px">${parts.intro}</p>
    <p style="margin:0 0 20px"><a href="${url}" style="display:inline-block;background:#2f62f0;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600">${parts.action}</a></p>
    <p style="font-size:12px;color:#7b8190;line-height:1.6;margin:0 0 6px;word-break:break-all">${url}</p>
    <p style="font-size:12px;color:#7b8190;margin:16px 0 0">${escapeHtml(c.ignore)}<br>${escapeHtml(c.signature)}</p>
  </div>
</body>
</html>`;
}

export function verifyEmailTemplate(locale: Locale, url: string): RenderedEmail {
  const c = copy[locale].verify;
  return build(locale, { subject: c.subject, intro: c.intro, action: c.action, url }, {});
}

export function resetPasswordTemplate(locale: Locale, url: string): RenderedEmail {
  const c = copy[locale].reset;
  return build(locale, { subject: c.subject, intro: c.intro, action: c.action, url }, {});
}

export function invitationTemplate(
  locale: Locale,
  input: { workspaceName: string; inviterName: string; url: string },
): RenderedEmail {
  const c = copy[locale].invitation;
  const values = { workspaceName: input.workspaceName, inviterName: input.inviterName };
  return build(locale, { subject: c.subject, intro: c.intro, action: c.action, url: input.url }, values);
}

/** U+2068/U+2069: keeps a name in another script from reordering the text around it. */
const isolate = (value: string) => `⁨${value}⁩`;

/**
 * Team alert (Part 4b): a customer needs a person. Carries the contact's display name and the reason, never the
 * message text. No "ignore this email" line: the footer says why it arrives and links to the settings instead.
 */
export function alertTemplate(
  locale: Locale,
  input: { workspaceName: string; contactName: string; reasonText: string; url: string; settingsUrl: string },
): RenderedEmail {
  const c = copy[locale];
  const a = c.alert;
  const values = { workspaceName: isolate(input.workspaceName), contactName: isolate(input.contactName), reasonText: input.reasonText };
  const dir = locale === "ar" ? "rtl" : "ltr";
  const url = escapeHtml(input.url);
  const settingsUrl = escapeHtml(input.settingsUrl);
  const html = `<!doctype html>
<html lang="${locale}" dir="${dir}">
<body style="margin:0;padding:24px;background:#f4f5f7;font-family:'IBM Plex Sans Arabic',Tahoma,Arial,sans-serif;color:#15181f">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px;text-align:start">
    <p style="font-size:15px;line-height:1.7;margin:0 0 20px">${fill(escapeHtml(a.intro), values, escapeHtml)}</p>
    <p style="margin:0 0 20px"><a href="${url}" style="display:inline-block;background:#2f62f0;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600">${escapeHtml(a.action)}</a></p>
    <p style="font-size:12px;color:#7b8190;line-height:1.6;margin:0 0 6px;word-break:break-all">${url}</p>
    <p style="font-size:12px;color:#7b8190;margin:16px 0 0">${fill(escapeHtml(a.footer), values, escapeHtml)}<br><a href="${settingsUrl}" style="color:#7b8190">${escapeHtml(a.settings)}</a><br>${escapeHtml(c.signature)}</p>
  </div>
</body>
</html>`;
  const text = [fill(a.intro, values), "", input.url, "", fill(a.footer, values), `${a.settings}: ${input.settingsUrl}`, c.signature].join("\n");
  return { subject: fill(a.subject, values), html, text };
}

/** Fills placeholders (escaped for html, raw for subject/text) and renders both bodies. */
function build(
  locale: Locale,
  parts: { subject: string; intro: string; action: string; url: string },
  values: Record<string, string>,
): RenderedEmail {
  const c = copy[locale];
  const html = renderHtml(locale, {
    intro: fill(escapeHtml(parts.intro), values, escapeHtml),
    action: escapeHtml(parts.action),
    url: parts.url,
  });
  const text = [fill(parts.intro, values), "", parts.url, "", c.ignore, c.signature].join("\n");
  return { subject: fill(parts.subject, values), html, text };
}
