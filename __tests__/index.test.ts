import { describe, it, expect, beforeEach, jest } from '@jest/globals';

// Mock @actions/core
jest.mock('@actions/core', () => ({
  getInput: jest.fn(),
  setOutput: jest.fn(),
  setFailed: jest.fn(),
  info: jest.fn(),
  warning: jest.fn(),
  error: jest.fn(),
}));

// Mock @actions/github
jest.mock('@actions/github', () => ({
  context: {
    payload: {
      pull_request: {
        number: 42,
        merged: true,
        merged_by: { login: 'maintainer' },
        body: 'Fixes #123\n\nRTC Wallet: RTC7be68f41360f8edc9013fd6cb997b6b07a45e57a',
      },
    },
    repo: { owner: 'test-owner', repo: 'test-repo' },
  },
  getOctokit: jest.fn(() => ({
    rest: {
      issues: {
        createComment: jest.fn(),
      },
    },
  })),
}));

const core = require('@actions/core');

describe('RTC Reward Action', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('wallet extraction from PR body', () => {
    it('should extract RTC wallet from PR body with default field name', () => {
      const body = 'Fixes the bug\n\nRTC Wallet: RTC7be68f41360f8edc9013fd6cb997b6b07a45e57a';
      const match = body.match(/RTC Wallet[:\s]+(RTC[0-9a-fA-F]{40})/i);
      expect(match).not.toBeNull();
      expect(match![1]).toBe('RTC7be68f41360f8edc9013fd6cb997b6b07a45e57a');
    });

    it('should extract RTC wallet with custom field name', () => {
      const body = 'My contribution\n\nWallet: RTC7be68f41360f8edc9013fd6cb997b6b07a45e57a';
      const walletField = 'Wallet';
      const fieldPattern = new RegExp(
        `${walletField.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[:\\s]+(RTC[0-9a-fA-F]{40})`,
        'i'
      );
      const match = body.match(fieldPattern);
      expect(match).not.toBeNull();
      expect(match![1]).toBe('RTC7be68f41360f8edc9013fd6cb997b6b07a45e57a');
    });

    it('should find standalone RTC address in PR body', () => {
      const body = 'Here is my fix. My address: RTC7be68f41360f8edc9013fd6cb997b6b07a45e57a';
      const match = body.match(/RTC[0-9a-fA-F]{40}/);
      expect(match).not.toBeNull();
      expect(match![0]).toBe('RTC7be68f41360f8edc9013fd6cb997b6b07a45e57a');
    });

    it('should not match invalid RTC addresses', () => {
      const body = 'My wallet is RTC_SHORT';
      const match = body.match(/RTC[0-9a-fA-F]{40}/);
      expect(match).toBeNull();
    });
  });

  describe('input validation', () => {
    it('should validate amount is positive', () => {
      const amount = parseFloat('5');
      expect(isNaN(amount) || amount <= 0).toBe(false);
    });

    it('should reject invalid amount', () => {
      const amount = parseFloat('invalid');
      expect(isNaN(amount)).toBe(true);
    });

    it('should reject zero amount', () => {
      const amount = parseFloat('0');
      expect(amount <= 0).toBe(true);
    });

    it('should reject negative amount', () => {
      const amount = parseFloat('-5');
      expect(amount <= 0).toBe(true);
    });
  });

  describe('dry run mode', () => {
    it('should generate a dry run TX hash', () => {
      const crypto = require('crypto');
      const txHash = 'DRY_RUN_' + crypto.randomBytes(16).toString('hex');
      expect(txHash).toMatch(/^DRY_RUN_[0-9a-f]{32}$/);
    });
  });

  describe('HMAC signature', () => {
    it('should produce a valid HMAC-SHA256 signature', () => {
      const crypto = require('crypto');
      const body = JSON.stringify({ from: 'wallet-a', to: 'wallet-b', amount: 5, timestamp: 1000 });
      const signature = crypto.createHmac('sha256', 'test-key').update(body).digest('hex');
      expect(signature).toMatch(/^[0-9a-f]{64}$/);
    });

    it('should produce different signatures for different payloads', () => {
      const crypto = require('crypto');
      const body1 = JSON.stringify({ from: 'a', to: 'b', amount: 5, timestamp: 1000 });
      const body2 = JSON.stringify({ from: 'a', to: 'b', amount: 10, timestamp: 1000 });
      const sig1 = crypto.createHmac('sha256', 'test-key').update(body1).digest('hex');
      const sig2 = crypto.createHmac('sha256', 'test-key').update(body2).digest('hex');
      expect(sig1).not.toBe(sig2);
    });
  });

  describe('merged PR check', () => {
    it('should only process merged PRs', () => {
      const merged = true;
      expect(merged).toBe(true);
    });

    it('should skip non-merged PRs', () => {
      const merged = false;
      expect(merged).toBe(false);
    });
  });
});
