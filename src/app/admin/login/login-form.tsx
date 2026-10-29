"use client";

import { useActionState } from "react";
import {
  signInAdministrator,
  type AdminLoginState,
} from "./actions";

export default function AdminLoginForm({
  initialError,
}: {
  initialError: string | null;
}) {
  const [state, formAction, isPending] = useActionState<AdminLoginState, FormData>(
    signInAdministrator,
    initialError ? { error: initialError } : null,
  );

  return (
    <form action={formAction} className="mt-7 space-y-5">
      <label className="admin-label">
        Administrator email
        <input
          autoComplete="username"
          className="admin-input mt-2"
          name="email"
          required
          type="email"
        />
      </label>
      <label className="admin-label">
        Password
        <input
          autoComplete="current-password"
          className="admin-input mt-2"
          name="password"
          required
          type="password"
        />
      </label>
      {state?.error ? (
        <p aria-live="polite" className="theme-alert-error rounded-lg border px-4 py-3 text-sm leading-6" role="alert">
          {state.error}
        </p>
      ) : null}
      <button
        className="admin-primary-button w-full"
        disabled={isPending}
        type="submit"
      >
        {isPending ? "Verifying access…" : "Sign in securely"}
      </button>
    </form>
  );
}
