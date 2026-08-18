import { SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';

// Phase-1 wiring proof only. Real events (visit updates, work-order status,
// notifications) land alongside the modules that produce them.
const corsOrigin = process.env.CORS_ORIGIN;
const allowedOrigin =
  corsOrigin && !/^https?:\/\/localhost:\d+$/.test(corsOrigin)
    ? corsOrigin
    : /^https?:\/\/localhost:\d+$/;

@WebSocketGateway({
  namespace: '/realtime',
  cors: { origin: allowedOrigin },
})
export class RealtimeGateway {
  @SubscribeMessage('ping')
  handlePing(): string {
    return 'pong';
  }
}
