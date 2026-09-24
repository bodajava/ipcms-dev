import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import type { JwtPayload } from '../auth/jwt-payload.interface';

const corsOrigin = process.env.CORS_ORIGIN;
const allowedOrigin =
  corsOrigin && !/^https?:\/\/localhost:\d+$/.test(corsOrigin)
    ? corsOrigin
    : /^https?:\/\/localhost:\d+$/;

/**
 * Pushes events to signed-in browsers (the notification bell, the stock
 * alert center). Everything it sends is a hint to refetch, never data the
 * REST API would not give the same user.
 *
 * The global HTTP guards do not run for gateways, so the access token is
 * checked here, once, at connect time: a socket without a valid token is
 * dropped. Each socket joins `user:<id>` and `role:<role>` rooms.
 *
 * Only a long-running process has a socket server. Under the serverless
 * entry point `server` is never set and every emit is a no-op; the
 * frontend's polling covers that case. With several processes (no shared
 * adapter), an emit reaches only the sockets on the emitting process, and
 * the polling covers the rest.
 */
@WebSocketGateway({
  namespace: '/realtime',
  path: '/socket.io',
  addTrailingSlash: false,
  cors: { origin: allowedOrigin, credentials: true },
})
export class RealtimeGateway implements OnGatewayConnection {
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer() server?: Namespace;

  constructor(private readonly jwt: JwtService) {}

  async handleConnection(client: Socket) {
    const auth = client.handshake.auth as { token?: unknown } | undefined;
    const token = typeof auth?.token === 'string' ? auth.token : undefined;
    try {
      if (!token) throw new Error('missing token');
      const user = await this.jwt.verifyAsync<JwtPayload>(token, {
        secret: process.env.JWT_ACCESS_SECRET,
      });
      (client.data as { user?: JwtPayload }).user = user;
      await client.join([`user:${user.sub}`, `role:${user.role}`]);
    } catch {
      client.emit('unauthorized');
      client.disconnect(true);
    }
  }

  @SubscribeMessage('ping')
  handlePing(): string {
    return 'pong';
  }

  emitToUser(userId: string, event: string, payload: unknown) {
    this.emitTo([`user:${userId}`], event, payload);
  }

  emitToUsers(userIds: readonly string[], event: string, payload: unknown) {
    this.emitTo(
      userIds.map((id) => `user:${id}`),
      event,
      payload,
    );
  }

  private emitTo(rooms: string[], event: string, payload: unknown) {
    if (!this.server || rooms.length === 0) return;
    try {
      this.server.to(rooms).emit(event, payload);
    } catch (err) {
      this.logger.warn(`Realtime emit failed: ${(err as Error).message}`);
    }
  }
}
