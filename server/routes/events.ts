import { Router } from 'express';
import type { SseEventPayload } from '../../shared/types.js';
import type { QueueManager } from '../queue/worker.js';

export function createEventsRouter(queue: QueueManager): Router {
  const router = Router();

  router.get('/', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const send = (payload: SseEventPayload) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    send({
      type: 'queue_snapshot',
      hymns: queue.getHymns(),
      runtime: queue.getRuntimeStatus(),
    });

    const onSse = (payload: SseEventPayload) => send(payload);
    queue.on('sse', onSse);

    const ping = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 20000);

    req.on('close', () => {
      clearInterval(ping);
      queue.off('sse', onSse);
    });
  });

  return router;
}
