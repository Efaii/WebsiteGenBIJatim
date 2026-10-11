"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const index_1 = require("../index");
const request_context_middleware_1 = require("../middlewares/request-context.middleware");
const private_no_store_middleware_1 = require("../middlewares/private-no-store.middleware");
const cms_session_middleware_1 = require("../middlewares/cms-session.middleware");
const rate_limit_middleware_1 = require("../middlewares/rate-limit.middleware");
strict_1.default.equal(typeof index_1.app, 'function');
strict_1.default.equal(typeof index_1.app.get, 'function');
const hasRoute = (layers, path) => Boolean(layers?.some((layer) => layer.route?.path === path || hasRoute(layer.handle?.stack, path)));
strict_1.default.ok(hasRoute(index_1.app._router?.stack, '/health'));
strict_1.default.ok(hasRoute(index_1.app._router?.stack, '/ready'));
const registeredPaths = index_1.app._router?.stack ?? [];
strict_1.default.ok(registeredPaths.some((layer) => layer.regexp?.test?.('/api/v1/auth/login')));
strict_1.default.ok(registeredPaths.some((layer) => layer.regexp?.test?.('/api/contact')));
strict_1.default.ok(registeredPaths.some((layer) => layer.handle === rate_limit_middleware_1.contactRateLimiter));
strict_1.default.ok(registeredPaths.some((layer) => layer.handle === rate_limit_middleware_1.loginRateLimiter));
strict_1.default.equal(index_1.app.get('trust proxy'), 1);
strict_1.default.equal(index_1.app.get('x-powered-by'), false);
strict_1.default.ok(registeredPaths.some((layer) => layer.handle === private_no_store_middleware_1.privateNoStore));
const requestContextIndex = registeredPaths.findIndex((layer) => layer.handle === request_context_middleware_1.requestContext);
const jsonParserIndex = registeredPaths.findIndex((layer) => layer.handle?.name === 'jsonParser');
strict_1.default.ok(requestContextIndex >= 0 && jsonParserIndex >= 0);
strict_1.default.ok(requestContextIndex < jsonParserIndex, 'server request IDs must exist before body-parser errors');
const requestWithId = (incomingId) => {
    const response = {
        locals: {},
        headers: {},
        body: undefined,
        setHeader(name, value) { this.headers[name] = value; return this; },
        json(body) { this.body = body; return this; },
    };
    (0, request_context_middleware_1.requestContext)({ header: () => incomingId }, response, () => undefined);
    (0, request_context_middleware_1.sendSuccess)(response, { ok: true }, { requestId: incomingId });
    return response;
};
const firstRequest = requestWithId('client-chosen-id');
const secondRequest = requestWithId('client-chosen-id');
const firstRequestId = firstRequest.locals.requestId;
strict_1.default.match(firstRequestId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
strict_1.default.notEqual(firstRequestId, 'client-chosen-id');
strict_1.default.notEqual(firstRequestId, secondRequest.locals.requestId);
strict_1.default.equal(firstRequest.headers['x-request-id'], firstRequestId);
strict_1.default.equal(firstRequest.body.meta.requestId, firstRequestId);
const privateHeaders = {};
let noStoreContinued = false;
(0, private_no_store_middleware_1.privateNoStore)({}, { setHeader(name, value) { privateHeaders[name] = value; return this; } }, () => { noStoreContinued = true; });
strict_1.default.equal(privateHeaders['Cache-Control'], 'private, no-store');
strict_1.default.equal(noStoreContinued, true);
strict_1.default.equal((0, cms_session_middleware_1.isCmsPasswordChangeExempt)('GET', '/api/v1/auth/me'), true);
strict_1.default.equal((0, cms_session_middleware_1.isCmsPasswordChangeExempt)('POST', '/api/v1/auth/logout'), true);
strict_1.default.equal((0, cms_session_middleware_1.isCmsPasswordChangeExempt)('POST', '/api/v1/auth/change-password'), true);
strict_1.default.equal((0, cms_session_middleware_1.isCmsPasswordChangeExempt)('GET', '/api/v1/auth/me?refresh=1'), true);
strict_1.default.equal((0, cms_session_middleware_1.isCmsPasswordChangeExempt)('GET', '/api/v1/auth/me/'), true);
strict_1.default.equal((0, cms_session_middleware_1.isCmsPasswordChangeExempt)('POST', '/api/v1/news'), false);
strict_1.default.equal((0, cms_session_middleware_1.isCmsPasswordChangeExempt)('POST', '/api/v1/auth/me'), false);
strict_1.default.equal((0, cms_session_middleware_1.isCmsRouteAllowedForPasswordState)(true, 'POST', '/api/v1/news'), false);
strict_1.default.equal((0, cms_session_middleware_1.isCmsRouteAllowedForPasswordState)(true, 'GET', '/api/v1/auth/me'), true);
strict_1.default.equal((0, cms_session_middleware_1.isCmsRouteAllowedForPasswordState)(true, 'POST', '/api/v1/auth/change-password'), true);
strict_1.default.equal((0, cms_session_middleware_1.isCmsRouteAllowedForPasswordState)(false, 'POST', '/api/v1/news'), true);
