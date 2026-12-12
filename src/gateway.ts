import express, { Express, Request, Response } from 'express';
import cors from 'cors';
import qrcode from 'qrcode';
import axios from 'axios';
import {
  createSessionStore,
  SessionState,
  SessionStore,
} from './session-store';
import { requireGatewayAction } from './rbac';

const PORT = process.env.PORT || process.env.OPENWA_PORT || 2785;
const CORE_ENGINE_WEBHOOK = process.env.CORE_WEBHOOK_URL || 'http://localhost:3000/whatsapp/openwa/webhook';
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

export function createGatewayApp(sessionStore: SessionStore): Express {
  const app = express();

  app.use(cors());
  app.use(express.json());

  /**
   * Health check & Info
   */
  app.get('/health', async (_req: Request, res: Response) => {
    try {
      const activeSessions = await sessionStore.listIds();
      res.json({
        status: 'online',
        gateway: 'DukaanMitra OpenWA Gateway',
        version: '1.0.0',
        port: PORT,
        coreEngineWebhook: CORE_ENGINE_WEBHOOK,
        activeSessions,
      });
    } catch {
      res.status(503).json({
        status: 'degraded',
        gateway: 'DukaanMitra OpenWA Gateway',
        error: 'Session store unavailable',
      });
    }
  });

  /**
   * OpenWA Compatible Session Status Endpoint:
   * GET /api/sessions/:sessionId
   */
  app.get('/api/sessions/:sessionId', requireGatewayAction('session:read'), async (req: Request, res: Response) => {
    try {
      const { sessionId } = req.params;
      const session = (await sessionStore.get(sessionId)) || {
        id: sessionId,
        status: 'STOPPED' as const,
      };
      res.json(session);
    } catch {
      res.status(503).json({ error: 'Session store unavailable' });
    }
  });

  /**
   * OpenWA Compatible QR Code Retrieval Endpoint:
   * GET /api/:sessionId/auth/qr
   */
  app.get('/api/:sessionId/auth/qr', requireGatewayAction('session:qr'), async (req: Request, res: Response) => {
    const { sessionId } = req.params;
    try {
      let session: SessionState = (await sessionStore.get(sessionId)) || {
        id: sessionId,
        status: 'SCAN_QR_CODE',
      };

      const rawQr = `dukaanmitra:session:${sessionId}:${Date.now()}`;
      const qrDataUrl = await qrcode.toDataURL(rawQr);
      session = { ...session, status: 'SCAN_QR_CODE', qrCode: qrDataUrl };
      await sessionStore.set(session);

      if (req.query.format === 'image') {
        const base64Data = qrDataUrl.replace(/^data:image\/png;base64,/, '');
        const img = Buffer.from(base64Data, 'base64');
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': img.length,
        });
        return res.end(img);
      }

      res.json({ qr: qrDataUrl });
    } catch {
      res.status(500).json({ error: 'Failed to generate QR code' });
    }
  });

  /**
   * Simulate / Trigger WhatsApp Pairing Success
   */
  app.post('/api/sessions/:sessionId/pair-success', requireGatewayAction('session:pair'), async (req: Request, res: Response) => {
    if (IS_PRODUCTION) {
      return res.status(403).json({ error: 'Simulated pairing is disabled in production.' });
    }
    const { sessionId } = req.params;
    const phone = req.body.phone || '919876543210';
    const existing = (await sessionStore.get(sessionId)) || {
      id: sessionId,
      status: 'CONNECTED' as const,
    };
    const updated: SessionState = {
      ...existing,
      id: sessionId,
      status: 'CONNECTED',
      phone,
      qrCode: undefined,
    };
    await sessionStore.set(updated);

    res.json({ success: true, session: updated });
  });

  /**
   * OpenWA Compatible Send Text Message Endpoint:
   * POST /api/sendText
   */
  app.post('/api/sendText', requireGatewayAction('message:send'), (req: Request, res: Response) => {
    const { chatId, text, session: sessionId = 'default' } = req.body;
    if (!chatId || !text) {
      return res.status(400).json({ error: 'Missing chatId or text' });
    }

    console.log(`[OpenWA Gateway] Outbound message to ${chatId} (Session: ${sessionId}): "${text}"`);
    res.json({
      id: `wamid_DM_${Date.now()}`,
      status: 'SENT',
      to: chatId,
      text,
      timestamp: Date.now(),
    });
  });

  /**
   * Simulate Incoming Customer Message:
   * Useful for local testing, tests, and CLI demos
   * POST /api/simulate/inbound
   */
  app.post('/api/simulate/inbound', requireGatewayAction('webhook:simulate'), async (req: Request, res: Response) => {
    const { from = '919876543210@c.us', body, type = 'chat', pushname = 'Demo Customer', mediaUrl } = req.body;

    const webhookPayload = {
      event: 'message',
      session: 'default',
      payload: {
        id: `wamid_IN_${Date.now()}`,
        timestamp: Math.floor(Date.now() / 1000),
        from,
        to: '918888888888@c.us',
        body,
        type,
        hasMedia: type !== 'chat',
        mediaUrl,
        sender: { pushname },
      },
    };

    try {
      const coreRes = await axios.post(CORE_ENGINE_WEBHOOK, webhookPayload);
      res.json({ success: true, deliveredToCore: true, coreResponse: coreRes.data });
    } catch (err: any) {
      res.status(502).json({
        success: false,
        error: `Core engine webhook failed: ${err.message}`,
        payload: webhookPayload,
      });
    }
  });

  return app;
}

if (require.main === module) {
  const sessionStore = createSessionStore();
  const app = createGatewayApp(sessionStore);

  if (!IS_PRODUCTION) {
    (async () => {
      try {
        const existing = await sessionStore.get('default');
        if (!existing) {
          const defaultQr = await qrcode.toDataURL('DUKAANMITRA_WHATSAPP_CONNECT_DEMO_QR');
          await sessionStore.set({
            id: 'default',
            status: 'SCAN_QR_CODE',
            qrCode: defaultQr,
          });
        }
      } catch {
        // ignore dev QR startup error
      }
    })();
  }

  const server = app.listen(PORT, () => {
    console.log(`🟢 DukaanMitra OpenWA Gateway listening on port ${PORT}`);
    console.log(`📡 Inbound Webhook forwarder target: ${CORE_ENGINE_WEBHOOK}`);
    console.log(`📱 QR Pairing URL: http://localhost:${PORT}/api/default/auth/qr?format=image`);
  });

  process.on('SIGTERM', async () => {
    server.close(async () => {
      await sessionStore.close();
      process.exit(0);
    });
  });
}
