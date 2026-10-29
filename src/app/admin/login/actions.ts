"use server";

import { redirect } from "next/navigation";
import { getSupabaseAdminConfig, SupabaseConfigurationError } from "@/lib/supabase/config.mjs";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type AdminLoginState = { error?: string } | null;

export async function signInAdministrator(
  _previousState: AdminLoginState,
  formData: FormData,
): Promise<AdminLoginState> {
  const email = formData.get("email");
  const password = formData.get("password");
  if (
    typeof email !== "string" ||
    typeof password !== "string" ||
    !email.trim() ||
    !password
  ) {
    return { error: "Enter the administrator email and password." };
  }

  let adminUserId: string;
  try {
    ({ adminUserId } = getSupabaseAdminConfig());
  } catch (error) {
    if (error instanceof SupabaseConfigurationError) {
      return { error: "Administrator sign-in is not configured." };
    }
    throw error;
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error || !data.user) {
    return { error: "Sign-in failed. Check your credentials and try again." };
  }
  if (data.user.id !== adminUserId) {
    await supabase.auth.signOut();
    return { error: "This account is not authorized to administer teachings." };
  }

  redirect("/admin");
}

export async function signOutAdministrator() {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signOut();
  if (error) throw new Error("Unable to end the administrator session.");
  redirect("/admin/login");
}
