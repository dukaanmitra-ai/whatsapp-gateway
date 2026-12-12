import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';

export type CanonicalRole =
  | 'super_admin'
  | 'sales_rep'
  | 'delivery_lead'
  | 'finance'
  | 'client';

export type GatewayAction =
  | 'session:read'
  | 'session:qr'
  | 'session:pair'
  | 'message:send'
  | 'webhook:simulate';

export interface RbacContract {
  version: string;
  schema: string;
  defaultPolicy: 'deny';
  canonicalRoles: CanonicalRole[];
  legacyRoleMigrationMap: Record<string, CanonicalRole>;
  services: {
    whatsappGateway: Record<CanonicalRole, GatewayAction[]>;
  };
}

export interface VerifiedGatewayCaller {
  sub: string;
  rawRole: string;
  canonicalRole: CanonicalRole;
}

export interface AuthenticatedGatewayRequest extends Request {
  gatewayAuth?: VerifiedGatewayCaller;
}

const CONTRACT_PATH = path.resolve(
  __dirname,
  '../contracts/rbac-contract.v1.json',
);

export const RBAC_CONTRACT: Readonly<RbacContract> = Object.freeze(
  JSON.parse(fs.readFileSync(CONTRACT_PATH, 'utf-8')) as RbacContract,
);

export const CANONICAL_ROLES: ReadonlySet<CanonicalRole> = new Set<CanonicalRole>(
  RBAC_CONTRACT.canonicalRoles,
);

export const LEGACY_ROLE_MIGRATION_MAP: Readonly<Record<string, CanonicalRole>> =
  Object.freeze({ ...RBAC_CONTRACT.legacyRoleMigrationMap });

function b64UrlEncode(input: Buffer | string): string {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, 'utf-8');
  return buf
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function b64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padding = '='.repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(normalized + padding, 'base64');
}

export function getGatewayAuthSecret(): string {
  const secret = (
    process.env.WHATSAPP_GATEWAY_AUTH_SECRET ||
    process.env.JWT_SECRET ||
    ''
  ).trim();
  if (!secret || secret.length < 16) {
    throw new Error(
      'WHATSAPP_GATEWAY_AUTH_SECRET (or JWT_SECRET) must be set and at least 16 characters long.',
    );
  }
  return secret;
}

export function resolveCanonicalRole(rawRole: unknown): CanonicalRole | null {
  if (typeof rawRole !== 'string') {
    return null;
  }
  const normalized = rawRole.trim().toLowerCase();
  if (!normalized) {
    return null;
  }
  if (CANONICAL_ROLES.has(normalized as CanonicalRole)) {
    return normalized as CanonicalRole;
  }
  const mapped = LEGACY_ROLE_MIGRATION_MAP[normalized];
  if (mapped && CANONICAL_ROLES.has(mapped)) {
    return mapped;
  }
  return null;
}

export function canPerformGatewayAction(
  rawRole: unknown,
  action: GatewayAction,
): boolean {
  const canonical = resolveCanonicalRole(rawRole);
  if (!canonical) {
    return false;
  }
  const allowed = RBAC_CONTRACT.services.whatsappGateway[canonical] ?? [];
  return allowed.includes(action);
}

export function signGatewayToken(
  payload: { sub: string; role: string; exp?: number; iat?: number },
  secret?: string,
  expiresInSeconds = 3600,
): string {
  const signingSecret = secret ?? getGatewayAuthSecret();
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    ...payload,
    iat: payload.iat ?? now,
    exp: payload.exp ?? now + expiresInSeconds,
  };
  const headerB64 = b64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadB64 = b64UrlEncode(JSON.stringify(claims));
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = crypto
    .createHmac('sha256', signingSecret)
    .update(signingInput)
    .digest();
  return `${signingInput}.${b64UrlEncode(sig)}`;
}

export function verifyGatewayBearerToken(
  authorizationHeader: string | undefined,
): { ok: true; caller: VerifiedGatewayCaller } | { ok: false; status: 401 | 403; error: string } {
  if (!authorizationHeader || !authorizationHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required. Provide a valid Bearer token.',
    };
  }

  const token = authorizationHeader.slice('Bearer '.length).trim();
  if (!token) {
    return { ok: false, status: 401, error: 'Empty Bearer token.' };
  }

  let secret: string;
  try {
    secret = getGatewayAuthSecret();
  } catch {
    return { ok: false, status: 401, error: 'Gateway authentication secret is not configured.' };
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return { ok: false, status: 401, error: 'Malformed Bearer token.' };
  }

  const [headerB64, payloadB64, sigB64] = parts;
  try {
    const header = JSON.parse(b64UrlDecode(headerB64).toString('utf-8')) as { alg?: string };
    if (header.alg !== 'HS256') {
      return { ok: false, status: 401, error: 'Unsupported token algorithm.' };
    }

    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(`${headerB64}.${payloadB64}`)
      .digest();
    const providedSig = b64UrlDecode(sigB64);
    if (
      expectedSig.length !== providedSig.length ||
      !crypto.timingSafeEqual(expectedSig, providedSig)
    ) {
      return { ok: false, status: 401, error: 'Invalid token signature.' };
    }

    const claims = JSON.parse(b64UrlDecode(payloadB64).toString('utf-8')) as Record<
      string,
      unknown
    >;

    if (typeof claims.exp !== 'number' || claims.exp <= Math.floor(Date.now() / 1000)) {
      return { ok: false, status: 401, error: 'Bearer token has expired.' };
    }

    if (typeof claims.sub !== 'string' || !claims.sub.trim()) {
      return { ok: false, status: 401, error: 'Bearer token missing subject.' };
    }

    const rawRole = typeof claims.role === 'string' ? claims.role.trim().toLowerCase() : '';
    const canonicalRole = resolveCanonicalRole(rawRole);
    if (!canonicalRole) {
      return {
        ok: false,
        status: 403,
        error: `Role '${rawRole}' is not authorized by the canonical RBAC contract.`,
      };
    }

    return {
      ok: true,
      caller: {
        sub: claims.sub.trim(),
        rawRole,
        canonicalRole,
      },
    };
  } catch {
    return { ok: false, status: 401, error: 'Invalid Bearer token.' };
  }
}

export function requireGatewayAction(action: GatewayAction) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const verified = verifyGatewayBearerToken(req.headers.authorization);
    if (!('caller' in verified)) {
      res.status(verified.status).json({ error: verified.error });
      return;
    }

    if (!canPerformGatewayAction(verified.caller.canonicalRole, action)) {
      res.status(403).json({
        error: `Forbidden: role '${verified.caller.canonicalRole}' is not permitted to perform '${action}'.`,
      });
      return;
    }

    (req as AuthenticatedGatewayRequest).gatewayAuth = verified.caller;
    next();
  };
}
