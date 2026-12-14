import http from 'http';
import { Server as SocketIOServer } from 'socket.io';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { createApp } from './app';
import { clientOrigins } from './config/clientOrigins';
import { connectDatabase } from './config/db';
import { env } from './config/env';
import { User } from './models/User';
import {
  authorizeSessionRoom,
  expireAttendanceSessions,
} from './services/attendanceSessionService';

function accessTokenFromCookieHeader(value: string | undefined) {
  const cookie = value
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('smartattend_access='));
  if (!cookie) return null;
  try {
    return decodeURIComponent(cookie.slice('smartattend_access='.length));
  } catch {
    return null;
  }
}

async function bootstrap() {
  await connectDatabase();

  const app = createApp();
  const server = http.createServer(app);

  const io = new SocketIOServer(server, {
    path: '/api/socket.io',
    cors: {
      origin: clientOrigins,
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    const origin = socket.handshake.headers.origin ?? 'unknown';
    const reject = (reason: string) => {
      console.warn('[Socket] Authentication rejected', { origin, reason });
      next(new Error(reason));
    };
    const token = accessTokenFromCookieHeader(socket.handshake.headers.cookie);
    if (!token) {
      next();
      return;
    }
    try {
      const payload = jwt.verify(token, env.JWT_SECRET);
      if (typeof payload === 'string' || typeof payload.sub !== 'string') {
        reject('Invalid authentication session.');
        return;
      }
      if (payload.localAuth === true) {
        if (
          !env.LOCAL_AUTH_ENABLED ||
          env.NODE_ENV !== 'development' ||
          mongoose.connection.readyState === 1 ||
          !['SUPER_ADMIN', 'TEACHER'].includes(String(payload.role))
        ) {
          reject('Local authentication session is unavailable.');
          return;
        }
        socket.data.userId = payload.sub;
        socket.data.role = payload.role;
        socket.data.localAuth = true;
        next();
        return;
      }
      const user = await User.findOne({
        _id: payload.sub,
        isActive: true,
        role: { $in: ['SUPER_ADMIN', 'TEACHER'] },
      }).select('_id role');
      if (!user) {
        reject('Authentication session is unavailable.');
        return;
      }
      socket.data.userId = String(user._id);
      socket.data.role = user.role;
      next();
    } catch (error) {
      console.warn('[Socket] Authentication failed', {
        origin,
        reason: error instanceof Error ? error.message : 'Unknown authentication error.',
      });
      next(new Error('Socket authentication failed.'));
    }
  });

  io.engine.on('connection_error', (error) => {
    const origin = error.req.headers.origin;
    console.warn('[Socket] Engine connection error', {
      code: error.code,
      message: error.message,
      origin: typeof origin === 'string' ? origin : 'unknown',
    });
  });

  io.on('connection', (socket) => {
    console.info('[Socket] Client connected', {
      socketId: socket.id,
      origin: socket.handshake.headers.origin ?? 'unknown',
      transport: socket.conn.transport.name,
    });
    socket.conn.on('upgrade', (transport) => {
      console.info('[Socket] Transport upgraded', {
        socketId: socket.id,
        transport: transport.name,
      });
    });
    socket.on('disconnect', (reason) => {
      console.info('[Socket] Client disconnected', { socketId: socket.id, reason });
    });

    socket.on(
      'session:join',
      async (
        input: unknown,
        acknowledge?: (result: { success: boolean; message?: string }) => void
      ) => {
        const request =
          typeof input === 'object' && input !== null
            ? input as { sessionId?: unknown; token?: unknown }
            : null;
        if (
          !request ||
          typeof request.sessionId !== 'string' ||
          (request.token !== undefined && typeof request.token !== 'string')
        ) {
          acknowledge?.({ success: false, message: 'Invalid attendance session request.' });
          return;
        }
        try {
          if (socket.data.localAuth === true) {
            acknowledge?.({
              success: false,
              message: 'Live attendance sessions require database-backed accounts.',
            });
            return;
          }
          const access = await authorizeSessionRoom(
            request.sessionId,
            request.token as string | undefined,
            typeof socket.data.userId === 'string' ? socket.data.userId : undefined
          );
          if (!access) {
            acknowledge?.({ success: false, message: 'You are not authorized to join this session.' });
            return;
          }
          socket.join(
            `session:${request.sessionId}:${access === 'teacher' ? 'teachers' : 'participants'}`
          );
          acknowledge?.({ success: true });
        } catch (error) {
          console.error('[Socket] Could not authorize session room:', error);
          acknowledge?.({ success: false, message: 'Unable to join this attendance session.' });
        }
      }
    );

    socket.on('session:leave', (input: unknown) => {
      if (typeof input === 'string' && input.trim().length > 0) {
        socket.leave(`session:${input.trim()}:teachers`);
        socket.leave(`session:${input.trim()}:participants`);
      }
    });
  });

  app.set('io', io);
  const expiryTimer = setInterval(() => {
    if (mongoose.connection.readyState !== 1) return;
    void expireAttendanceSessions()
      .then((sessionIds) => {
        if (sessionIds.length > 0) io.emit('student:attendance:updated');
      })
      .catch((error) => {
        console.error('[Attendance] Failed to expire sessions:', error);
      });
  }, 15_000);
  expiryTimer.unref();

  server.listen(env.PORT, () => {
    console.log(`[Server] SmartAttend backend listening on port ${env.PORT}`);
  });
}

bootstrap().catch((error) => {
  console.error('[Bootstrap] Fatal startup error:', error);
  process.exit(1);
});
