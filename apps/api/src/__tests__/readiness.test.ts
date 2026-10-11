import assert from 'node:assert/strict';
import { app } from '../index';
import { requestContext, sendSuccess } from '../middlewares/request-context.middleware';
import { privateNoStore } from '../middlewares/private-no-store.middleware';
import {
  isCmsPasswordChangeExempt,
  isCmsRouteAllowedForPasswordState,
} from '../middlewares/cms-session.middleware';
import { contactRateLimiter, loginRateLimiter } from '../middlewares/rate-limit.middleware';

assert.equal(typeof app, 'function');
assert.equal(typeof app.get, 'function');

type Layer = { route?: { path?: string }; regexp?: { test?: (value: string) => boolean }; handle?: { stack?: Layer[] } };
const hasRoute = (layers: Layer[] | undefined, path: string): boolean =>
  Boolean(layers?.some((layer) => layer.route?.path === path || hasRoute(layer.handle?.stack, path)));

assert.ok(hasRoute((app as typeof app & { _router?: { stack?: Layer[] } })._router?.stack, '/health'));
assert.ok(hasRoute((app as typeof app & { _router?: { stack?: Layer[] } })._router?.stack, '/ready'));
const registeredPaths: Layer[] = (app as typeof app & { _router?: { stack?: Layer[] } })._router?.stack ?? [];
assert.ok(registeredPaths.some((layer) => layer.regexp?.test?.('/api/v1/auth/login')));
assert.ok(registeredPaths.some((layer) => layer.regexp?.test?.('/api/contact')));
assert.ok(registeredPaths.some((layer) => layer.handle === contactRateLimiter));
assert.ok(registeredPaths.some((layer) => layer.handle === loginRateLimiter));
assert.equal(app.get('trust proxy'), 1);
assert.equal(app.get('x-powered-by'), false);

assert.ok(registeredPaths.some((layer) => layer.handle === privateNoStore));
const requestContextIndex = registeredPaths.findIndex((layer) => layer.handle === requestContext);
const jsonParserIndex = registeredPaths.findIndex(
  (layer) => (layer.handle as unknown as { name?: string } | undefined)?.name === 'jsonParser',
);
assert.ok(requestContextIndex >= 0 && jsonParserIndex >= 0);
assert.ok(requestContextIndex < jsonParserIndex, 'server request IDs must exist before body-parser errors');

const requestWithId = (incomingId: string) => {
  const response = {
    locals: {} as Record<string, unknown>,
    headers: {} as Record<string, string>,
    body: undefined as unknown,
    setHeader(name: string, value: string) { this.headers[name] = value; return this; },
    json(body: unknown) { this.body = body; return this; },
  };
  requestContext({ header: () => incomingId } as never, response as never, () => undefined);
  sendSuccess(response as never, { ok: true }, { requestId: incomingId });
  return response;
};

const firstRequest = requestWithId('client-chosen-id');
const secondRequest = requestWithId('client-chosen-id');
const firstRequestId = firstRequest.locals.requestId as string;
assert.match(firstRequestId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
assert.notEqual(firstRequestId, 'client-chosen-id');
assert.notEqual(firstRequestId, secondRequest.locals.requestId);
assert.equal(firstRequest.headers['x-request-id'], firstRequestId);
assert.equal((firstRequest.body as { meta: { requestId: string } }).meta.requestId, firstRequestId);

const privateHeaders: Record<string, string> = {};
let noStoreContinued = false;
privateNoStore(
  {} as never,
  { setHeader(name: string, value: string) { privateHeaders[name] = value; return this; } } as never,
  () => { noStoreContinued = true; },
);
assert.equal(privateHeaders['Cache-Control'], 'private, no-store');
assert.equal(noStoreContinued, true);

assert.equal(isCmsPasswordChangeExempt('GET', '/api/v1/auth/me'), true);
assert.equal(isCmsPasswordChangeExempt('POST', '/api/v1/auth/logout'), true);
assert.equal(isCmsPasswordChangeExempt('POST', '/api/v1/auth/change-password'), true);
assert.equal(isCmsPasswordChangeExempt('GET', '/api/v1/auth/me?refresh=1'), true);
assert.equal(isCmsPasswordChangeExempt('GET', '/api/v1/auth/me/'), true);
assert.equal(isCmsPasswordChangeExempt('POST', '/api/v1/news'), false);
assert.equal(isCmsPasswordChangeExempt('POST', '/api/v1/auth/me'), false);
assert.equal(isCmsRouteAllowedForPasswordState(true, 'POST', '/api/v1/news'), false);
assert.equal(isCmsRouteAllowedForPasswordState(true, 'GET', '/api/v1/auth/me'), true);
assert.equal(isCmsRouteAllowedForPasswordState(true, 'POST', '/api/v1/auth/change-password'), true);
assert.equal(isCmsRouteAllowedForPasswordState(false, 'POST', '/api/v1/news'), true);
