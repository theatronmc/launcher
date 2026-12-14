import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { ApiTransport } from "launcher/main/account/api-transport.ts";
import { ApiError, TransportError } from "launcher/main/account/api-errors.ts";

let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">> | undefined;
afterEach(() => {
  fetchSpy?.mockRestore();
});

function answer(status: number, body: string) {
  fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(body, { status }),
  );
}

async function failure(): Promise<unknown> {
  const transport = new ApiTransport("http://localhost:3000", () =>
    Promise.resolve(),
  );
  return transport.request("/api/servers", {}).catch((error: unknown) => error);
}

describe("ApiTransport refusals", () => {
  test("carry the engine's message from its error envelope", async () => {
    answer(
      402,
      JSON.stringify({
        statusCode: 402,
        error: { message: "Plan limit reached" },
        timestamp: "2026-11-18T00:00:00.000Z",
      }),
    );
    const error = await failure();
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 402, detail: "Plan limit reached" });
  });

  test("have no message when the body is not an envelope", async () => {
    answer(400, "<html>Bad request</html>");
    expect(await failure()).toMatchObject({ status: 400, detail: undefined });
  });

  test("ignore the body of a server error", async () => {
    answer(500, JSON.stringify({ error: "stack trace" }));
    expect(await failure()).toMatchObject({ status: 500, detail: undefined });
  });
});

describe("ApiTransport's origin", () => {
  const transport = () =>
    new ApiTransport("http://localhost:3000", () => Promise.resolve());

  test.each([
    "//elsewhere.example/auth/me",
    "https://elsewhere.example/x",
    "auth/me",
  ])("never sends %s anywhere", async (path) => {
    answer(200, "{}");
    const sent = await transport()
      .request(path)
      .then(
        () => true,
        () => false,
      );
    expect(sent).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("sends nothing once closed, not even the token it held", async () => {
    answer(200, "{}");
    const closing = transport();
    closing.tokens = { accessToken: "access", refreshToken: "refresh" };
    closing.close();
    expect(closing.tokens).toBeNull();
    expect(
      await closing.request("/auth/me").catch((error: unknown) => error),
    ).toBeInstanceOf(TransportError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
