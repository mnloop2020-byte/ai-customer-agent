import { headers } from "next/headers";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { listInvitations, listMembers } from "@/modules/workspaces/members";
import { InviteForm, RowAction } from "./members-actions";

export default async function MembersPage() {
  const requestHeaders = await headers();
  const ctx = await requireWorkspaceContext(requestHeaders);
  const isOwner = ctx.role === "owner";
  const [members, invitations] = await Promise.all([
    listMembers(requestHeaders),
    isOwner ? listInvitations(requestHeaders) : Promise.resolve([]),
  ]);
  const pending = invitations.filter((i) => i.status === "pending" && i.expiresAt > new Date());
  const t = await getTranslations();
  const format = await getFormatter();

  return (
    <div className="mx-auto grid max-w-3xl gap-8 px-6 py-8">
      <header>
        <h1 className="text-xl font-semibold">{t("members.title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("members.subtitle")}</p>
      </header>

      <ul className="divide-y divide-black/5 rounded-xl border border-black/7 bg-white/70">
        {members.map((m) => (
          <li key={m.memberId} className="flex items-center gap-3 px-4 py-3">
            <span className="grid size-8 place-items-center rounded-full bg-accent text-sm font-semibold text-primary" aria-hidden>
              {m.name.trim().charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">
                <bdi>{m.name}</bdi> {m.userId === ctx.userId && <span className="text-muted-foreground">({t("members.you")})</span>}
              </div>
              <div className="truncate text-xs text-muted-foreground" dir="ltr">
                {m.email}
              </div>
            </div>
            <span className="text-xs text-muted-foreground">{t(`roles.${m.role}`)}</span>
            {isOwner && m.role !== "owner" && (
              <RowAction kind="remove" id={m.memberId} confirmText={t("members.confirmRemove", { name: m.name })} />
            )}
          </li>
        ))}
      </ul>

      {isOwner ? (
        <>
          <section className="grid gap-3">
            <h2 className="text-base font-semibold">{t("members.inviteTitle")}</h2>
            <p className="text-sm text-muted-foreground">{t("members.inviteHint")}</p>
            <InviteForm />
          </section>

          <section className="grid gap-3">
            <h2 className="text-base font-semibold">{t("members.pendingTitle")}</h2>
            {pending.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("members.noPending")}</p>
            ) : (
              <ul className="divide-y divide-black/5 rounded-xl border border-black/7 bg-white/70">
                {pending.map((i) => (
                  <li key={i.invitationId} className="flex items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm" dir="ltr">
                        {i.email}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {t("members.expires", { date: format.dateTime(i.expiresAt, { dateStyle: "medium" }) })}
                      </div>
                    </div>
                    <RowAction kind="cancel" id={i.invitationId} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t("members.readOnly")}</p>
      )}
    </div>
  );
}
