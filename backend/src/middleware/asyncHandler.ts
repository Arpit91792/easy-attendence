import type { RequestHandler } from 'express';

export function asyncHandler(handler: RequestHandler): RequestHandler {
  return (req, res, next): void => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };
}
