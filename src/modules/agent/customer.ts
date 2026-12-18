import { wallClock } from "@/modules/agent/hours";
import type { Tx } from "@/modules/crm/activity";
import type { LeadDetails } from "@/modules/crm/leads";
import { TEMPLATES, type WorkspaceTemplate } from "@/modules/crm/templates";

// What the agent knows about the customer it is talking to (agent writes to the CRM, spec §5.2): the open lead's
// facts so it does not ask again, and for clinics the customer's live appointment requests and whether a
// call-back number must be asked for. Shown in the prompt's data block, never logged.

export type CustomerContext = {
  knownFacts: Record<string, string | number>; // the open lead's facts, any source; {} if none
  appointments?: Array<{
    // CLINIC only: PENDING + upcoming CONFIRMED
    service: string;
    preferredTime: string;
    status: "PENDING" | "CONFIRMED";
    enteredBy: "team" | "assistant";
    confirmedFor?: string; // "YYYY-MM-DD HH:mm" in the workspace zone
  }>;
  needsPhone?: boolean; // CLINIC only: the contact has no PHONE and no WHATSAPP_USER identity
};

const pad = (n: number) => String(n).padStart(2, "0");

function localTime(timeZone: string, at: Date): string {
  const c = wallClock(timeZone, at);
  return `${c.year}-${pad(c.month)}-${pad(c.date)} ${pad(c.hour)}:${pad(c.minute)}`;
}

export async function loadCustomerContext(
  tx: Tx,
  input: { contactId: string; template: WorkspaceTemplate; timeZone: string; now: Date },
): Promise<CustomerContext> {
  const lead = await tx.lead.findFirst({
    where: { contactId: input.contactId, status: { in: ["NEW", "QUALIFIED"] } },
    select: { details: true },
  });
  const knownFacts = Object.fromEntries(Object.entries((lead?.details ?? {}) as LeadDetails).map(([key, fact]) => [key, fact.value]));
  if (!TEMPLATES[input.template].appointments) return { knownFacts };

  const [requests, reachable] = await Promise.all([
    tx.appointmentRequest.findMany({
      where: {
        contactId: input.contactId,
        OR: [{ status: "PENDING" }, { status: "CONFIRMED", confirmedFor: { gte: input.now } }],
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { service: true, preferredTimeText: true, status: true, source: true, confirmedFor: true },
    }),
    tx.contactIdentity.count({ where: { contactId: input.contactId, kind: { in: ["PHONE", "WHATSAPP_USER"] } } }),
  ]);
  // Pending first (what the customer may still change), then confirmed ones, soonest first.
  const rank = (r: (typeof requests)[number]) => (r.status === "PENDING" ? 0 : 1);
  const sorted = [...requests].sort((a, b) => rank(a) - rank(b) || (a.confirmedFor?.getTime() ?? 0) - (b.confirmedFor?.getTime() ?? 0));

  return {
    knownFacts,
    appointments: sorted.map((r) => ({
      service: r.service,
      preferredTime: r.preferredTimeText,
      status: r.status as "PENDING" | "CONFIRMED",
      enteredBy: r.source === "AGENT" ? "assistant" : "team",
      ...(r.confirmedFor ? { confirmedFor: localTime(input.timeZone, r.confirmedFor) } : {}),
    })),
    needsPhone: reachable === 0,
  };
}
