import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateTicketCode,
  getInitials,
  formatStatusLabel,
  canTransitionTicketStatus,
  validatePasswordStrength,
  paginateArray,
  escapeCsvCell,
  buildCsvDocument,
  formatBytes,
  classifyDemoMessage,
} from '../src/utils/resolveai-logic';

test('generateTicketCode pads sequence number cleanly', () => {
  assert.equal(generateTicketCode(1, 2026), 'RES-2026-0001');
  assert.equal(generateTicketCode(1042, 2026), 'RES-2026-1042');
});

test('getInitials computes up to two uppercase letters', () => {
  assert.equal(getInitials('Maya Patel'), 'MP');
  assert.equal(getInitials('Jordan'), 'JO');
  assert.equal(getInitials('   '), 'RA');
});

test('formatStatusLabel converts snake_case to Title Case', () => {
  assert.equal(formatStatusLabel('in_progress'), 'In Progress');
  assert.equal(formatStatusLabel('waiting_customer'), 'Waiting Customer');
});

test('canTransitionTicketStatus enforces customer RBAC rules', () => {
  assert.equal(canTransitionTicketStatus('open', 'closed', 'customer'), true);
  assert.equal(canTransitionTicketStatus('resolved', 'open', 'customer'), true);
  assert.equal(canTransitionTicketStatus('open', 'escalated', 'customer'), false);
  assert.equal(canTransitionTicketStatus('open', 'escalated', 'agent'), true);
  assert.equal(canTransitionTicketStatus('open', 'resolved', 'admin'), true);
});

test('validatePasswordStrength requires 8+ chars with letters and numbers', () => {
  assert.equal(validatePasswordStrength('short1').valid, false);
  assert.equal(validatePasswordStrength('alllettersonly').valid, false);
  assert.equal(validatePasswordStrength('123456789').valid, false);
  assert.equal(validatePasswordStrength('SecurePass123').valid, true);
});

test('paginateArray slices and clamps pages accurately', () => {
  const data = [1, 2, 3, 4, 5, 6, 7];
  const p2 = paginateArray(data, 2, 3);
  assert.deepEqual(p2.items, [4, 5, 6]);
  assert.equal(p2.totalPages, 3);
  assert.equal(paginateArray(data, 99, 3).page, 3);
});

test('escapeCsvCell guards against CSV formula injection and quotes commas', () => {
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(escapeCsvCell('hello, world'), '"hello, world"');
  const doc = buildCsvDocument(['ID', 'Note'], [['RES-1', 'Refund, pending']]);
  assert.equal(doc, 'ID,Note\nRES-1,"Refund, pending"');
});

test('formatBytes formats byte sizes cleanly', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(2 * 1024 * 1024), '2.00 MB');
});

test('classifyDemoMessage classifies refund, payment, and delivery messages deterministically', () => {
  const refund = classifyDemoMessage('I am still waiting for my refund please help');
  assert.equal(refund.category, 'Refund');
  assert.equal(refund.priority, 'high');

  const payment = classifyDemoMessage('Unacceptable! I was double charged on my card immediately fix this');
  assert.equal(payment.category, 'Payment');
  assert.equal(payment.emotion, 'angry');
  assert.equal(payment.priority, 'critical');
});
