import { ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import { isIP } from 'net';
import { ACCESS_TOKEN_COOKIE, getJwtSecret } from '../config/security.config';

function normalizeIp(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
}

/**
 * Ekstrak IP client asli secara aman di belakang reverse proxy tepercaya.
 * Hanya membaca header proxy (`cf-connecting-ip` / `x-real-ip`) jika koneksi
 * berasal dari loopback atau daftar `TRUSTED_PROXY_IPS`.
 */
export function extractClientIp(
  req: Record<string, any>,
  trustedProxyIps: Set<string>,
): string {
  const peerIp = normalizeIp(req?.socket?.remoteAddress);
  const isTrustedPeer =
    peerIp === '127.0.0.1' || peerIp === '::1' || trustedProxyIps.has(peerIp);

  if (isTrustedPeer) {
    const cfIp = normalizeIp(
      typeof req?.headers?.['cf-connecting-ip'] === 'string'
        ? req.headers['cf-connecting-ip']
        : '',
    );
    if (cfIp && isIP(cfIp)) return cfIp;

    const realIp = normalizeIp(
      typeof req?.headers?.['x-real-ip'] === 'string'
        ? req.headers['x-real-ip']
        : '',
    );
    if (realIp && isIP(realIp)) return realIp;
  }

  const expressIp = normalizeIp(req?.ip);
  if (expressIp) return expressIp;
  return peerIp || 'unknown';
}

export function buildTrustedProxySet(raw?: string): Set<string> {
  return new Set(
    (raw || '192.168.90.142')
      .split(',')
      .map((s) => normalizeIp(s))
      .filter(Boolean),
  );
}

/**
 * Custom ThrottlerGuard:
 * - Untuk request terotentikasi (JWT valid di cookie/Bearer), rate-limit dilacak
 *   per `user:<id>` agar banyak pengguna di balik 1 WiFi/NAT tidak saling memblokir.
 * - Untuk request anonim (seperti /auth/captcha & /auth/login), dilacak per IP client asli.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  private readonly jwt: JwtService;
  private readonly trustedProxies: Set<string>;

  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storageService: ThrottlerStorage,
    reflector: Reflector,
    config: ConfigService,
  ) {
    super(options, storageService, reflector);
    this.jwt = new JwtService({ secret: getJwtSecret(config) });
    this.trustedProxies = buildTrustedProxySet(
      config.get<string>('TRUSTED_PROXY_IPS'),
    );
  }

  protected async getTracker(req: Record<string, any>): Promise<string> {
    const userId = this.extractUserId(req);
    if (userId !== null) {
      return `user:${userId}`;
    }
    return `ip:${extractClientIp(req, this.trustedProxies)}`;
  }

  protected generateKey(
    context: ExecutionContext,
    suffix: string,
    name: string,
  ): string {
    return super.generateKey(context, suffix, name);
  }

  private extractUserId(req: Record<string, any>): number | null {
    const cookieToken = req?.cookies?.[ACCESS_TOKEN_COOKIE];
    const authHeader =
      typeof req?.headers?.authorization === 'string'
        ? req.headers.authorization
        : '';
    const bearerToken = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';
    const token = cookieToken || bearerToken;
    if (!token) return null;

    try {
      const payload = this.jwt.verify<{ sub?: number }>(token);
      return typeof payload?.sub === 'number' ? payload.sub : null;
    } catch {
      return null;
    }
  }
}
