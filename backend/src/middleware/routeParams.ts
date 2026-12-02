import { Request, Response } from 'express';
import { z } from 'zod';

export const objectIdParamSchema = z.string().regex(/^[a-f\d]{24}$/i);
export const uuidParamSchema = z.string().uuid();

export function parseRouteParam<T extends z.ZodTypeAny>(
  req: Request,
  res: Response,
  name: string,
  schema: T,
  message: string
): z.infer<T> | null {
  const parsed = schema.safeParse(req.params[name]);
  if (!parsed.success) {
    res.status(400).json({ success: false, message });
    return null;
  }
  return parsed.data;
}
