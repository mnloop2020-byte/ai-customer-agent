// Run by tests/unit/normalize-runtime.test.ts with tsx in CommonJS mode — the way `npm run db:seed` runs.
import { normalizePhone } from "@/modules/crm/normalize";

console.log(normalizePhone("0551234567", "SA"));
