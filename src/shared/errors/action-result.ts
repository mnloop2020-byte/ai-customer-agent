import { AppError, type AppErrorCode } from "@/shared/errors/app-error";
import { logger } from "@/shared/logging/logger";

/**
 * What a server action returns to the form: serializable, and translatable by `code`.
 * `existingId` is set on CONFLICT when the error names the existing record (e.g. a duplicate customer),
 * so the form can link to it.
 */
export type ActionFailure = { ok: false; code: AppErrorCode | "INTERNAL"; existingId?: string };
export type ActionResult = { ok: true } | ActionFailure;
export type ActionValueResult<T> = { ok: true; value: T } | ActionFailure;

/** Runs a module function and returns its value, or a failure the form can translate. */
export async function runAction<T>(fn: () => Promise<T>): Promise<ActionValueResult<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    if (error instanceof AppError) {
      // AppError's message is its code unless the module put the existing record's id there (CONFLICT only).
      const existingId = error.code === "CONFLICT" && error.message !== error.code ? error.message : undefined;
      return existingId ? { ok: false, code: error.code, existingId } : { ok: false, code: error.code };
    }
    logger.error({ err: error }, "server action failed");
    return { ok: false, code: "INTERNAL" };
  }
}

/** Same as runAction, for actions that return nothing to the form. */
export async function run(fn: () => Promise<unknown>): Promise<ActionResult> {
  const result = await runAction(fn);
  return result.ok ? { ok: true } : result;
}
