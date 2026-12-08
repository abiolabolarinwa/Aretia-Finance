import { describe, expect, it } from 'vitest';
import { faceLevel, POSES, poseFor, poseForChange } from './walletMoodFace';

describe('the balance face', () => {
  it('follows how far the value moved in the last day', () => {
    expect(faceLevel(12)).toBe('thrilled');
    expect(faceLevel(1)).toBe('happy');
    expect(faceLevel(0.2)).toBe('calm');
    expect(faceLevel(null)).toBe('calm');
    expect(faceLevel(-1)).toBe('worried');
    expect(faceLevel(-8)).toBe('shocked');
  });
});

describe('the 18 poses', () => {
  const base = { connected: true, loading: false, hidden: false, usd: 100, changePct: 0, depositHover: false };
  it('follow the day change in twelve steps', () => {
    expect(poseForChange(25)).toBe('laugh');
    expect(poseForChange(12)).toBe('tongue');
    expect(poseForChange(6)).toBe('wink');
    expect(poseForChange(3)).toBe('grin');
    expect(poseForChange(1)).toBe('smile');
    expect(poseForChange(0)).toBe('calm');
    expect(poseForChange(-1)).toBe('skeptical');
    expect(poseForChange(-3)).toBe('worried');
    expect(poseForChange(-7)).toBe('sad');
    expect(poseForChange(-15)).toBe('cheeks');
    expect(poseForChange(-25)).toBe('angry');
    expect(poseForChange(-50)).toBe('facepalm');
  });
  it('show what is happening first', () => {
    expect(poseFor({ ...base, connected: false })).toBe('wave');
    expect(poseFor({ ...base, depositHover: true })).toBe('crossed');
    expect(poseFor({ ...base, hidden: true })).toBe('shush');
    expect(poseFor({ ...base, usd: null })).toBe('laptop');
    expect(poseFor({ ...base, usd: 0 })).toBe('shrug');
    expect(poseFor({ ...base, changePct: null })).toBe('thinking');
    expect(POSES).toHaveLength(18);
  });
});
