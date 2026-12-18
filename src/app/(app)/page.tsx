import { headers } from "next/headers";
import { getHomeSummary } from "@/modules/home/summary";
import { PageRefresher } from "@/shared/ui/page-refresher";
import { HomeSections } from "./home-sections";

/** Home: what is waiting now, today's appointments, what the assistant did, and (owner only) deals. */
export default async function HomePage() {
  const summary = await getHomeSummary(await headers());
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8">
      <PageRefresher />
      <HomeSections summary={summary} />
    </div>
  );
}
