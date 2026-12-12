import { it, vi, expect, afterEach } from "vitest";
import {
  startPreviewProxyTiming,
  finishPreviewProxyTiming,
  createPreviewTimedFetch,
  observePreviewRender,
  startPreviewPageAuthTiming,
} from "@/lib/supabase/preview-timing";
const h = vi.hoisted(() => new Headers());
vi.mock("next/headers", () => ({ headers: async () => h }));
vi.mock("next/server", () => ({ after: (done: () => void) => done() }));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const k of [...h.keys()]) h.delete(k);
});
it("does not instrument production or accept a forged correlation id", async () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  vi.stubEnv("VERCEL_ENV", "production");
  expect(startPreviewProxyTiming({} as never)).toBeUndefined();
  finishPreviewProxyTiming(undefined, {} as never, "missing");
  await observePreviewRender();
  (await startPreviewPageAuthTiming())(false, []);
  expect(await createPreviewTimedFetch()).toBeUndefined();
  vi.stubEnv("VERCEL_ENV", "preview");
  for (const [method, pathname] of [
    ["GET", "/private"],
    ["POST", "/reports"],
  ]) {
    h.set("x-catwallet-preview-request-id", "fake");
    expect(
      startPreviewProxyTiming({
        method,
        nextUrl: { pathname },
        headers: h,
      } as never),
    ).toBeUndefined();
    expect(h.has("x-catwallet-preview-request-id")).toBe(false);
  }
  for (const route of ["", "/private", "/reports"]) {
    h.set("x-catwallet-preview-route", route);
    expect(await createPreviewTimedFetch()).toBeUndefined();
    h.set("x-catwallet-preview-request-id", "bad");
    expect(await createPreviewTimedFetch()).toBeUndefined();
  }
  expect(info).not.toHaveBeenCalled();
});
it("correlates preview stages without logging URLs, request data or identities", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 204 })),
  );
  const timing = startPreviewProxyTiming({
    method: "GET",
    nextUrl: { pathname: "/reports" },
    headers: h,
  } as never);
  const response = new Response();
  finishPreviewProxyTiming(timing, response as never, "claims");
  expect(response.headers.get("Server-Timing")).toContain("cw-auth");
  expect(response.headers.get("x-catwallet-preview-request-id")).toBe(
    timing?.id,
  );
  const read = await createPreviewTimedFetch();
  await read!(
    new Request("https://example.test/rest/v1/transactions?private-field=demo"),
  );
  await read!("https://example.test/private-field");
  await observePreviewRender();
  const log = await startPreviewPageAuthTiming();
  log(true, [null]);
  log(false, []);
  log(false, [{ code: "user_not_found" }]);
  const logs = info.mock.calls.map(([entry]) => JSON.parse(entry));
  expect(logs.every((item) => item.id === timing?.id)).toBe(true);
  expect(logs.map((item) => item.stage ?? item.session ?? item.event)).toEqual([
    "claims",
    "transactions",
    "supabase-other",
    "preview-render-and-stream",
    "authenticated",
    "rejected",
    "user-not-found",
  ]);
  expect(JSON.stringify(logs)).not.toContain("private-field");
});
