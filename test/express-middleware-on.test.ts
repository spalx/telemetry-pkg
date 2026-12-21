import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { exportedExpressSpans } from './fixtures/express-spans.ts';

// A file of its own: the SDK patches Express once per process.
describe('expressMiddlewareSpans by default', () => {
  it('records a span for each middleware', async () => {
    const body = await exportedExpressSpans({});

    assert.ok(body.includes('middleware - stampRequest'), 'no span for the middleware');
    assert.ok(body.includes('request handler'), 'no span for the request handler');
  });
});
