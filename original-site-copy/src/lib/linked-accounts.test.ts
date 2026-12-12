import { beforeEach, describe, expect, it } from "vitest";
import {
  hasLinkedAccountSession,
  isLinkedAccountSessionExpiredError,
  linkedAccountSessionKey,
  saveLinkedAccountSession,
  removeLinkedAccountSession,
} from "./linked-accounts";

describe("linked account device sessions", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("stores one canonical rotating refresh-token copy", () => {
    saveLinkedAccountSession({
      user: { id: "merchant-a" },
      access_token: "access-token-v2",
      refresh_token: "refresh-token-v2",
      expires_at: 200,
    } as any);

    const key = linkedAccountSessionKey("merchant-a");
    expect(JSON.parse(localStorage.getItem(key) || "{}").refresh_token).toBe("refresh-token-v2");
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(hasLinkedAccountSession("merchant-a")).toBe(true);
  });

  it("migrates a previously sessionStorage-only session to the canonical store", () => {
    const key = linkedAccountSessionKey("merchant-b");
    sessionStorage.setItem(key, JSON.stringify({
      access_token: "old-access",
      refresh_token: "old-refresh",
      expires_at: 100,
      updated_at: 1,
    }));

    saveLinkedAccountSession({
      user: { id: "merchant-b" },
      access_token: "new-access",
      refresh_token: "new-refresh",
      expires_at: 300,
    } as any);

    expect(JSON.parse(localStorage.getItem(key) || "{}").refresh_token).toBe("new-refresh");
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it("removes both legacy and canonical copies when a session is rejected", () => {
    const key = linkedAccountSessionKey("merchant-c");
    localStorage.setItem(key, JSON.stringify({ access_token: "a", refresh_token: "r" }));
    sessionStorage.setItem(key, JSON.stringify({ access_token: "a", refresh_token: "r" }));

    removeLinkedAccountSession("merchant-c");

    expect(localStorage.getItem(key)).toBeNull();
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it("recognizes Supabase AuthSessionMissingError as a rejected device session", () => {
    expect(isLinkedAccountSessionExpiredError({
      name: "AuthSessionMissingError",
      message: "Auth session missing!",
      status: 400,
    })).toBe(true);
  });

  it("recognizes invalid refresh tokens but not temporary network failures", () => {
    expect(isLinkedAccountSessionExpiredError({
      name: "AuthApiError",
      code: "refresh_token_not_found",
      message: "Refresh token not found",
      status: 400,
    })).toBe(true);
    expect(isLinkedAccountSessionExpiredError({
      name: "TypeError",
      message: "Failed to fetch",
    })).toBe(false);
  });
});
