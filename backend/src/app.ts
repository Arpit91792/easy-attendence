import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { Request, Response, NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { clientOrigins } from './config/clientOrigins';
import { env } from './config/env';
import authRoutes from './routes/authRoutes';
import attendanceRoutes from './routes/attendanceRoutes';
import classRoutes from './routes/classRoutes';
import subjectRoutes from './routes/subjectRoutes';
import studentRoutes from './routes/studentRoutes';
import studentPortalRoutes from './routes/studentPortalRoutes';
import userRoutes from './routes/userRoutes';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin: clientOrigins,
      credentials: true,
    })
  );

  app.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 1000,
      skip: (req) =>
        env.NODE_ENV === 'development' &&
        env.LOCAL_AUTH_ENABLED &&
        req.path === '/api/auth/login',
      standardHeaders: true,
      legacyHeaders: false,
      message: { success: false, message: 'Too many requests, please try again later.' },
    })
  );

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());

  app.get('/', (_req: Request, res: Response) => {
    res.status(200).json({
      success: true,
      message: 'SmartAttend API is running',
      status: 'healthy',
    });
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    const databaseConnected = mongoose.connection.readyState === 1;
    res.status(200).json({
      success: true,
      service: 'SmartAttend API',
      status: databaseConnected ? 'healthy' : 'degraded',
      environment: env.NODE_ENV,
      database: databaseConnected ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/attendance', attendanceRoutes);
  app.use('/api/classes', classRoutes);
  app.use('/api/subjects', subjectRoutes);
  app.use('/api/students', studentRoutes);
  app.use('/api/student-portal', studentPortalRoutes);
  app.use('/api/users', userRoutes);

  app.use((_req: Request, res: Response) => {
    res.status(404).json({
      success: false,
      message: 'API route not found',
    });
  });

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[Error]', err.message);
    res.status(500).json({
      success: false,
      message: env.NODE_ENV === 'production' ? 'Internal server error' : err.message,
    });
  });

  return app;
}
