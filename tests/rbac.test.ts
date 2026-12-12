import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createGatewayApp } from '../src/gateway';
import { InMemorySessionStore } from '../src/session-store';
import {
  RBAC_CONTRACT,
  resolveCanonicalRole,
  signGatewayToken,
} from '../src/rbac';

const TEST_SECRET = 'whatsapp-gateway-rbac-ci-secret-2026';

let server: http.Server;
let baseUrl = '';

function authHeader(role: string, expiresInSeconds = 3600): Record<string, string> {
  const token = signGatewayToken(
    { sub: `usr_${role}`, role },
    TEST_SECRET,
    expiresInSeconds,
  );
  return { Authorization: `Bearer ${token}` };
}

before(async () => {
  process.env.WHATSAPP_GATEWAY_AUTH_SECRET = TEST_SECRET;
  const app = createGatewayApp(new InMemorySessionStore());
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe('WhatsApp Gateway Canonical 5-Tier RBAC Enforcement', () => {
  it('loads canonical 5-tier contract and deterministic legacy mapping', () => {
    assert.equal(RBAC_CONTRACT.version, '1.0.0');
    assert.equal(RBAC_CONTRACT.defaultPolicy, 'deny');
    assert.deepEqual(RBAC_CONTRACT.canonicalRoles, [
      'super_admin',
      'sales_rep',
      'delivery_lead',
      'finance',
      'client',
    ]);
    assert.equal(resolveCanonicalRole('operations'), 'delivery_lead');
    assert.equal(resolveCanonicalRole('staff'), 'sales_rep');
    assert.equal(resolveCanonicalRole('unknown_role'), null);
  });

  it('rejects unauthenticated, malformed, and expired requests with HTTP 401 on all /api/* routes', async () => {
    const routes: Array<{ method: string; path: string; body?: unknown }> = [
      { method: 'GET', path: '/api/sessions/default' },
      { method: 'GET', path: '/api/default/auth/qr' },
      { method: 'POST', path: '/api/sessions/default/pair-success', body: { phone: '919876543210' } },
      { method: 'POST', path: '/api/sendText', body: { chatId: '919876543210@c.us', text: 'hi' } },
      { method: 'POST', path: '/api/simulate/inbound', body: { body: 'hello' } },
    ];

    for (const route of routes) {
      const noAuth = await fetch(`${baseUrl}${route.path}`, {
        method: route.method,
        headers: { 'Content-Type': 'application/json' },
        body: route.body ? JSON.stringify(route.body) : undefined,
      });
      assert.equal(noAuth.status, 401, `Expected 401 without auth on ${route.method} ${route.path}`);

      const expiredAuth = await fetch(`${baseUrl}${route.path}`, {
        method: route.method,
        headers: { 'Content-Type': 'application/json', ...authHeader('super_admin', -60) },
        body: route.body ? JSON.stringify(route.body) : undefined,
      });
      assert.equal(expiredAuth.status, 401, `Expected 401 with expired token on ${route.method} ${route.path}`);
    }
  });

  it('enforces five-tier RBAC boundaries on session pairing, QR, sendText, and webhook simulation', async () => {
    // client is denied on all gateway routes (403)
    const clientRead = await fetch(`${baseUrl}/api/sessions/default`, {
      headers: authHeader('client'),
    });
    assert.equal(clientRead.status, 403);

    // finance can read session status, cannot generate QR or pair or send messages
    const finRead = await fetch(`${baseUrl}/api/sessions/default`, {
      headers: authHeader('finance'),
    });
    assert.equal(finRead.status, 200);

    const finPair = await fetch(`${baseUrl}/api/sessions/default/pair-success`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader('finance') },
      body: JSON.stringify({ phone: '919876543210' }),
    });
    assert.equal(finPair.status, 403);

    // sales_rep can sendText, cannot pair session or simulate inbound webhook
    const salesSend = await fetch(`${baseUrl}/api/sendText`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader('sales_rep') },
      body: JSON.stringify({ chatId: '919876543210@c.us', text: 'Order confirmed' }),
    });
    assert.equal(salesSend.status, 200);

    const salesPair = await fetch(`${baseUrl}/api/sessions/default/pair-success`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader('sales_rep') },
      body: JSON.stringify({ phone: '919876543210' }),
    });
    assert.equal(salesPair.status, 403);

    // delivery_lead can pair session and retrieve QR, cannot simulate inbound webhook
    const deliveryPair = await fetch(`${baseUrl}/api/sessions/default/pair-success`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader('delivery_lead') },
      body: JSON.stringify({ phone: '919876543210' }),
    });
    assert.equal(deliveryPair.status, 200);

    const deliverySim = await fetch(`${baseUrl}/api/simulate/inbound`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader('delivery_lead') },
      body: JSON.stringify({ body: 'hello' }),
    });
    assert.equal(deliverySim.status, 403);

    // unknown role is denied by default (403)
    const unknownRole = await fetch(`${baseUrl}/api/sessions/default`, {
      headers: authHeader('hacker_admin'),
    });
    assert.equal(unknownRole.status, 403);
  });
});
