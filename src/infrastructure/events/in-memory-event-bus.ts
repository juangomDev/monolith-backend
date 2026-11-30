import type {
  DomainEventHandler,
  DomainEventMap,
  DomainEventName,
  EventBusPort,
} from '../../core/ports/event-bus.port.js';
import type { LoggerPort } from '../../core/ports/system.ports.js';

export class InMemoryEventBus implements EventBusPort {
  private readonly handlers = new Map<DomainEventName, Set<DomainEventHandler<any>>>();

  constructor(private readonly logger?: LoggerPort) {}

  public emit<K extends DomainEventName>(event: K, payload: DomainEventMap[K]): void {
    const listeners = this.handlers.get(event);
    if (!listeners || listeners.size === 0) return;

    for (const handler of Array.from(listeners)) {
      try {
        const result = handler(payload);
        if (result && typeof (result as Promise<void>).catch === 'function') {
          (result as Promise<void>).catch((err) => {
            this.logger?.error({ err, event }, 'Error en listener asíncrono de EventBus');
          });
        }
      } catch (err) {
        this.logger?.error({ err, event }, 'Error en listener síncrono de EventBus');
      }
    }
  }

  public on<K extends DomainEventName>(event: K, handler: DomainEventHandler<K>): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler);
    return () => this.off(event, handler);
  }

  public off<K extends DomainEventName>(event: K, handler: DomainEventHandler<K>): void {
    this.handlers.get(event)?.delete(handler);
  }

  public removeAllListeners(): void {
    this.handlers.clear();
  }
}
