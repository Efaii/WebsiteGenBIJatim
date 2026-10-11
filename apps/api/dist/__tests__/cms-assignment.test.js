"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = __importDefault(require("node:test"));
const api_error_1 = require("../lib/api-error");
const cms_assignment_service_1 = require("../services/cms-assignment.service");
(0, node_test_1.default)('active-assignment invariant is testable without a database', () => {
    strict_1.default.doesNotThrow(() => (0, cms_assignment_service_1.assertNoActiveAssignment)(null));
    strict_1.default.throws(() => (0, cms_assignment_service_1.assertNoActiveAssignment)({ id: 'assignment-1' }), (error) => error instanceof api_error_1.ApiError && error.code === 'CONFLICT' && error.status === 409);
    const assignment = { id: 'assignment-1' };
    strict_1.default.equal((0, cms_assignment_service_1.onlyActiveAssignment)([assignment]), assignment);
    strict_1.default.equal((0, cms_assignment_service_1.onlyActiveAssignment)([]), null);
    strict_1.default.throws(() => (0, cms_assignment_service_1.onlyActiveAssignment)([assignment, { id: 'assignment-2' }]), (error) => error instanceof api_error_1.ApiError && error.code === 'CONFLICT' && error.status === 409);
});
