"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendSuccess = exports.requestContext = void 0;
const crypto_1 = require("crypto");
const requestContext = (req, res, next) => {
    // Never let an untrusted client choose a server request ID; callers may
    // repeat IDs and spoof log correlation. Keep a separate trace header if needed.
    const requestId = (0, crypto_1.randomUUID)();
    res.locals.requestId = requestId;
    res.setHeader('x-request-id', requestId);
    next();
};
exports.requestContext = requestContext;
const sendSuccess = (res, data, meta = {}) => res.json({ data, meta: { ...meta, requestId: res.locals.requestId } });
exports.sendSuccess = sendSuccess;
