import "server-only";
import { authorizeAdministrator } from "./admin-auth.mjs";
import {
  getSupabaseAdminConfig,
  SupabaseConfigurationError,
} from "./config.mjs";
import { createSupabaseServerClient } from "./server";

export async function authorizeCurrentAdministrator() {
  try {
    const { adminUserId } = getSupabaseAdminConfig();
    return await authorizeAdministrator({
      createClient: createSupabaseServerClient,
      adminUserId,
    });
  } catch (error) {
    if (error instanceof SupabaseConfigurationError) {
      return { status: "unavailable" as const };
    }
    throw error;
  }
}
