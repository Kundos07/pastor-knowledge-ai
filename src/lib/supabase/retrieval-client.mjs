export function createSupabaseRetrievalClient({
  createClient,
  url,
  serviceRoleKey,
}) {
  if (
    typeof createClient !== "function" ||
    typeof url !== "string" ||
    !url ||
    typeof serviceRoleKey !== "string" ||
    !serviceRoleKey
  ) {
    throw new TypeError("Valid server-side Supabase retrieval configuration is required.");
  }

  return createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
}
