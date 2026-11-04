const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export class SupabaseConfigurationError extends Error {
  constructor(missingVariables) {
    super(`Missing or invalid server configuration: ${missingVariables.join(", ")}`);
    this.name = "SupabaseConfigurationError";
    this.missingVariables = missingVariables;
  }
}

/**
 * @param {Record<string, string | undefined>} [environment]
 * @returns {{ url: string, publishableKey: string }}
 */
export function getSupabasePublicConfig(environment = process.env) {
  const url = environment.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey =
    environment.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  const missingVariables = [];

  if (!url) missingVariables.push("NEXT_PUBLIC_SUPABASE_URL");
  if (!publishableKey) {
    missingVariables.push("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  }

  if (url) {
    try {
      const parsed = new URL(url);
      if (
        parsed.protocol !== "https:" &&
        !(parsed.protocol === "http:" && parsed.hostname === "localhost")
      ) {
        missingVariables.push("NEXT_PUBLIC_SUPABASE_URL");
      }
    } catch {
      missingVariables.push("NEXT_PUBLIC_SUPABASE_URL");
    }
  }

  if (missingVariables.length > 0) {
    throw new SupabaseConfigurationError([...new Set(missingVariables)]);
  }

  return { url, publishableKey };
}

/**
 * @param {Record<string, string | undefined>} [environment]
 * @returns {{ url: string, serviceRoleKey: string }}
 */
export function getSupabaseRetrievalConfig(environment = process.env) {
  const url = environment.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceRoleKey = environment.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const missingVariables = [];

  if (!url) missingVariables.push("NEXT_PUBLIC_SUPABASE_URL");
  if (!serviceRoleKey) missingVariables.push("SUPABASE_SERVICE_ROLE_KEY");

  if (url) {
    try {
      const parsed = new URL(url);
      if (
        parsed.protocol !== "https:" &&
        !(parsed.protocol === "http:" && parsed.hostname === "localhost")
      ) {
        missingVariables.push("NEXT_PUBLIC_SUPABASE_URL");
      }
    } catch {
      missingVariables.push("NEXT_PUBLIC_SUPABASE_URL");
    }
  }

  if (missingVariables.length > 0) {
    throw new SupabaseConfigurationError([...new Set(missingVariables)]);
  }

  return { url, serviceRoleKey };
}

/**
 * @param {Record<string, string | undefined>} [environment]
 * @returns {string}
 */
export function getSupabaseAdminUserId(environment = process.env) {
  const adminUserId = environment.SUPABASE_ADMIN_USER_ID?.trim();
  if (!adminUserId || !UUID_PATTERN.test(adminUserId)) {
    throw new SupabaseConfigurationError(["SUPABASE_ADMIN_USER_ID"]);
  }
  return adminUserId;
}

/**
 * @param {Record<string, string | undefined>} [environment]
 * @returns {{ url: string, publishableKey: string, adminUserId: string }}
 */
export function getSupabaseAdminConfig(environment = process.env) {
  return {
    ...getSupabasePublicConfig(environment),
    adminUserId: getSupabaseAdminUserId(environment),
  };
}
