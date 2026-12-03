import { z } from 'zod';

export const branchModuleKeys = ['LAB','PHARMACY','IPD'] as const;
export type BranchModuleKey = (typeof branchModuleKeys)[number];

export const branchModuleUpdateInput = z.strictObject({
  enabled: z.boolean(),
  expected_version: z.number().int().min(0).max(2_147_483_646),
});

export function moduleForOperation(operation: string): BranchModuleKey | null {
  if (operation.startsWith('LAB_')) return 'LAB';
  if (operation.startsWith('PHARMACY_')) return 'PHARMACY';
  if (operation.startsWith('IPD_') || operation.startsWith('NHCX_') || operation.startsWith('TPA_')) return 'IPD';
  return null;
}
