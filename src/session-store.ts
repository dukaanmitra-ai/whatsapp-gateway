import Redis from 'ioredis';

export interface SessionState {
  id: string;
  status: 'CONNECTED' | 'SCAN_QR_CODE' | 'STARTING' | 'STOPPED';
  qrCode?: string;
  phone?: string;
  updatedAt?: string;
}

export interface SessionStore {
  get(sessionId: string): Promise<SessionState | null>;
  set(session: SessionState): Promise<void>;
  delete(sessionId: string): Promise<void>;
  listIds(): Promise<string[]>;
  close(): Promise<void>;
}

/**
 * Minimal Redis client contract compatible with ioredis and unit-test doubles.
 */
export interface RedisSessionClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ...args: any[]): Promise<any>;
  del(...keys: string[]): Promise<number>;
  sadd(key: string, ...members: string[]): Promise<number>;
  srem(key: string, ...members: string[]): Promise<number>;
  smembers(key: string): Promise<string[]>;
  quit(): Promise<string>;
}

export class InMemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, SessionState>();

  async get(sessionId: string): Promise<SessionState | null> {
    const existing = this.sessions.get(sessionId);
    return existing ? { ...existing } : null;
  }

  async set(session: SessionState): Promise<void> {
    this.sessions.set(session.id, {
      ...session,
      updatedAt: new Date().toISOString(),
    });
  }

  async delete(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
  }

  async listIds(): Promise<string[]> {
    return Array.from(this.sessions.keys());
  }

  async close(): Promise<void> {
    // no-op
  }
}

export class RedisSessionStore implements SessionStore {
  private readonly client: RedisSessionClient;
  private readonly keyPrefix: string;
  private readonly indexKey: string;
  private readonly ttlSeconds: number;

  constructor(
    client: RedisSessionClient,
    options: { keyPrefix?: string; ttlSeconds?: number } = {},
  ) {
    this.client = client;
    this.keyPrefix = options.keyPrefix ?? 'dukaanmitra:wa:session:';
    this.indexKey = `${this.keyPrefix}__index__`;
    this.ttlSeconds = options.ttlSeconds ?? 86400 * 7; // 7 days
  }

  private keyFor(sessionId: string): string {
    return `${this.keyPrefix}${sessionId}`;
  }

  async get(sessionId: string): Promise<SessionState | null> {
    const raw = await this.client.get(this.keyFor(sessionId));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as SessionState;
    } catch {
      return null;
    }
  }

  async set(session: SessionState): Promise<void> {
    const payload: SessionState = {
      ...session,
      updatedAt: new Date().toISOString(),
    };
    await this.client.set(
      this.keyFor(session.id),
      JSON.stringify(payload),
      'EX',
      this.ttlSeconds,
    );
    await this.client.sadd(this.indexKey, session.id);
  }

  async delete(sessionId: string): Promise<void> {
    await this.client.del(this.keyFor(sessionId));
    await this.client.srem(this.indexKey, sessionId);
  }

  async listIds(): Promise<string[]> {
    return this.client.smembers(this.indexKey);
  }

  async close(): Promise<void> {
    await this.client.quit();
  }
}

/**
 * Creates a Redis-backed session store when REDIS_URL is configured.
 * Enforces fail-fast startup in production if REDIS_URL is missing or set to 'memory'.
 * Allows InMemorySessionStore only in non-production development/test environments.
 */
export function createSessionStore(
  redisUrl = process.env.REDIS_URL,
  nodeEnv = process.env.NODE_ENV,
): SessionStore {
  const normalizedUrl = (redisUrl ?? '').trim();
  const isProduction = nodeEnv === 'production';

  if (isProduction && (!normalizedUrl || normalizedUrl.toLowerCase() === 'memory')) {
    throw new Error(
      'REDIS_URL must be configured to a valid Redis URL in production for WhatsApp Gateway session persistence.',
    );
  }

  if (normalizedUrl && normalizedUrl.toLowerCase() !== 'memory') {
    const client = new Redis(normalizedUrl, {
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
    });
    return new RedisSessionStore(client as unknown as RedisSessionClient);
  }

  return new InMemorySessionStore();
}
