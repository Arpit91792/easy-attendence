import { NextFunction, Request, Response } from 'express';
import { clientOrigins } from '../config/clientOrigins';
import { env } from '../config/env';

const stateChangingMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function requireTrustedOrigin(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const origin = req.get('origin');
  if (
    stateChangingMethods.has(req.method) &&
    origin &&
    !clientOrigins.includes(origin)
  ) {
    res.status(403).json({ success: false, message: 'Request origin is not allowed.' });
    return;
  }
  next();
}
