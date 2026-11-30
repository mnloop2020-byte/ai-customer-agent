import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { NewCustomerForm } from "./new-customer-form";

export default async function NewCustomerPage() {
  const t = await getTranslations();
  // The "back" chevron points toward the start of the line in either direction.
  const Back = (await getLocale()) === "ar" ? ChevronRight : ChevronLeft;

  return (
    <div className="mx-auto grid max-w-xl gap-6 px-4 py-6 sm:px-6">
      <nav>
        <Link href="/customers" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <Back className="size-3.5" aria-hidden />
          {t("customers.title")}
        </Link>
      </nav>
      <header>
        <h1 className="text-xl font-semibold">{t("newCustomer.title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("newCustomer.subtitle")}</p>
      </header>
      <NewCustomerForm />
    </div>
  );
}
