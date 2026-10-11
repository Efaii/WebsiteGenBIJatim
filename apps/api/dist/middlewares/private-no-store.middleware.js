"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.privateNoStore = exports.setPrivateNoStore = void 0;
const setPrivateNoStore = (res) => {
    res.setHeader("Cache-Control", "private, no-store");
};
exports.setPrivateNoStore = setPrivateNoStore;
const privateNoStore = (_req, res, next) => {
    (0, exports.setPrivateNoStore)(res);
    next();
};
exports.privateNoStore = privateNoStore;
