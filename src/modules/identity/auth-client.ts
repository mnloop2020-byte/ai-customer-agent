"use client";

import { createAuthClient } from "better-auth/react";

/** Browser-side auth client used by sign-in/up forms. Workspace (organization) client is added in Task 8. */
export const authClient = createAuthClient();
