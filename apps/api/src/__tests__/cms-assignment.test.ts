import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError } from '../lib/api-error';
import { assertNoActiveAssignment, onlyActiveAssignment } from '../services/cms-assignment.service';

test('active-assignment invariant is testable without a database', () => {
  assert.doesNotThrow(() => assertNoActiveAssignment(null));
  assert.throws(
    () => assertNoActiveAssignment({ id: 'assignment-1' }),
    (error) => error instanceof ApiError && error.code === 'CONFLICT' && error.status === 409,
  );
  const assignment = { id: 'assignment-1' };
  assert.equal(onlyActiveAssignment([assignment]), assignment);
  assert.equal(onlyActiveAssignment([]), null);
  assert.throws(
    () => onlyActiveAssignment([assignment, { id: 'assignment-2' }]),
    (error) => error instanceof ApiError && error.code === 'CONFLICT' && error.status === 409,
  );
});
