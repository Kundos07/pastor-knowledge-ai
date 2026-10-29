export async function authorizeAdministrator({
  createClient,
  adminUserId,
}) {
  if (typeof createClient !== "function" || !adminUserId) {
    return { status: "unavailable" };
  }

  const client = await createClient();
  const { data, error } = await client.auth.getUser();
  if (error) return { status: "unavailable" };
  if (!data.user) return { status: "unauthenticated" };
  if (data.user.id !== adminUserId) return { status: "forbidden" };
  return { status: "authorized", userId: data.user.id };
}

export function createAdminApiHandler(handler, { authorize }) {
  if (typeof handler !== "function" || typeof authorize !== "function") {
    throw new TypeError("An admin handler and authorization function are required.");
  }

  return async function handleAdminRequest(request, ...args) {
    const authorization = await authorize();
    if (authorization.status !== "authorized") {
      const status =
        authorization.status === "unauthenticated"
          ? 401
          : authorization.status === "forbidden"
            ? 403
            : 503;
      return Response.json(
        {
          error:
            status === 401
              ? "Authentication is required."
              : status === 403
                ? "Administrator access is required."
                : "Administrator authentication is unavailable.",
        },
        { status, headers: { "Cache-Control": "no-store" } },
      );
    }

    return handler(request, authorization.userId, ...args);
  };
}

export function isSameOriginMutationRequest(request) {
  const origin = request.headers.get("origin");
  if (!origin || !isAdminMutationRequest(request)) return false;

  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export function isAdminMutationRequest(request) {
  return ["POST", "PUT", "PATCH", "DELETE"].includes(request.method);
}
