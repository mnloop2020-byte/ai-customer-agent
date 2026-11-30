"use client";

import { organizationClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/** Browser-side auth client used by sign-in/up forms and the workspace switcher. */
export const authClient = createAuthClient({
  plugins: [organizationClient()],
});
