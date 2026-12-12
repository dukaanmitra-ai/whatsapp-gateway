import assert from 'assert';
import http from 'http';
import { createGatewayApp } from '../src/gateway';
import { signGatewayToken } from '../src/rbac';
import {
  createSessionStore,
  RedisSessionStore,
  type RedisSessionClient,
} from '../src/session-store';

const TEST_AUTH_SECRET = 'whatsapp-gateway-session-store-test-secret';

class FakeRedisClient implements RedisSessionClient {
  private readonly kv = new Map<string, string>();
  private readonly sets = new Map<string, Set<string>>();

  async get(key: string): Promise<string | null> {
    return this.kv.get(key) ?? null;
  }

  async set(key: string, value: string): Promise<string> {
    this.kv.set(key, value);
    return 'OK';
  }

  async del(...keys: string[]): Promise<number> {
    let count = 0;
    for (const k of keys) {
      if (this.kv.delete(k)) count += 1;
    }
    return count;
  }

  async sadd(key: string, ...members: string[]): Promise<number> {
    let set = this.sets.get(key);
    if (!set) {
      set = new Set();
      this.sets.set(key, set);
    }
    let added = 0;
    for (const m of members) {
      if (!set.has(m)) {
        set.add(m);
        added += 1;
      }
    }
    return added;
  }

  async srem(key: string, ...members: string[]): Promise<number> {
    const set = this.sets.get(key);
    if (!set) return 0;
    let removed = 0;
    for (const m of members) {
      if (set.delete(m)) removed += 1;
    }
    return removed;
  }

  async smembers(key: string): Promise<string[]> {
    return Array.from(this.sets.get(key) ?? []);
  }

  async quit(): Promise<string> {
    return 'OK';
  }
}

async function startServer(app: ReturnType<typeof createGatewayApp>): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function run() {
  // 1. Fail-fast in production without REDIS_URL
  assert.throws(
    () => createSessionStore('', 'production'),
    /REDIS_URL/,
    'Production must fail fast without REDIS_URL',
  );
  assert.throws(
    () => createSessionStore('memory', 'production'),
    /REDIS_URL/,
    'Production must fail fast with REDIS_URL=memory',
  );

  // 2. Two independent gateway replicas sharing one RedisSessionStore
  process.env.WHATSAPP_GATEWAY_AUTH_SECRET = TEST_AUTH_SECRET;
  const authHeaders = {
    Authorization: `Bearer ${signGatewayToken(
      { sub: 'usr_session_test', role: 'delivery_lead' },
      TEST_AUTH_SECRET,
    )}`,
  };
  const fakeRedis = new FakeRedisClient();
  const replica1 = await startServer(createGatewayApp(new RedisSessionStore(fakeRedis)));
  const replica2 = await startServer(createGatewayApp(new RedisSessionStore(fakeRedis)));

  try {
    // Generate QR on Replica 1
    const qrRes = await fetch(`${replica1.baseUrl}/api/merchant_42/auth/qr`, {
      headers: authHeaders,
    });
    assert.strictEqual(qrRes.status, 200);
    const qrJson = (await qrRes.json()) as { qr: string };
    assert(qrJson.qr.startsWith('data:image/png;base64,'));

    // Read session state from Replica 2 (simulates load balancer / container restart)
    const statusRes1 = await fetch(`${replica2.baseUrl}/api/sessions/merchant_42`, {
      headers: authHeaders,
    });
    assert.strictEqual(statusRes1.status, 200);
    const session1 = (await statusRes1.json()) as { id: string; status: string; qrCode?: string };
    assert.strictEqual(session1.id, 'merchant_42');
    assert.strictEqual(session1.status, 'SCAN_QR_CODE');
    assert.strictEqual(session1.qrCode, qrJson.qr);

    // Pair on Replica 2, verify CONNECTED state from Replica 1
    const pairRes = await fetch(`${replica2.baseUrl}/api/sessions/merchant_42/pair-success`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ phone: '919900112233' }),
    });
    assert.strictEqual(pairRes.status, 200);

    const statusRes2 = await fetch(`${replica1.baseUrl}/api/sessions/merchant_42`, {
      headers: authHeaders,
    });
    const session2 = (await statusRes2.json()) as { id: string; status: string; phone?: string };
    assert.strictEqual(session2.status, 'CONNECTED');
    assert.strictEqual(session2.phone, '919900112233');

    console.log('✅ WhatsApp Gateway multi-replica Redis SessionStore tests passed!');
  } finally {
    replica1.server.close();
    replica2.server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
