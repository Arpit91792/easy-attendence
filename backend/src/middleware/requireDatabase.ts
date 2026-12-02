import { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';

export function requireDatabase(_req: Request, res: Response, next: NextFunction) {
  if (mongoose.connection.readyState !== 1) {
    res.status(503).json({
      success: false,
      message: 'Authentication services are unavailable until the database is connected.',
    });
    return;
  }
  next();
}
