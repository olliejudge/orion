import { describe, expect, it } from "vitest";
import { login, session } from "./adapter";

const answering = (status: number, body?: unknown): { f: typeof fetch; calls: [string, RequestInit | undefined][] } => {
  const calls: [string, RequestInit | undefined][] = [];
  const f = ((url: string, init?: RequestInit) => {
    calls.push([url, init]);
    return Promise.resolve(new Response(body === undefined ? null : JSON.stringify(body), { status }));
  }) as typeof fetch;
  return { f, calls };
};

describe("login", () => {
  it("posts the password as JSON and reads the server's answer", async () => {
    const ok = answering(204);
    expect(await login("correct horse battery", ok.f)).toBe("ok");
    const [url, init] = ok.calls[0] ?? [];
    expect(url).toBe("/api/city/login");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ password: "correct horse battery" });
    expect(await login("x", answering(401).f)).toBe("wrong");
    expect(await login("x", answering(429).f)).toBe("busy");
    expect(await login("x", answering(503).f)).toBe("unset");
    expect(await login("x", answering(403).f)).toBe("failed");
    expect(await login("x", (() => Promise.reject(new Error("offline"))) as typeof fetch)).toBe("failed");
  });

  it("reads the session, or null without a city feed", async () => {
    expect(await session(answering(200, { private: false, loginEnabled: true, reportEnabled: false }).f)).toEqual({ private: false, loginEnabled: true, reportEnabled: false });
    expect(await session(answering(404).f)).toBeNull();
  });
});
