import * as web3 from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import { evmRefusal, solanaRefusal } from './signGuard';

const me = web3.Keypair.generate().publicKey;
const other = web3.Keypair.generate().publicKey;
const TOKEN = new web3.PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const tx = (programId: web3.PublicKey, data: number[]): web3.VersionedTransaction =>
  new web3.VersionedTransaction(new web3.TransactionMessage({ payerKey: me, recentBlockhash: other.toBase58(), instructions: [new web3.TransactionInstruction({ programId, data: Buffer.from(data), keys: [{ pubkey: other, isSigner: false, isWritable: true }, { pubkey: me, isSigner: true, isWritable: true }] })] }).compileToV0Message());

describe('solanaRefusal', () => {
  it('refuses handing over the wallet, its token accounts, or spending rights', () => {
    expect(solanaRefusal(tx(web3.SystemProgram.programId, [1, 0, 0, 0, ...other.toBytes()]))).toMatch(/another program/);
    expect(solanaRefusal(tx(TOKEN, [4, 255, 0, 0, 0, 0, 0, 0, 0]))).toMatch(/spend your tokens/);
    expect(solanaRefusal(tx(TOKEN, [13, 255, 0, 0, 0, 0, 0, 0, 0, 6]))).toMatch(/spend your tokens/);
    expect(solanaRefusal(tx(TOKEN, [6, 2, 1, ...other.toBytes()]))).toMatch(/token account/);
  });
  it('lets through what trades, payments and launches do', () => {
    expect(solanaRefusal(tx(web3.SystemProgram.programId, [2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
    expect(solanaRefusal(tx(TOKEN, [12, 1, 0, 0, 0, 0, 0, 0, 0, 6]))).toBeNull();
    expect(solanaRefusal(tx(TOKEN, [9]))).toBeNull();
    expect(solanaRefusal(tx(TOKEN, [6, 0, 0]))).toBeNull();
    expect(solanaRefusal(tx(TOKEN, [6, 1, 0]))).toBeNull();
  });
});

describe('evmRefusal', () => {
  const typed = (primaryType: string): unknown[] => ['0x1', JSON.stringify({ primaryType, domain: {}, types: {}, message: {} })];
  it('refuses blind signatures, later-spending permits, delegation and approve-all', () => {
    expect(evmRefusal('eth_sign', ['0x1', '0x2'])).not.toBeNull();
    expect(evmRefusal('secp256k1_sign', ['0x2'])).not.toBeNull();
    for (const t of ['Permit', 'PermitSingle', 'OrderComponents']) expect(evmRefusal('eth_signTypedData_v4', typed(t))).not.toBeNull();
    expect(evmRefusal('eth_signTypedData_v4', ['0x1', 'nonsense'])).not.toBeNull();
    expect(evmRefusal('eth_sendTransaction', [{ authorizationList: [] }])).not.toBeNull();
    expect(evmRefusal('eth_sendTransaction', [{ data: '0xa22cb465' + '0'.repeat(128) }])).not.toBeNull();
  });
  it('lets through every signature Aretia asks for', () => {
    for (const t of ['ReceiveWithAuthorization', 'TransferWithAuthorization', 'PermitBatchWitnessTransferFrom', 'NonceMapping', 'Agent', 'HyperliquidTransaction:ApproveBuilderFee', 'HyperliquidTransaction:Withdraw']) expect(evmRefusal('eth_signTypedData_v4', typed(t))).toBeNull();
    expect(evmRefusal('eth_sendTransaction', [{ data: '0x095ea7b3' }])).toBeNull();
    expect(evmRefusal('personal_sign', ['0x1', '0x2'])).toBeNull();
    expect(evmRefusal('eth_chainId', undefined)).toBeNull();
  });
});
