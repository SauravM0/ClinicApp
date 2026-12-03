import { describe, expect, it } from 'vitest';
import { branchModuleKeys, branchModuleUpdateInput, moduleForOperation } from '../../src/packages/contracts/enterprise-modules';

describe('enterprise branch modules', () => {
  it('defines the modules that can be configured by a branch admin', () => {
    expect(branchModuleKeys).toEqual(['LAB','PHARMACY','IPD']);
  });

  it('requires optimistic versioning when changing a module setting', () => {
    expect(branchModuleUpdateInput.safeParse({enabled:false,expected_version:0}).success).toBe(true);
    expect(branchModuleUpdateInput.safeParse({enabled:false}).success).toBe(false);
    expect(branchModuleUpdateInput.safeParse({enabled:'false',expected_version:0}).success).toBe(false);
  });

  it('maps operational mutations to their module and leaves admin changes ungated', () => {
    expect(moduleForOperation('LAB_RESULT_VERIFIED')).toBe('LAB');
    expect(moduleForOperation('PHARMACY_STOCK_RECEIVED')).toBe('PHARMACY');
    expect(moduleForOperation('IPD_DISCHARGE_COMPLETED')).toBe('IPD');
    expect(moduleForOperation('BRANCH_MODULE_UPDATED')).toBeNull();
  });
});
