import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { ApiEnvVariables, ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import { requireOrgAuth } from "../middleware/auth";

export function createStreamRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();

  router.get("/events", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");

    return streamSSE(c, async (stream) => {
      let closed = false;
      let heartbeat: ReturnType<typeof setInterval> | null = null;
      let unsubscribe: (() => void) | null = null;
      let resolveDone: (() => void) | null = null;

      const teardown = () => {
        if (closed) return;
        closed = true;
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = null;
        }
        unsubscribe?.();
        unsubscribe = null;
        resolveDone?.();
      };

      const safeWrite = (event: string, data: string) => {
        if (closed) return;
        void stream.writeSSE({ event, data }).catch(() => {
          teardown();
        });
      };

      await stream
        .writeSSE({
          event: "connected",
          data: JSON.stringify(makeStreamEvent(actor.organizationId, "connected")),
        })
        .catch(() => {
          teardown();
        });
      if (closed) return;

      unsubscribe = api.events.subscribe(actor.organizationId, (event) => {
        safeWrite(event.type, JSON.stringify(event));
      });

      heartbeat = setInterval(() => {
        safeWrite("heartbeat", JSON.stringify(makeStreamEvent(actor.organizationId, "heartbeat")));
      }, 25_000);

      await new Promise<void>((resolve) => {
        resolveDone = resolve;
        stream.onAbort(() => {
          teardown();
        });
      });
    });
  });

  return router;
}
