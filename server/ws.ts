import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { conversations, tickets } from '../src/db/schema.ts';
import { resolveUserFromToken, type AuthenticatedUser } from './auth.ts';

interface ConnectedClient {
  ws: WebSocket;
  user: AuthenticatedUser;
  rooms: Set<string>;
}

class ResolveAIWebSocketHub {
  private wss: WebSocketServer | null = null;
  private clients = new Set<ConnectedClient>();

  attach(server: HttpServer): void {
    if (this.wss) return;
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', async (ws, req) => {
      try {
        const url = new URL(req.url ?? '/ws', 'http://localhost:3000');
        const token = url.searchParams.get('token');
        if (!token) {
          ws.close(4001, 'Missing authentication token');
          return;
        }
        const user = await resolveUserFromToken(token);
        if (!user) {
          ws.close(4003, 'Invalid or expired token');
          return;
        }

        const client: ConnectedClient = {
          ws,
          user,
          rooms: new Set([`user:${user.id}`]),
        };
        if (user.role === 'agent' || user.role === 'admin') {
          client.rooms.add('role:staff');
        }
        this.clients.add(client);

        ws.send(
          JSON.stringify({
            event: 'connected',
            payload: { userId: user.id, role: user.role },
          }),
        );

        ws.on('message', async (raw) => {
          try {
            const msg = JSON.parse(raw.toString()) as {
              event?: string;
              room?: string;
              conversationId?: number;
            };

            if (msg.event === 'join:conversation' && typeof msg.conversationId === 'number') {
              const allowed = await this.canAccessConversation(user, msg.conversationId);
              if (allowed) {
                client.rooms.add(`conversation:${msg.conversationId}`);
              }
            } else if (msg.event === 'leave:conversation' && typeof msg.conversationId === 'number') {
              client.rooms.delete(`conversation:${msg.conversationId}`);
            } else if (msg.event === 'join:ticket' && typeof msg.conversationId === 'number') {
              const allowed = await this.canAccessTicket(user, msg.conversationId);
              if (allowed) {
                client.rooms.add(`ticket:${msg.conversationId}`);
              }
            } else if (msg.event === 'typing:start' && typeof msg.conversationId === 'number') {
              if (client.rooms.has(`conversation:${msg.conversationId}`)) {
                this.broadcastToRoom(
                  `conversation:${msg.conversationId}`,
                  'typing:start',
                  { conversationId: msg.conversationId, userId: user.id, fullName: user.fullName, role: user.role },
                  client,
                );
              }
            } else if (msg.event === 'typing:stop' && typeof msg.conversationId === 'number') {
              if (client.rooms.has(`conversation:${msg.conversationId}`)) {
                this.broadcastToRoom(
                  `conversation:${msg.conversationId}`,
                  'typing:stop',
                  { conversationId: msg.conversationId, userId: user.id },
                  client,
                );
              }
            } else if (msg.event === 'ping') {
              ws.send(JSON.stringify({ event: 'pong' }));
            }
          } catch {
            // Ignore malformed socket frames safely
          }
        });

        ws.on('close', () => {
          this.clients.delete(client);
        });
        ws.on('error', () => {
          this.clients.delete(client);
        });
      } catch {
        ws.close(4000, 'WebSocket connection failed');
      }
    });
  }

  private async canAccessConversation(user: AuthenticatedUser, conversationId: number): Promise<boolean> {
    if (user.role === 'agent' || user.role === 'admin') return true;
    const rows = await db
      .select({ userId: conversations.userId })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    return rows.length > 0 && rows[0].userId === user.id;
  }

  private async canAccessTicket(user: AuthenticatedUser, ticketId: number): Promise<boolean> {
    if (user.role === 'agent' || user.role === 'admin') return true;
    const rows = await db
      .select({ customerId: tickets.customerId })
      .from(tickets)
      .where(eq(tickets.id, ticketId))
      .limit(1);
    return rows.length > 0 && rows[0].customerId === user.id;
  }

  broadcastToRoom(
    room: string,
    event: string,
    payload: unknown,
    exclude?: ConnectedClient,
  ): void {
    const serialized = JSON.stringify({ event, payload });
    for (const client of this.clients) {
      if (exclude && client === exclude) continue;
      if (client.ws.readyState === WebSocket.OPEN && client.rooms.has(room)) {
        client.ws.send(serialized);
      }
    }
  }

  emitToUser(userId: number, event: string, payload: unknown): void {
    this.broadcastToRoom(`user:${userId}`, event, payload);
  }

  emitToStaff(event: string, payload: unknown): void {
    this.broadcastToRoom('role:staff', event, payload);
  }

  emitToConversation(conversationId: number, event: string, payload: unknown): void {
    this.broadcastToRoom(`conversation:${conversationId}`, event, payload);
  }
}

export const wsHub = new ResolveAIWebSocketHub();
