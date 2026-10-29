import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  getSupabaseAdminConfig,
  SupabaseConfigurationError,
} from "./src/lib/supabase/config.mjs";
import {
  isAdminMutationRequest,
  isSameOriginMutationRequest,
} from "./src/lib/supabase/admin-auth.mjs";

function copyCookies(from: NextResponse, to: NextResponse) {
  for (const cookie of from.cookies.getAll()) {
    to.cookies.set(cookie);
  }
  return to;
}

function unavailableResponse(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: "Administrator authentication is not configured." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  return NextResponse.redirect(
    new URL("/admin/login?error=configuration", request.url),
  );
}

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (path === "/admin/login") {
    return NextResponse.next();
  }

  const isApiRequest = path.startsWith("/api/");
  if (
    isApiRequest &&
    isAdminMutationRequest(request) &&
    !isSameOriginMutationRequest(request)
  ) {
    return NextResponse.json(
      { error: "Cross-origin administrator requests are not allowed." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  let config;
  try {
    config = getSupabaseAdminConfig();
  } catch (error) {
    if (error instanceof SupabaseConfigurationError) {
      return unavailableResponse(request);
    }
    throw error;
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(config.url, config.publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  const { data, error } = await supabase.auth.getClaims();
  if (error) {
    if (isApiRequest) {
      return copyCookies(
        response,
        NextResponse.json(
          { error: "Administrator authentication is temporarily unavailable." },
          { status: 503, headers: { "Cache-Control": "no-store" } },
        ),
      );
    }
    return copyCookies(
      response,
      NextResponse.redirect(new URL("/admin/login", request.url)),
    );
  }

  const userId = data?.claims?.sub;
  if (!userId) {
    if (isApiRequest) {
      return copyCookies(
        response,
        NextResponse.json(
          { error: "Authentication is required." },
          { status: 401, headers: { "Cache-Control": "no-store" } },
        ),
      );
    }
    return copyCookies(
      response,
      NextResponse.redirect(new URL("/admin/login", request.url)),
    );
  }

  if (userId !== config.adminUserId) {
    if (isApiRequest) {
      return copyCookies(
        response,
        NextResponse.json(
          { error: "Administrator access is required." },
          { status: 403, headers: { "Cache-Control": "no-store" } },
        ),
      );
    }
    return copyCookies(
      response,
      NextResponse.redirect(
        new URL("/admin/login?error=forbidden", request.url),
      ),
    );
  }

  return response;
}

export const config = {
  matcher: ["/admin/:path*", "/api/admin/:path*"],
};
