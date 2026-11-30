import type { FastifyReply, FastifyRequest } from 'fastify';
import type { SseBroadcasterPort } from '../domain/notification.entity.js';

const MAX_CONNECTIONS_PER_USER = 5;
const HEARTBEAT_MS = 25_000;

interface ClientSocket {
  reply: FastifyReply;
  close: () => void;
}

export class SseConnectionManager implements SseBroadcasterPort {
  private readonly connections = new Map<string, Set<ClientSocket>>();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  private ensureHeartbeat(): void {
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = setInterval(() => {
      for (const [userId, set] of this.connections) {
        for (const client of Array.from(set)) {
          try {
            if (client.reply.raw.writableEnded || client.reply.raw.destroyed) {
              set.delete(client);
              continue;
            }
            client.reply.raw.write(': keepalive\n\n');
          } catch {
            set.delete(client);
          }
        }
        if (set.size === 0) this.connections.delete(userId);
      }
      if (this.connections.size === 0 && this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
    }, HEARTBEAT_MS);
    this.heartbeatTimer.unref?.();
  }

  public registerClient(userId: string, request: FastifyRequest, reply: FastifyReply): void {
    reply.hijack();
    request.raw.setTimeout(0);

    const origin = request.headers.origin;
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      ...(origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' } : {}),
    });

    let set = this.connections.get(userId);
    if (!set) {
      set = new Set();
      this.connections.set(userId, set);
    }

    // Aplicar tope máximo de conexiones por usuario expulsando la más antigua
    while (set.size >= MAX_CONNECTIONS_PER_USER) {
      const oldest = set.values().next().value as ClientSocket | undefined;
      if (!oldest) break;
      oldest.close();
      set.delete(oldest);
    }

    const client: ClientSocket = {
      reply,
      close: () => {
        try {
          if (!reply.raw.writableEnded) reply.raw.end();
        } catch {
          // Ignorar cierre sobre socket ya destruido
        }
      },
    };
    set.add(client);
    this.ensureHeartbeat();

    reply.raw.write(`event: connected\ndata: ${JSON.stringify({ status: 'connected' })}\n\n`);

    const cleanup = () => {
      const current = this.connections.get(userId);
      if (current) {
        current.delete(client);
        if (current.size === 0) this.connections.delete(userId);
      }
    };
    request.raw.on('close', cleanup);
    request.raw.on('error', cleanup);
  }

  public sendToUser(userId: string, eventName: string, payload: unknown): void {
    const set = this.connections.get(userId);
    if (!set || set.size === 0) return;

    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of Array.from(set)) {
      try {
        if (client.reply.raw.writableEnded || client.reply.raw.destroyed) {
          set.delete(client);
          continue;
        }
        client.reply.raw.write(frame);
      } catch {
        set.delete(client);
      }
    }
    if (set.size === 0) this.connections.delete(userId);
  }

  public teardown(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const set of this.connections.values()) {
      for (const client of set) {
        client.close();
      }
    }
    this.connections.clear();
  }
}
