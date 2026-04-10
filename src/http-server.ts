// ----------------------------
// HTTP TRANSPORT (SSE + Streamable HTTP)
// ----------------------------
//
// Split out from index.ts so the Express app can be built in tests without
// binding to a port and so the fail-closed startup checks can be asserted
// directly.

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import express, { NextFunction, Request, Response, type Express } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { randomUUID, timingSafeEqual } from 'node:crypto';

import { createServer } from './server.js';

/**
 * Hard limits on HTTP resource usage. These numbers are deliberately small —
 * the MCP surface only accepts small JSON-RPC bodies and holds long-lived SSE
 * streams, so a large body or an exploding session count almost always means
 * abuse.
 */
export const HTTP_BODY_LIMIT = '256kb';
export const MAX_CONCURRENT_SESSIONS = 64;
export const RATE_LIMIT_WINDOW_MS = 60_000;
export const RATE_LIMIT_MAX_REQUESTS = 120;

// Minimum length for BEARER_TOKEN, in characters. 32 bytes of random hex gives
// 128 bits of entropy, which is the floor for anything guarding financial data.
export const MIN_BEARER_TOKEN_LENGTH = 32;

/**
 * Raw CLI/env input to the HTTP layer. Nothing is trusted yet.
 */
export interface RawHttpOptions {
  enableWrite: boolean;
  enableDestructive: boolean;
  enableBearer: boolean;
  insecureNoAuth: boolean;
  host?: string;
  port?: number;
  bearerToken?: string;
}

/**
 * Validated, ready-to-use HTTP config. Only `resolveHttpConfig` produces this.
 */
export interface ResolvedHttpConfig {
  enableWrite: boolean;
  enableDestructive: boolean;
  host: string;
  port: number;
  /** undefined iff insecureNoAuth is true */
  bearerToken: string | undefined;
  insecureNoAuth: boolean;
}

/**
 * Thrown when the raw options would produce an unsafe HTTP server (missing
 * token, short token, insecure bind, etc). The caller catches this and exits.
 */
export class HttpConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HttpConfigError';
  }
}

/**
 * Fail-closed validation. Refuses any configuration that would expose the MCP
 * surface unauthenticated on a non-loopback interface, or that would accept a
 * weak bearer token.
 */
export function resolveHttpConfig(raw: RawHttpOptions): ResolvedHttpConfig {
  const host = raw.host ?? '127.0.0.1';
  const port = raw.port ?? 3000;

  if (raw.insecureNoAuth) {
    if (raw.enableBearer && raw.bearerToken) {
      // Non-fatal: the user asked for insecure mode but also set a token. Tell
      // them we're honoring insecure mode so behavior matches documentation.
      process.stderr.write(
        'WARNING: --insecure-no-auth set; BEARER_TOKEN will be IGNORED and endpoints will be public.\n'
      );
    }
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
      throw new HttpConfigError(
        `--insecure-no-auth is only allowed with --host 127.0.0.1 / localhost / ::1 (got ${host}). ` +
          'Refusing to bind an unauthenticated MCP server to a non-loopback interface. ' +
          'Exposing this server without auth grants full access to your Actual Budget data.'
      );
    }
    return {
      enableWrite: raw.enableWrite,
      enableDestructive: raw.enableDestructive,
      host,
      port,
      bearerToken: undefined,
      insecureNoAuth: true,
    };
  }

  if (!raw.bearerToken) {
    throw new HttpConfigError(
      'BEARER_TOKEN environment variable is required for HTTP transport. ' +
        'Set it to at least 32 random characters, or pass --insecure-no-auth ' +
        'to explicitly opt out (only allowed on loopback).'
    );
  }

  if (raw.bearerToken.length < MIN_BEARER_TOKEN_LENGTH) {
    throw new HttpConfigError(
      `BEARER_TOKEN must be at least ${MIN_BEARER_TOKEN_LENGTH} characters long (got ${raw.bearerToken.length}). ` +
        'Generate one with: openssl rand -hex 32'
    );
  }

  return {
    enableWrite: raw.enableWrite,
    enableDestructive: raw.enableDestructive,
    host,
    port,
    bearerToken: raw.bearerToken,
    insecureNoAuth: false,
  };
}

/**
 * Constant-time bearer-token comparison. Exported for direct unit testing.
 * Handles length mismatches explicitly so timingSafeEqual never throws.
 */
export function verifyBearerToken(presented: string, expected: string): boolean {
  const a = Buffer.from(presented, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) {
    // timingSafeEqual requires equal lengths. A length difference is itself a
    // distinguishable signal, but the token length is already known to any
    // caller who possesses a valid token, so this leak is acceptable.
    return false;
  }
  return timingSafeEqual(a, b);
}

/**
 * Build the bearer-auth middleware. `config.bearerToken` being undefined
 * means we're in insecureNoAuth mode and the middleware is a passthrough.
 */
function buildBearerAuth(config: ResolvedHttpConfig) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (config.insecureNoAuth) {
      next();
      return;
    }

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Bearer token required' });
      return;
    }

    const token = authHeader.substring(7);
    if (!verifyBearerToken(token, config.bearerToken!)) {
      res.status(401).json({ error: 'Invalid bearer token' });
      return;
    }

    next();
  };
}

/**
 * A handle returned from `createHttpApp` — contains the Express app plus the
 * live session maps so tests and SIGINT handlers can drain them.
 */
export interface HttpAppHandle {
  app: Express;
  config: ResolvedHttpConfig;
  legacySseConnections: Map<string, { server: Server; transport: SSEServerTransport }>;
  streamableSessions: Map<string, { server: Server; transport: StreamableHTTPServerTransport }>;
  shutdown: () => void;
}

const toErrorMessage = (value: unknown): string =>
  value instanceof Error ? `${value.name}: ${value.message}` : String(value);

/**
 * Build the Express app for HTTP transport. Does NOT call `app.listen`; the
 * caller is responsible for binding the port so that tests can use ephemeral
 * ports and the startup path can add its own logging.
 */
export function createHttpApp(config: ResolvedHttpConfig): HttpAppHandle {
  const app = express();

  // Reason (audit F10): helmet sets conservative security headers
  // (X-Content-Type-Options, Referrer-Policy, X-Frame-Options, HSTS when TLS
  // terminates upstream). The MCP surface is not a browser app so we don't
  // need CSP — disabled here to avoid breaking API clients that receive
  // error pages.
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-site' },
    })
  );

  // Reason (audit F3): bound the JSON body. MCP messages are tiny; anything
  // over 256kb is either misuse or an attack trying to pin the event loop
  // with a slow parse.
  app.use(express.json({ limit: HTTP_BODY_LIMIT }));

  // Reason (audit F10): reject cross-origin requests before they reach the
  // MCP handlers. Clients that need CORS can put a reverse proxy in front.
  // A bare MCP server should never be embedded in a browser.
  app.use((req: Request, res: Response, next: NextFunction): void => {
    const origin = req.headers.origin;
    if (origin) {
      // Allow only same-origin (curl, Claude Desktop, MCP Inspector over
      // loopback don't send Origin at all). Any browser Origin is rejected.
      res.status(403).json({ error: 'Cross-origin requests are not allowed' });
      return;
    }
    next();
  });

  // Reason (audit F3): rate-limit every request. 120 req/min per IP is
  // generous for real MCP workloads (Claude tool calls are bursty but
  // nowhere near this) and harsh on brute-force token guessing.
  const limiter = rateLimit({
    windowMs: RATE_LIMIT_WINDOW_MS,
    limit: RATE_LIMIT_MAX_REQUESTS,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    // Trust req.ip; index.ts binds to a specific host so X-Forwarded-For is
    // not honored by default.
    message: { error: 'Too many requests' },
  });
  app.use(limiter);

  const bearerAuth = buildBearerAuth(config);

  const legacySseConnections = new Map<string, { server: Server; transport: SSEServerTransport }>();
  const streamableSessions = new Map<string, { server: Server; transport: StreamableHTTPServerTransport }>();

  // Reason (audit F3): cap total concurrent sessions across both transports.
  // Without this, each new SSE connection creates an Actual Budget Server
  // instance and holds it forever; an attacker (or a buggy client in a
  // reconnect loop) can exhaust memory.
  const totalSessions = (): number => legacySseConnections.size + streamableSessions.size;
  const enforceSessionCap = (res: Response): boolean => {
    if (totalSessions() >= MAX_CONCURRENT_SESSIONS) {
      res.status(503).json({ error: 'Server at capacity, try again later' });
      return false;
    }
    return true;
  };

  const parseSessionHeader = (value: string | string[] | undefined): string | undefined => {
    if (!value) return undefined;
    return Array.isArray(value) ? value[0] : value;
  };

  app.get(['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/sse'], (_req, res) => {
    res.status(404).json({ error: 'OAuth metadata not configured for this server' });
  });
  app.get(['/sse/.well-known/oauth-authorization-server'], (_req, res) => {
    res.status(404).json({ error: 'OAuth metadata not configured for this server' });
  });

  const handleLegacySse = (_req: Request, res: Response): void => {
    if (!enforceSessionCap(res)) return;
    const connectionId = randomUUID();
    const connServer = createServer({ enableWrite: config.enableWrite, enableDestructive: config.enableDestructive });
    // Reason (audit F11): session id goes in a path segment, not a query
    // string, so it stops showing up in access logs, proxy logs, and browser
    // history.
    const sseTransport = new SSEServerTransport(`/messages/${connectionId}`, res);
    legacySseConnections.set(connectionId, { server: connServer, transport: sseTransport });

    connServer.connect(sseTransport).then(() => {
      process.stderr.write(`Legacy SSE connection established (connectionId ${connectionId})\n`);
    });

    res.on('close', () => {
      legacySseConnections.delete(connectionId);
      connServer.close();
    });
  };

  app.get('/sse', bearerAuth, handleLegacySse);

  const streamablePaths = ['/', '/mcp'];

  app.all(streamablePaths, bearerAuth, async (req: Request, res: Response) => {
    const sessionHeader = parseSessionHeader(req.headers['mcp-session-id']);
    if (req.method === 'GET' && !sessionHeader && req.headers.accept?.includes('text/event-stream')) {
      handleLegacySse(req, res);
      return;
    }
    const requestLabel = `${req.method} ${req.path}`;
    try {
      let session = sessionHeader ? streamableSessions.get(sessionHeader) : undefined;

      if (!session) {
        if (req.method === 'POST' && isInitializeRequest(req.body)) {
          if (!enforceSessionCap(res)) return;
          const remoteAddress = req.ip ?? req.socket.remoteAddress ?? 'unknown';
          const sessionServer = createServer({
            enableWrite: config.enableWrite,
            enableDestructive: config.enableDestructive,
          });
          const streamableTransport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            onsessioninitialized: (sessionId) => {
              streamableSessions.set(sessionId, { server: sessionServer, transport: streamableTransport });
              console.info(`Streamable HTTP session initialized (session ${sessionId}) from ${remoteAddress}`);
            },
            onsessionclosed: (sessionId) => {
              streamableSessions.delete(sessionId);
              sessionServer.close();
              console.info(`Streamable HTTP session closed (session ${sessionId})`);
            },
          });

          streamableTransport.onclose = () => {
            const activeSessionId = streamableTransport.sessionId;
            if (activeSessionId) {
              streamableSessions.delete(activeSessionId);
              sessionServer.close();
              console.info(`Streamable HTTP transport closed (session ${activeSessionId})`);
            }
          };

          try {
            await sessionServer.connect(streamableTransport);
          } catch (error) {
            process.stderr.write(`Failed to connect streamable HTTP transport: ${toErrorMessage(error)}\n`);
            res.status(500).json({
              jsonrpc: '2.0',
              error: { code: -32603, message: 'Internal server error' },
              id: null,
            });
            return;
          }

          session = { server: sessionServer, transport: streamableTransport };
        } else {
          res.status(400).json({
            jsonrpc: '2.0',
            error: { code: -32000, message: 'Bad Request: No valid session ID provided' },
            id: null,
          });
          return;
        }
      }

      await session.transport.handleRequest(req, res, req.body);
    } catch (error) {
      process.stderr.write(`Streamable HTTP handler error for ${requestLabel}: ${toErrorMessage(error)}\n`);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal server error' },
          id: null,
        });
      }
    }
  });

  // Reason (audit F11): legacy SSE POSTs now carry the session id as a path
  // parameter rather than a query string. Old clients that POST to /messages
  // without the id get a clean 400.
  app.post('/messages/:connectionId', bearerAuth, async (req: Request, res: Response) => {
    const connectionId = req.params.connectionId;
    const conn = connectionId ? legacySseConnections.get(connectionId) : undefined;
    if (conn) {
      await conn.transport.handlePostMessage(req, res, req.body);
    } else {
      res.status(404).json({ error: 'Unknown or expired SSE session' });
    }
  });
  app.post('/messages', bearerAuth, (_req: Request, res: Response) => {
    res.status(400).json({ error: 'Missing SSE session id. Expected POST /messages/:connectionId' });
  });

  const shutdown = (): void => {
    for (const [, conn] of legacySseConnections) {
      conn.server.close();
    }
    legacySseConnections.clear();
    for (const [, session] of streamableSessions) {
      session.server.close();
      session.transport.close();
    }
    streamableSessions.clear();
  };

  return { app, config, legacySseConnections, streamableSessions, shutdown };
}
