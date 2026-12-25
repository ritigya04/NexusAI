import { afterEach, describe, expect, it, vi } from "vitest";

const navigate = vi.fn();
vi.mock("@/lib/utils", async (orig) => ({ ...(await orig<typeof import("@/lib/utils")>()), hardNavigate: (p: string) => navigate(p) }));

import { ApiError, api } from "@/lib/api";

function respond(status: number, code: string, message: string) {
  return vi.fn(async (url: string) =>
    url.includes("/auth/logout") ? new Response(null, { status: 204 }) : new Response(JSON.stringify({ error: { code, message } }), { status }),
  );
}

describe("401 handling", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    navigate.mockReset();
  });

  it("keeps the user signed in when a non-session request fails (e.g. GitHub rejected a token)", async () => {
    vi.stubGlobal("fetch", respond(400, "github_auth_failed", "GitHub rejected the token."));
    window.history.pushState(null, "", "/github");
    await expect(api.put("/github/connection", { token: "x" })).rejects.toBeInstanceOf(ApiError);
    await new Promise((r) => setTimeout(r, 0));
    expect(navigate).not.toHaveBeenCalled();
  });

  it("ignores a 401 whose code is not a session error", async () => {
    vi.stubGlobal("fetch", respond(401, "invalid_credentials", "Current password is incorrect"));
    window.history.pushState(null, "", "/settings/profile");
    await expect(api.post("/users/me/password", {})).rejects.toThrow("Current password is incorrect");
    await new Promise((r) => setTimeout(r, 0));
    expect(navigate).not.toHaveBeenCalled();
  });

  it("signs out and returns to login when the session itself is invalid", async () => {
    vi.stubGlobal("fetch", respond(401, "unauthenticated", "Session is invalid or expired"));
    window.history.pushState(null, "", "/dashboard");
    await expect(api.get("/documents")).rejects.toBeInstanceOf(ApiError);
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith("/login?next=%2Fdashboard"));
  });
});
