import { randomUUID } from 'crypto';
import { Request, Response, NextFunction } from 'express';

export const requestContext = (req: Request, res: Response, next: NextFunction) => {
  // Never let an untrusted client choose a server request ID; callers may
  // repeat IDs and spoof log correlation. Keep a separate trace header if needed.
  const requestId = randomUUID();
  res.locals.requestId = requestId;
  res.setHeader('x-request-id', requestId);
  next();
};

export const sendSuccess = <T>(res: Response, data: T, meta: Record<string, unknown> = {}) =>
  res.json({ data, meta: { ...meta, requestId: res.locals.requestId } });
