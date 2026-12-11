// An ES module service: it imports its libraries, so only the ESM entry can instrument them.
import express from 'express';
import { request } from 'node:http';

// Like a service, it runs until it is signalled to stop, which is when telemetry flushes.
setInterval(() => {}, 1000);

const app = express();
app.get('/orders/:id', (_req, res) => res.send('ok'));

const server = app.listen(0, '127.0.0.1', () => {
  const { port } = server.address();
  request({ host: '127.0.0.1', port, path: '/orders/42' }, (res) => {
    res.resume();
    res.on('end', () => server.close(() => process.kill(process.pid, 'SIGTERM')));
  }).end();
});
