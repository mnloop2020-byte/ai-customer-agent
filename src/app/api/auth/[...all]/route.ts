import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/modules/identity/auth";

// All Better Auth endpoints: /api/auth/sign-in/email, /api/auth/verify-email, ...
export const { GET, POST } = toNextJsHandler(auth);
