import type { IncomingMessage } from "node:http";
import { describe, expect, it } from "vitest";
import { httpSecurity, isAuthorized, isLoopbackHost } from "../../src/mcp.js";

describe("isLoopbackHost", () => {
  it("accepts loopback names", () => {
    expect(isLoopbackHost("127.0.0.1")).toBe(true);
    expect(isLoopbackHost("::1")).toBe(true);
    expect(isLoopbackHost("localhost")).toBe(true);
  });

  it("rejects public binds", () => {
    expect(isLoopbackHost("0.0.0.0")).toBe(false);
    expect(isLoopbackHost("192.168.1.10")).toBe(false);
  });
});

describe("httpSecurity", () => {
  it("allows the bound loopback host and its aliases", () => {
    const security = httpSecurity("127.0.0.1", 8787);
    expect(security.allowedHosts).toContain("127.0.0.1:8787");
    expect(security.allowedHosts).toContain("localhost:8787");
    expect(security.allowedHosts).toContain("[::1]:8787");
    expect(security.allowedOrigins).toContain("http://127.0.0.1:8787");
  });

  it("returns an empty policy for a public bind", () => {
    expect(httpSecurity("0.0.0.0", 8787)).toEqual({});
  });
});

describe("isAuthorized", () => {
  function request(authorization?: string): IncomingMessage {
    return { headers: authorization ? { authorization } : {} } as IncomingMessage;
  }

  it("allows every request when no token is configured", () => {
    expect(isAuthorized(request(), undefined)).toBe(true);
  });

  it("requires the exact bearer token when configured", () => {
    expect(isAuthorized(request("Bearer secret"), "secret")).toBe(true);
    expect(isAuthorized(request("Bearer wrong"), "secret")).toBe(false);
    expect(isAuthorized(request(), "secret")).toBe(false);
  });
});
