#!/usr/bin/env node
/**
 * MCP Server for Actual Budget
 *
 * This server exposes your Actual Budget data to LLMs through the Model Context Protocol,
 * allowing for natural language interaction with your financial data.
 *
 * Features:
 * - List and view accounts
 * - View transactions with filtering
 * - Generate financial statistics and analysis
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import dotenv from 'dotenv';
import { parseArgs } from 'node:util';
import { initActualApi, shutdownActualApi } from './actual-api.js';
import { fetchAllAccounts } from './core/data/fetch-accounts.js';
import { createServer } from './server.js';
import { createHttpApp, HttpConfigError, resolveHttpConfig, type RawHttpOptions } from './http-server.js';

// Reason: dotenv@17 (dotenvx) prints to stdout by default, which breaks MCP stdio JSON parsing
dotenv.config({ path: '.env', quiet: true } as Parameters<typeof dotenv.config>[0]);

// Argument parsing. Bearer auth now defaults to ON for HTTP transport (audit F2);
// the only way to disable auth is the explicit --insecure-no-auth flag, which the
// config layer restricts to loopback binds.
const {
  values: {
    sse: useSse,
    'enable-write': enableWrite,
    'enable-destructive': enableDestructive,
    'enable-bearer': enableBearer,
    'insecure-no-auth': insecureNoAuth,
    host: hostArg,
    port,
    'test-resources': testResources,
    'test-custom': testCustom,
  },
} = parseArgs({
  options: {
    sse: { type: 'boolean', default: false },
    'enable-write': { type: 'boolean', default: false },
    // Reason (audit F6): destructive operations (delete-*, and
    // import-transactions with dryRun=false) are gated behind an
    // additional explicit flag so that enabling writes for normal
    // bookkeeping doesn't accidentally hand the LLM the ability to
    // irreversibly remove data.
    'enable-destructive': { type: 'boolean', default: false },
    'enable-bearer': { type: 'boolean', default: true },
    'insecure-no-auth': { type: 'boolean', default: false },
    host: { type: 'string' },
    port: { type: 'string' },
    'test-resources': { type: 'boolean', default: false },
    'test-custom': { type: 'boolean', default: false },
  },
  allowPositionals: true,
});

const safeStringify = (value: unknown): string => {
  try {
    return JSON.stringify(value);
  } catch {
    return '[unserializable]';
  }
};

const toErrorMessage = (value: unknown): string =>
  value instanceof Error ? `${value.name}: ${value.message}` : safeStringify(value);

// ----------------------------
// SERVER STARTUP
// ----------------------------

async function main(): Promise<void> {
  // If testing resources, verify connectivity and list accounts, then exit
  if (testResources) {
    console.log('Testing resources...');
    try {
      await initActualApi();
      const accounts = await fetchAllAccounts();
      console.log(`Found ${accounts.length} account(s).`);
      accounts.forEach((account) => console.log(`- ${account.id}: ${account.name}`));
      console.log('Resource test passed.');
      await shutdownActualApi();
      process.exit(0);
    } catch (error) {
      console.error('Resource test failed:', error);
      process.exit(1);
    }
  }

  if (testCustom) {
    console.log('Initializing custom test...');
    try {
      await initActualApi();

      // Custom test here

      // ----------------

      console.log('Custom test passed.');
      await shutdownActualApi();
      process.exit(0);
    } catch (error) {
      console.error('Custom test failed:', error);
    }
  }

  // Validate environment variables
  if (!process.env.ACTUAL_DATA_DIR && !process.env.ACTUAL_SERVER_URL) {
    console.error('Warning: Neither ACTUAL_DATA_DIR nor ACTUAL_SERVER_URL is set.');
  }

  if (process.env.ACTUAL_SERVER_URL && !process.env.ACTUAL_PASSWORD) {
    console.error('Warning: ACTUAL_SERVER_URL is set but ACTUAL_PASSWORD is not.');
    console.error('If your server requires authentication, initialization will fail.');
  }

  if (useSse) {
    const raw: RawHttpOptions = {
      enableWrite: !!enableWrite,
      enableDestructive: !!enableDestructive,
      enableBearer: !!enableBearer,
      insecureNoAuth: !!insecureNoAuth,
      host: hostArg,
      port: port ? parseInt(port, 10) : undefined,
      bearerToken: process.env.BEARER_TOKEN,
    };

    let config;
    try {
      config = resolveHttpConfig(raw);
    } catch (error) {
      if (error instanceof HttpConfigError) {
        process.stderr.write(`FATAL: ${error.message}\n`);
        process.exit(1);
      }
      throw error;
    }

    const handle = createHttpApp(config);

    if (config.insecureNoAuth) {
      process.stderr.write('WARNING: Running with --insecure-no-auth. Endpoints are PUBLIC on the bound interface.\n');
    } else {
      process.stderr.write('Bearer authentication required for HTTP endpoints\n');
    }

    handle.app.listen(config.port, config.host, () => {
      process.stderr.write(`Actual Budget MCP Server (HTTP) listening on http://${config.host}:${config.port}\n`);
    });

    process.on('SIGINT', () => {
      process.stderr.write('SIGINT received, shutting down server\n');
      handle.shutdown();
      process.exit(0);
    });
  } else {
    const server = createServer({
      enableWrite: !!enableWrite,
      enableDestructive: !!enableDestructive,
    });
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error('Actual Budget MCP Server (stdio) started');

    process.on('SIGINT', () => {
      console.error('SIGINT received, shutting down server');
      server.close();
      process.exit(0);
    });
  }
}

main().catch((error: unknown) => {
  console.error(`Server error: ${toErrorMessage(error)}`);
  process.exit(1);
});
