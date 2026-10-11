"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireCmsRole = exports.requireCmsSession = exports.isCmsRouteAllowedForPasswordState = exports.isCmsPasswordChangeExempt = void 0;
const cms_session_service_1 = require("../services/cms-session.service");
const api_error_1 = require("../lib/api-error");
const private_no_store_middleware_1 = require("./private-no-store.middleware");
const isCmsPasswordChangeExempt = (method, requestPath) => {
    const path = requestPath.split('?')[0].replace(new RegExp('/+$'), '') || '/';
    return ((method === 'GET' && path === '/api/v1/auth/me') ||
        (method === 'POST' && path === '/api/v1/auth/logout') ||
        (method === 'POST' && path === '/api/v1/auth/change-password'));
};
exports.isCmsPasswordChangeExempt = isCmsPasswordChangeExempt;
const isCmsRouteAllowedForPasswordState = (mustChangePassword, method, requestPath) => !mustChangePassword || (0, exports.isCmsPasswordChangeExempt)(method, requestPath);
exports.isCmsRouteAllowedForPasswordState = isCmsRouteAllowedForPasswordState;
const requireCmsSession = async (req, res, next) => {
    (0, private_no_store_middleware_1.setPrivateNoStore)(res);
    const token = req.cookies?.genbi_cms_session;
    if (!token)
        return next(new api_error_1.ApiError('UNAUTHENTICATED', 'Authentication is required.', 401));
    const session = await (0, cms_session_service_1.getCmsSession)(token);
    if (!session)
        return next(new api_error_1.ApiError('UNAUTHENTICATED', 'Session is invalid or expired.', 401));
    req.cmsSession = session;
    const requestPath = `${req.baseUrl}${req.path}`;
    if (!(0, exports.isCmsRouteAllowedForPasswordState)(session.cmsAccount.mustChangePassword, req.method, requestPath)) {
        return next(new api_error_1.ApiError('FORBIDDEN', 'Change your password before using CMS routes.', 403));
    }
    next();
};
exports.requireCmsSession = requireCmsSession;
const requireCmsRole = (...roles) => (req, _res, next) => {
    if (!req.cmsSession || !roles.includes(req.cmsSession.cmsAccount.role))
        return next(new api_error_1.ApiError('FORBIDDEN', 'You do not have permission for this operation.', 403));
    next();
};
exports.requireCmsRole = requireCmsRole;
