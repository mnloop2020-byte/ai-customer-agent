import { redirect } from "next/navigation";

/** The app opens in the inbox (staff land there after sign-in). */
export default function HomePage() {
  redirect("/inbox");
}
