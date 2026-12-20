import { describe, expect, it } from 'vitest';
import { AddressBook, BOOK_MAX, cleanLabel } from './addressBook.js';
import type { Finding, Subject, Verdict } from './types.js';
import type { StorageLike } from '../history.js';

const memory = (): StorageLike & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};
const subject: Subject = { kind: 'solana-token', chain: 'solana', value: 'Tok3nTok3nTok3nTok3nTok3nTok3nTok3nTok3nTok3', label: 'ABC', icon: null };
const f = (id: string, severity: Finding['severity']): Finding => ({ id, severity, title: `title ${id}`, detail: 'd' });

describe('the address book', () => {
  const A = 'GkXn6PUubyYHHE1h7tVd9bGswwSKoLaGBdBr4eDUdaWa';
  const B = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
  it('keeps a book for each wallet, apart', () => {
    const m = memory();
    new AddressBook(m, 'OWNER1').trust(A, 'Mum');
    expect(new AddressBook(m, 'OWNER1').list()).toHaveLength(1);
    expect(new AddressBook(m, 'OWNER2').list()).toEqual([]);
    expect(new AddressBook(m, null).list()).toEqual([]);
  });
  it('remembers a recipient once, keeps the name of a saved one, and finds EVM addresses in any letter case', () => {
    const book = new AddressBook(memory(), 'O');
    book.trust(A, 'Mum');
    book.rememberSent(A);
    book.rememberSent(B);
    book.rememberSent(B.toLowerCase());
    expect(book.list()).toHaveLength(2);
    expect(book.find(A)).toMatchObject({ label: 'Mum', trusted: true });
    expect(book.find(B.toUpperCase().replace('0X', '0x'))).toMatchObject({ trusted: false, label: null });
    book.remove(A);
    expect(book.find(A)).toBeNull();
  });
  it('cleans a name, caps the book, and ignores damaged storage', () => {
    expect(cleanLabel('  Mum\u0000\u0007 ' + 'x'.repeat(100))).toHaveLength(40);
    const m = memory();
    const book = new AddressBook(m, 'O');
    for (let i = 0; i < BOOK_MAX + 20; i++) book.rememberSent('0x' + i.toString(16).padStart(40, '0'));
    expect(book.list()).toHaveLength(BOOK_MAX);
    m.data.set('aretia-shield-book-v1:O', '{oops');
    expect(book.list()).toEqual([]);
    m.data.set('aretia-shield-book-v1:O', JSON.stringify([{ address: 'x' }, null]));
    expect(book.list()).toEqual([]);
  });
});

describe('the guard for Pay', () => {
  const MINE = 'GkXn6PUubyYHHE1h7tVd9bGswwSKoLaGBdBr4eDUdaWa';
  const FAKE = MINE.slice(0, 4) + 'ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ' + MINE.slice(-4);
  const known = [{ address: MINE, label: 'Mum', trusted: true, lastUsed: 1 }];
  it('is calm for an address you saved, and for your own wallet', async () => {
    const { guardRecipient } = await import('./guard.js');
    expect(guardRecipient(MINE, known, null)).toMatchObject({ needsAck: false, findings: [{ id: 'trusted', severity: 'ok' }] });
    expect(guardRecipient(MINE, [], MINE).findings[0]!.id).toBe('own');
  });
  it('blocks until acknowledged when the address imitates one you know', async () => {
    const { guardRecipient } = await import('./guard.js');
    const g = guardRecipient(FAKE, known, null);
    expect(g.needsAck).toBe(true);
    expect(g.findings[0]).toMatchObject({ id: 'lookalike', severity: 'bad' });
    expect(g.findings[0]!.title).toMatch(/Mum/);
  });
  it('notes a first payment to a stranger, without blocking', async () => {
    const { guardRecipient } = await import('./guard.js');
    const g = guardRecipient('9wFFyRfZBsuAha4YcuxcXLKwMxJR43S7fPfQLusDBzvT', known, null);
    expect(g).toMatchObject({ needsAck: false, findings: [{ id: 'first-time', severity: 'note' }] });
  });
});
