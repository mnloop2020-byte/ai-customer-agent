"use server";

// Thin bridges from the CRM screens to the CRM module. Each returns an ActionResult the form translates,
// and refreshes the customer pages. Values the client must not choose (e.g. "the agent said this") are fixed here.

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { LeadStatus } from "@/generated/prisma/client";
import { confirmAppointment, createAppointmentRequest, declineAppointment } from "@/modules/crm/appointments";
import { recordConsent } from "@/modules/crm/consent";
import {
  completeNextStep,
  createContact,
  listContacts,
  setAssignee,
  setNextStep,
  updateContact,
  type ContactList,
} from "@/modules/crm/contacts";
import { contactDeletionSummary, deleteContact, type DeletionSummary } from "@/modules/crm/erase";
import { openLead, setLeadStatus, updateLead, updateLeadDetails } from "@/modules/crm/leads";
import { addNote, deleteNote, editNote } from "@/modules/crm/notes";
import { workspaceInstant } from "@/modules/crm/workspace-template";
import { run, runAction, type ActionResult, type ActionValueResult } from "@/shared/errors/action-result";

/** Every customer page (list and detail) shows CRM data, so refresh them all after a change. */
function refreshCustomers() {
  revalidatePath("/customers", "layout");
}

function refreshAppointments() {
  refreshCustomers();
  revalidatePath("/appointments");
}

/** The next page of the customers list ("Show more"). */
export async function listContactsAction(opts: {
  q?: string;
  leadStatus?: LeadStatus;
  dueToday?: boolean;
  awaitingReply?: boolean;
  needsHuman?: boolean;
  cursor?: string;
}): Promise<ActionValueResult<ContactList>> {
  return runAction(async () => listContacts(await headers(), opts));
}

/** On success the server navigates to the new customer's page (redirect stays outside try/catch). */
export async function createContactAction(input: {
  displayName: string;
  phone?: string;
  email?: string;
  marketingConsent?: boolean;
}): Promise<ActionResult> {
  const result = await runAction(async () => createContact(await headers(), input));
  if (!result.ok) return result;
  refreshCustomers();
  redirect(`/customers/${result.value.contactId}`);
}

export async function updateContactAction(
  contactId: string,
  input: { displayName?: string; phone?: string | null; email?: string | null; preferredLocale?: "ar" | "en" | null },
): Promise<ActionResult> {
  const result = await run(async () => updateContact(await headers(), contactId, input));
  refreshCustomers();
  return result;
}

/** What the confirmation dialog shows (owner only). */
export async function contactDeletionSummaryAction(contactId: string): Promise<ActionValueResult<DeletionSummary>> {
  return runAction(async () => contactDeletionSummary(await headers(), contactId));
}

/**
 * Permanent (owner only). Nothing is revalidated here: that would re-render the page of the deleted customer as
 * "not found" under the dialog. The dialog leaves the page and refreshes every other one.
 */
export async function deleteContactAction(contactId: string, typedName: string): Promise<ActionResult> {
  return run(async () => deleteContact(await headers(), contactId, typedName));
}

export async function setAssigneeAction(contactId: string, memberId: string | null): Promise<ActionResult> {
  const result = await run(async () => setAssignee(await headers(), contactId, memberId));
  refreshCustomers();
  return result;
}

/** `dueAt` is the `datetime-local` text as typed; it is read in the workspace's time zone, not the browser's. */
export async function setNextStepAction(contactId: string, input: { text: string; dueAt: string }): Promise<ActionResult> {
  const result = await run(async () => {
    const h = await headers();
    return setNextStep(h, contactId, { text: input.text, dueAt: await workspaceInstant(h, input.dueAt) });
  });
  refreshCustomers();
  return result;
}

export async function completeNextStepAction(contactId: string): Promise<ActionResult> {
  const result = await run(async () => completeNextStep(await headers(), contactId));
  refreshCustomers();
  return result;
}

export async function openLeadAction(
  contactId: string,
  input: { title: string; valueAmount?: number; expectedCloseAt?: Date },
): Promise<ActionResult> {
  const result = await run(async () => openLead(await headers(), contactId, input));
  refreshCustomers();
  return result;
}

export async function updateLeadAction(
  leadId: string,
  input: { title?: string; valueAmount?: number | null; expectedCloseAt?: Date | null },
): Promise<ActionResult> {
  const result = await run(async () => updateLead(await headers(), leadId, input));
  refreshCustomers();
  return result;
}

export async function setLeadStatusAction(leadId: string, status: LeadStatus, lostReason?: string): Promise<ActionResult> {
  const result = await run(async () => setLeadStatus(await headers(), leadId, status, lostReason));
  refreshCustomers();
  return result;
}

/** Facts entered on screen always come from staff; only the agent (server side) records AGENT facts. */
export async function updateLeadDetailsAction(
  leadId: string,
  facts: Record<string, string | number | null>,
): Promise<ActionResult> {
  const result = await run(async () => updateLeadDetails(await headers(), leadId, facts, { type: "STAFF" }));
  refreshCustomers();
  return result;
}

/** Requests created on screen are MANUAL; AGENT requests come from the agent only. */
export async function createAppointmentRequestAction(
  contactId: string,
  input: { service: string; preferredTimeText: string; leadId?: string },
): Promise<ActionResult> {
  const result = await run(async () =>
    createAppointmentRequest(await headers(), contactId, { ...input, source: "MANUAL" }),
  );
  refreshAppointments();
  return result;
}

/** `confirmedFor` is the `datetime-local` text as typed; it is read in the workspace's time zone, not the browser's. */
export async function confirmAppointmentAction(requestId: string, confirmedFor: string): Promise<ActionResult> {
  const result = await run(async () => {
    const h = await headers();
    return confirmAppointment(h, requestId, await workspaceInstant(h, confirmedFor));
  });
  refreshAppointments();
  return result;
}

export async function declineAppointmentAction(requestId: string, reason?: string): Promise<ActionResult> {
  const result = await run(async () => declineAppointment(await headers(), requestId, reason));
  refreshAppointments();
  return result;
}

export async function addNoteAction(contactId: string, body: string): Promise<ActionResult> {
  const result = await run(async () => addNote(await headers(), contactId, body));
  refreshCustomers();
  return result;
}

export async function editNoteAction(noteId: string, body: string): Promise<ActionResult> {
  const result = await run(async () => editNote(await headers(), noteId, body));
  refreshCustomers();
  return result;
}

export async function deleteNoteAction(noteId: string): Promise<ActionResult> {
  const result = await run(async () => deleteNote(await headers(), noteId));
  refreshCustomers();
  return result;
}

/** Consent changed on screen is recorded as MANUAL (staff heard it from the customer). */
export async function recordConsentAction(contactId: string, status: "GRANTED" | "REVOKED"): Promise<ActionResult> {
  const result = await run(async () => recordConsent(await headers(), contactId, status, "MANUAL"));
  refreshCustomers();
  return result;
}
