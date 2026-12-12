import "server-only";

import { headers } from "next/headers";
import { after } from "next/server";
import type { NextRequest, NextResponse } from "next/server";

const previewTimingHeader = "x-catwallet-preview-request-id";
const previewTimingRouteHeader = "x-catwallet-preview-route";

const routes = new Set([
  "/dashboard",
  "/transactions",
  "/transactions/new",
  "/budgets",
  "/more",
  "/reports",
]);

export function startPreviewProxyTiming(request: NextRequest) {
  if (process.env.VERCEL_ENV !== "preview") return;
  request.headers.delete(previewTimingHeader);
  request.headers.delete(previewTimingRouteHeader);
  const route = request.nextUrl.pathname;
  if (request.method !== "GET" || !routes.has(route)) return;
  const id = crypto.randomUUID();
  request.headers.set(previewTimingHeader, id);
  request.headers.set(previewTimingRouteHeader, route);
  return { id, route, started: performance.now() };
}

export function finishPreviewProxyTiming(
  timing: ReturnType<typeof startPreviewProxyTiming>,
  response: NextResponse,
  session: "claims" | "missing",
) {
  if (!timing) return;
  const durationMs = Math.round(performance.now() - timing.started);
  response.headers.set(previewTimingHeader, timing.id);
  response.headers.append("Server-Timing", `cw-auth;dur=${durationMs}`);
  console.info(
    JSON.stringify({
      id: timing.id,
      route: timing.route,
      event: "preview-proxy-auth",
      session,
      durationMs,
    }),
  );
}

const queryStages: Readonly<Record<string, string>> = {
  "/auth/v1/user": "auth-user",
  "/auth/v1/.well-known/jwks.json": "auth-claims",
  "/auth/v1/token": "auth-refresh",
  "/rest/v1/profiles": "public-layout",
  "/rest/v1/transactions": "transactions",
  "/rest/v1/accounts": "accounts",
  "/rest/v1/payment_methods": "accounts",
  "/rest/v1/category_budgets": "budgets",
  "/rest/v1/rpc/calculate_total_saved": "reports",
};

async function getPreviewTiming() {
  if (process.env.VERCEL_ENV !== "preview") return;
  const requestHeaders = await headers();
  const id = requestHeaders.get(previewTimingHeader);
  const route = requestHeaders.get(previewTimingRouteHeader);
  if (!route || !routes.has(route) || !id || !/^[0-9a-f-]{36}$/.test(id)) {
    return;
  }
  return { id, route };
}

export async function createPreviewTimedFetch(): Promise<
  typeof fetch | undefined
> {
  const timing = await getPreviewTiming();
  if (!timing) return;
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const stage = Object.hasOwn(queryStages, url.pathname)
      ? queryStages[url.pathname]
      : "supabase-other";
    const started = performance.now();
    const response = await fetch(input, init);
    console.info(
      JSON.stringify({
        ...timing,
        event: "preview-query",
        stage,
        status: response.status,
        durationMs: Math.round(performance.now() - started),
      }),
    );
    return response;
  };
}

export async function observePreviewRender() {
  const timing = await getPreviewTiming();
  if (!timing) return;
  const started = performance.now();
  after(() => {
    console.info(
      JSON.stringify({
        ...timing,
        event: "preview-render-and-stream",
        durationMs: Math.round(performance.now() - started),
      }),
    );
  });
}

export async function startPreviewPageAuthTiming() {
  const timing = await getPreviewTiming();
  const started = performance.now();
  return (
    authenticated: boolean,
    errors: ReadonlyArray<{ code?: string } | null>,
  ) => {
    if (!timing) return;
    let session = authenticated ? "authenticated" : "rejected";
    if (errors.some((error) => error?.code === "user_not_found")) {
      session = "user-not-found";
    }
    console.info(
      JSON.stringify({
        ...timing,
        event: "preview-page-auth",
        session,
        durationMs: Math.round(performance.now() - started),
      }),
    );
  };
}
