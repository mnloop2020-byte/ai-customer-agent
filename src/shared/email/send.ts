import nodemailer, { type Transporter } from "nodemailer";
import { env } from "@/shared/config/env";

export type EmailMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
};

// "memory" transport (tests): messages are kept here instead of being sent.
const memoryOutbox: EmailMessage[] = [];

let smtpTransport: Transporter | undefined;

function getSmtpTransport(): Transporter {
  smtpTransport ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: false, // Mailpit locally; production provider chosen with hosting (see foundation spec 5.7)
  });
  return smtpTransport;
}

/** The single way the app sends email. Swap the provider here, not at call sites. */
export async function sendEmail(message: EmailMessage): Promise<void> {
  if (env.EMAIL_TRANSPORT === "memory") {
    memoryOutbox.push({ ...message });
    return;
  }
  await getSmtpTransport().sendMail({ from: env.EMAIL_FROM, ...message });
}

/** Test helper: emails "sent" with the memory transport. */
export function getMemoryOutbox(): EmailMessage[] {
  return [...memoryOutbox];
}

/** Test helper: empties the memory outbox. */
export function clearMemoryOutbox(): void {
  memoryOutbox.length = 0;
}
