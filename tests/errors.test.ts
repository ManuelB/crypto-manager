import { expect, it } from 'vitest';
import { ContractFunctionZeroDataError } from 'viem';
import { messageOf } from '../src/app/errors';

it('explains that a contract is missing on the network', () => {
  expect(messageOf(new ContractFunctionZeroDataError({ functionName: 'get' }))).toBe('Not found. The smart contract does not exist on this network yet.');
});

it('explains reverts and keeps unknown messages', () => {
  expect(messageOf({ shortMessage: 'The contract function "claim" reverted.', details: 'WrongDomain()' })).toMatch(/not valid for this domain/);
  expect(messageOf(new Error('Something else'))).toBe('Something else');
});
