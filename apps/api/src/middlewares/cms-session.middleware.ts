import { Request, Response, NextFunction } from 'express';
import { getCmsSession } from '../services/cms-session.service';
import { ApiError } from '../lib/api-error';
import { setPrivateNoStore } from './private-no-store.middleware';

export type CmsSession = NonNullable<Awaited<ReturnType<typeof getCmsSession>>>;
export interface CmsRequest extends Request { cmsSession?: CmsSession; }

export const isCmsPasswordChangeExempt = (method: string, requestPath: string) => {
  const path = requestPath.split('?')[0].replace(new RegExp('/+$'), '') || '/';
  return (
    (method === 'GET' && path === '/api/v1/auth/me') ||
    (method === 'POST' && path === '/api/v1/auth/logout') ||
    (method === 'POST' && path === '/api/v1/auth/change-password')
  );
};

export const isCmsRouteAllowedForPasswordState = (
  mustChangePassword: boolean,
  method: string,
  requestPath: string,
) => !mustChangePassword || isCmsPasswordChangeExempt(method, requestPath);

export const requireCmsSession = async (req: CmsRequest, res: Response, next: NextFunction) => {
  setPrivateNoStore(res);
  const token = req.cookies?.genbi_cms_session as string | undefined;
  if (!token) return next(new ApiError('UNAUTHENTICATED', 'Authentication is required.', 401));
  const session = await getCmsSession(token);
  if (!session) return next(new ApiError('UNAUTHENTICATED', 'Session is invalid or expired.', 401));
  req.cmsSession = session;
  const requestPath = `${req.baseUrl}${req.path}`;
  if (
    !isCmsRouteAllowedForPasswordState(
      session.cmsAccount.mustChangePassword,
      req.method,
      requestPath,
    )
  ) {
    return next(new ApiError('FORBIDDEN', 'Change your password before using CMS routes.', 403));
  }
  next();
};

export const requireCmsRole = (...roles: CmsSession['cmsAccount']['role'][]) => (req: CmsRequest, _res: Response, next: NextFunction) => {
  if (!req.cmsSession || !roles.includes(req.cmsSession.cmsAccount.role)) return next(new ApiError('FORBIDDEN', 'You do not have permission for this operation.', 403));
  next();
};
