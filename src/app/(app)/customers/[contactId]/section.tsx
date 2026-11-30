/** A white card with a small muted heading and an optional action on the heading's end (mockup ".card"). */
export function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-[14px] border border-black/7 bg-white px-4 py-3.5">
      <header className="mb-2.5 flex min-h-7 items-center justify-between gap-2">
        <h2 className="text-[12.5px] font-semibold text-muted-foreground">{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}
