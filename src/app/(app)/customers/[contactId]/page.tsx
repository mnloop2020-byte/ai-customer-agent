import { ChevronLeft, ChevronRight } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { getContact, type ContactDetail } from "@/modules/crm/contacts";
import { getContactConversation } from "@/modules/messaging/staff";
import { TEMPLATES, templateAllowsAppointments } from "@/modules/crm/templates";
import { startOfNextDayIn } from "@/modules/crm/time";
import { getWorkspaceProfile } from "@/modules/crm/workspace-template";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { listMembers } from "@/modules/workspaces/members";
import { AppError } from "@/shared/errors/app-error";
import { AppointmentCard } from "./appointment-card";
import { ConversationPanel } from "./conversation-panel";
import { CustomerHeader } from "./customer-header";
import { FactsCard } from "./facts-card";
import { LeadCard } from "./lead-card";
import { NextStepBar } from "./next-step-bar";
import { NotesCard } from "./notes-card";
import { Timeline } from "./timeline";

export default async function CustomerPage({ params }: { params: Promise<{ contactId: string }> }) {
  const { contactId } = await params;
  const requestHeaders = await headers();
  const ctx = await requireWorkspaceContext(requestHeaders);

  let contact: ContactDetail | null = null;
  try {
    contact = await getContact(requestHeaders, contactId);
  } catch (error) {
    if (!(error instanceof AppError && error.code === "NOT_FOUND")) throw error;
  }
  if (!contact) notFound(); // outside try/catch: notFound() throws

  const [profile, members, conversation, t, locale] = await Promise.all([
    getWorkspaceProfile(ctx),
    listMembers(requestHeaders),
    getContactConversation(requestHeaders, contact.id),
    getTranslations(),
    getLocale(),
  ]);
  const now = new Date();
  const Back = locale === "ar" ? ChevronRight : ChevronLeft;
  const lead = contact.lead;
  const openLead = lead && (lead.status === "NEW" || lead.status === "QUALIFIED") ? lead : null;
  const memberOptions = members.map((m) => ({ memberId: m.memberId, name: m.name }));
  const memberNames = Object.fromEntries(memberOptions.map((m) => [m.memberId, m.name]));
  const myMemberId = members.find((m) => m.userId === ctx.userId)?.memberId ?? null;

  return (
    <div className="grid gap-3.5 px-4 py-5 sm:px-6.5">
      <nav className="flex items-center gap-1 text-xs text-muted-foreground">
        <Link href="/customers" className="inline-flex items-center gap-1 hover:text-foreground">
          <Back className="size-3.5" aria-hidden />
          {t("customers.title")}
        </Link>
      </nav>

      <CustomerHeader
        contact={contact}
        hasConversation={conversation !== null}
        assigneeMemberId={contact.assignee?.memberId ?? null}
        members={memberOptions}
        consent={contact.consent.status}
        isOwner={ctx.role === "owner"}
        timeZone={profile.timeZone}
        now={now}
      />
      <NextStepBar contactId={contact.id} nextStep={contact.nextStep} dueBefore={startOfNextDayIn(profile.timeZone, now)} timeZone={profile.timeZone} />

      <div className="grid gap-3.5 lg:grid-cols-[1.6fr_1fr]">
        <div className="grid content-start gap-3.5">
          {conversation && <ConversationPanel key={conversation.conversationId} conversation={conversation} />}
          <LeadCard contactId={contact.id} lead={lead} timeZone={profile.timeZone} />
          {templateAllowsAppointments(profile.template) && (
            <AppointmentCard
              contactId={contact.id}
              openLeadId={openLead?.id ?? null}
              appointment={contact.latestAppointment}
              timeZone={profile.timeZone}
              now={now}
            />
          )}
          <FactsCard
            fields={TEMPLATES[profile.template].fields}
            details={(openLead?.details ?? {}) as Parameters<typeof FactsCard>[0]["details"]}
            leadId={openLead?.id ?? null}
            currency={openLead?.currency ?? null}
            memberNames={memberNames}
            timeZone={profile.timeZone}
          />
        </div>
        <div className="grid content-start gap-3.5">
          <NotesCard contactId={contact.id} notes={contact.notes} myMemberId={myMemberId} isOwner={ctx.role === "owner"} now={now} />
          <Timeline entries={contact.activity} timeZone={profile.timeZone} now={now} />
        </div>
      </div>
    </div>
  );
}
