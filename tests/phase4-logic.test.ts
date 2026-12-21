import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSimplePdfBuffer,
  clusterComplaints,
  computeCalibrationMetrics,
  detectMultilingualText,
  extractPreservableEntities,
  isAlertInCooldown,
  sanitizeFeedbackRecord,
  scoreIncidentAnomaly,
  scoreKnowledgeGap,
  verifyEntitiesPreserved,
} from '../src/utils/phase4-logic.ts';

test('detectMultilingualText detects Telugu, Hindi, Tamil, and mixed-language inputs', () => {
  assert.equal(detectMultilingualText('నా ఆర్డర్ ఇంకా రాలేదు').primaryLanguage, 'te');
  assert.equal(detectMultilingualText('मेरा रिफंड अभी तक नहीं आया').primaryLanguage, 'hi');
  assert.equal(detectMultilingualText('எனது ஆர்டர் இன்னும் வரவில்லை').primaryLanguage, 'ta');
  const mixed = detectMultilingualText('My order ORD-4821 నాకు ఇంకా రాలేదు');
  assert.equal(mixed.isMixedLanguage, true);
  assert.ok(mixed.detectedLanguages.includes('te'));
  assert.ok(mixed.detectedLanguages.includes('en'));
});

test('verifyEntitiesPreserved verifies order IDs, amounts, dates, and product names', () => {
  const src = 'Refund $189.00 for AeroSound ORD-4821 by 2026-12-20.';
  assert.ok(extractPreservableEntities(src).includes('ORD-4821'));
  assert.equal(verifyEntitiesPreserved(src, 'ORD-4821 AeroSound $189.00 2026-12-20 వాపసు').preserved, true);
  assert.equal(verifyEntitiesPreserved(src, 'మీ వాపసు ప్రాసెస్ అవుతోంది').preserved, false);
});

test('clusterComplaints groups similar payment outage reports and detects anomalies', () => {
  const now = new Date();
  const clusters = clusterComplaints([
    { id: 1, customerId: 10, category: 'Payment', text: 'Duplicate card charge at checkout payment gateway error', createdAt: now },
    { id: 2, customerId: 11, category: 'Payment', text: 'Payment gateway error charged twice at checkout', createdAt: now },
    { id: 3, customerId: 12, category: 'Delivery', text: 'Package box crushed on arrival', createdAt: now },
  ]);
  const payCluster = clusters.find((c) => c.category === 'Payment');
  assert.ok(payCluster);
  assert.equal(payCluster!.items.length, 2);
  const score = scoreIncidentAnomaly({ currentCount: 6, baselineAvg: 1.5, affectedCustomers: 4, category: 'Payment' });
  assert.equal(score.isAnomaly, true);
  assert.equal(score.severity, 'critical');
});

test('isAlertInCooldown suppresses duplicate alerts inside cooldown window', () => {
  const tenMinAgo = new Date(Date.now() - 10 * 60_000);
  assert.equal(isAlertInCooldown(tenMinAgo, 60), true);
  assert.equal(isAlertInCooldown(tenMinAgo, 5), false);
});

test('scoreKnowledgeGap scores high-frequency missing topics as high/critical priority', () => {
  const res = scoreKnowledgeGap({ frequency: 9, affectedCustomers: 5, docCoverageScore: 0.1, escalationRate: 0.8 });
  assert.ok(res.impactScore >= 75);
  assert.equal(res.priority, 'critical');
});

test('sanitizeFeedbackRecord masks PII and filters low-information strings', () => {
  assert.equal(sanitizeFeedbackRecord('ok').qualityPassed, false);
  const good = sanitizeFeedbackRecord('Charged twice on card 4111 1111 1111 1234 please help');
  assert.equal(good.qualityPassed, true);
  assert.ok(!good.maskedText.includes('4111 1111'));
});

test('computeCalibrationMetrics evaluates Brier score and drift accurately', () => {
  const cal = computeCalibrationMetrics([
    { predicted: 0.9, actual: true },
    { predicted: 0.85, actual: true },
    { predicted: 0.1, actual: false },
    { predicted: 0.2, actual: false },
    { predicted: 0.8, actual: true },
  ]);
  assert.equal(cal.driftStatus, 'well_calibrated');
  assert.ok((cal.brierScore ?? 1) < 0.1);
});

test('buildSimplePdfBuffer creates valid PDF 1.4 header and EOF trailer', () => {
  const buf = buildSimplePdfBuffer('ResolveAI Report', ['Tickets: 12', 'CSAT: 4.5']);
  const str = buf.toString('utf8');
  assert.ok(str.startsWith('%PDF-1.4'));
  assert.ok(str.endsWith('%%EOF'));
});
