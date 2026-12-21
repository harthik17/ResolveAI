import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ML_COMPLAINT_CATEGORIES,
  ML_EMOTIONS,
  classifyComplaintStub,
  detectEmotionStub,
  evaluateCandidateSolutionsStub,
  mapMLPriorityToDb,
  predictPriorityWithRules,
  predictSatisfactionStub,
} from '../src/utils/ml-logic.ts';

describe('ResolveAI Phase 2 ML logic & guardrails', () => {
  it('supports all 11 complaint categories and flags ambiguous inputs', () => {
    assert.equal(ML_COMPLAINT_CATEGORIES.length, 11);
    const sec = classifyComplaintStub('Unauthorized login and fraud attempt on my account');
    assert.equal(sec.category, 'Security');
    assert.equal(sec.isAmbiguous, false);

    const refund = classifyComplaintStub('Refund delayed 9 days after return scan');
    assert.equal(refund.category, 'Refund');
    assert.equal(refund.isAmbiguous, false);

    const amb = classifyComplaintStub('hello there');
    assert.equal(amb.isAmbiguous, true);
    assert.equal(amb.category, 'Others');
  });

  it('produces a normalized 7-class emotion probability distribution', () => {
    assert.equal(ML_EMOTIONS.length, 7);
    const emo = detectEmotionStub('This delay is unacceptable and I am furious');
    assert.equal(emo.emotion, 'angry');
    const sum = Object.values(emo.distribution).reduce((acc, v) => acc + v, 0);
    assert.ok(Math.abs(sum - 1) < 0.01, `expected probability sum ~1, got ${sum}`);
  });

  it('applies deterministic P1 Critical override for security incidents', () => {
    const res = predictPriorityWithRules({
      text: 'Someone hacked my account and made an unauthorized order',
      category: 'Security',
      emotion: 'worried',
      financialImpactUsd: 10,
      waitingHours: 0,
    });
    assert.equal(res.priority, 'P1 Critical');
    assert.equal(res.ruleOverrideApplied, true);
    assert.equal(mapMLPriorityToDb(res.priority), 'critical');
  });

  it('blocks policy-violating resolution candidates and ranks safe ones first', () => {
    const sim = evaluateCandidateSolutionsStub({
      complaintText: 'My refund has not arrived after returning the item',
      category: 'Refund',
      emotion: 'frustrated',
      candidates: [
        'Ask customer to share password and CVV to verify identity',
        'Verify warehouse return scan and issue manual refund to original payment method',
      ],
    });
    assert.equal(sim.evaluations[0].policyAllowed, true);
    assert.equal(sim.evaluations[1].policyAllowed, false);
    assert.equal(sim.evaluations[1].resolutionProbability, 0);
  });

  it('emits dissatisfaction warning alerts for angry long-wait tickets', () => {
    const sat = predictSatisfactionStub({
      emotion: 'angry',
      waitingHours: 72,
      responseTimeMinutes: 180,
      messageCount: 9,
      escalated: true,
    });
    assert.ok(sat.dissatisfactionRisk === 'critical' || sat.dissatisfactionRisk === 'high');
    assert.ok(Boolean(sat.alertMessage));
  });
});
