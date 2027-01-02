import { EventEmitter } from "node:events";
import type { StreamEvent } from "@stepfield/contracts";

/**
 * Lightweight per-org pub/sub event bus backing SSE live streams in `apps/app`.
 * Worker events are forwarded to API replicas using Redis Pub/Sub in split mode.
 */
export class StepfieldEventBus {
  private readonly emitter = new EventEmitter();

  constructor(private readonly forward?: (event: StreamEvent) => void) {
    // Allow >500 concurrent SSE clients per org across high-traffic workspaces.
    this.emitter.setMaxListeners(0);
  }

  publish(event: StreamEvent): void {
    this.forward?.(event);
    this.emitter.emit(`org:${event.organizationId}`, event);
  }

  /** Delivers an event received from Redis Pub/Sub locally without re-forwarding. */
  emitLocal(event: StreamEvent): void {
    this.emitter.emit(`org:${event.organizationId}`, event);
  }

  subscribe(organizationId: string, listener: (event: StreamEvent) => void): () => void {
    const channel = `org:${organizationId}`;
    this.emitter.on(channel, listener);
    return () => {
      this.emitter.off(channel, listener);
    };
  }
}

export function makeStreamEvent(
  organizationId: string,
  type: StreamEvent["type"],
  payload: Record<string, unknown> = {},
): StreamEvent {
  return {
    type,
    organizationId,
    timestamp: new Date().toISOString(),
    payload,
  };
}
