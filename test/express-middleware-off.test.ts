import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { exportedExpressSpans } from './fixtures/express-spans.ts';

// A file of its own: the SDK patches Express once per process.
describe('expressMiddlewareSpans: false', () => {
  it('records no middleware span, and keeps the request handler and the HTTP span', async () => {
    const body = await exportedExpressSpans({ expressMiddlewareSpans: false });

    assert.ok(!body.includes('middleware - stampRequest'), 'a middleware made a span');
    assert.ok(body.includes('request handler'), 'no span for the request handler');
    assert.ok(body.includes('GET /orders/:id'), 'no span for the incoming request');
  });
});
