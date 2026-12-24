import { describe, expect, it } from 'vitest';
import { pack, unpack } from '../lib/leads/file';
import { BOTCAST_COLUMNS, botcastFromRows, leadsFromRows, REQUIRED_COLUMNS } from '../lib/leads/fromSheet';
import { botcastTotals } from '../lib/metrics';

const row = (sent: string, ns: string, n: number, replyAt = '', reply = '') => [sent, ns, `הודעת בוטקאסט - ${n}`, String(n), replyAt, reply];
const buy = (ns: string, at: string, amount: number | null = 50, fromLead = false) => ({ ns, p: { at, amount, fromLead } });
const H = [...BOTCAST_COLUMNS];

describe('the botcast tab', () => {
  it('counts a purchase once, for the last message in the 24 hours before it', () => {
    const b = botcastFromRows([H, row('01/12/2026 13:00', 'A', 1), row('01/12/2026 18:00', 'A', 2)], [
      buy('A', '2026-12-01T17:00:00.000Z', 19.99), buy('A', '2026-12-02T16:00:00.000Z', 10), // 24 שעות בדיוק אחרי מסר 2
      buy('A', '2026-12-02T16:00:01.000Z'), buy('A', '2026-12-01T10:59:00.000Z'), // אחרי החלון, ולפני השליחה
    ])!;
    expect(b.messages.map((m) => [m.num, m.sent, m.purchases, m.buyers, m.amount])).toEqual([[1, 1, 0, 0, 0], [2, 1, 2, 1, 29.99]]);
    // לפני: 10:59Z לפני מסר 1. 17:00Z ו-16:00Z הם אחרי שני המסרים
    expect(b.before).toEqual({ purchases: 1, amount: 50 });
  });
  it('compares with the 24 hours before a message, each purchase once', () => {
    const b = botcastFromRows([H, row('03/12/2026 13:00', 'A', 1), row('03/12/2026 20:00', 'A', 2)], [
      buy('A', '2026-12-02T11:00:00.000Z', 1.1), buy('A', '2026-12-02T10:59:59.000Z'), // 24 שעות בדיוק לפני מסר 1, ומחוץ לחלון
      buy('A', '2026-12-03T10:00:00.000Z', 2.2), buy('A', '2026-12-03T11:00:00.000Z', 4, true), buy('B', '2026-12-03T10:00:00.000Z'), // משורת ליד, ומי שלא קיבל
    ])!;
    expect(b.before).toEqual({ purchases: 2, amount: 3.3 });
    expect(b.messages[0].purchases).toBe(0);
  });
  it('a reply counts toward a purchase only when it came before it', () => {
    const rows = [H, row('01/12/2026 13:00', 'A', 1, '01/12/2026 14:00', 'Yes'), row('01/12/2026 13:00', 'B', 1, '01/12/2026 20:00', 'Yes'), row('01/12/2026 13:00', 'C', 1, '01/12/2026 14:00')];
    const b = botcastFromRows(rows, [buy('A', '2026-12-01T13:00:00.000Z'), buy('B', '2026-12-01T13:00:00.000Z')])!;
    expect(b.messages[0]).toMatchObject({ sent: 3, replied: 3, purchases: 2, repliedPurchases: 1 });
    expect(b).toMatchObject({ people: 3, repliers: 3, repliersNoPurchase: 1 });
  });
  it('a date without an hour is the usual sending hour, and a purchase taken from a lead row has no real time', () => {
    const b = botcastFromRows([H, row('06/12/2026', 'A', 1, '06/12/2026 15:00', 'Hi')], [buy('A', '2026-12-06T10:00:00.000Z'), buy('A', '2026-12-06T12:00:00.000Z', 5, true)])!;
    expect(b.messages[0].firstAt).toBe('2026-12-06T11:00:00.000Z');
    expect(b.messages[0].purchases).toBe(0);
    expect(b.repliersNoPurchase).toBe(0);
  });
  it('is hidden when a column is missing, and keeps no ids or reply text in the file', () => {
    expect(botcastFromRows([['x']], [])).toBeNull();
    const lead = REQUIRED_COLUMNS.map((c) => ({ 'תאריך כניסה': '01/12/2026 10:00', 'קוד מזהה': 'NS1' })[c as string] ?? '');
    const f = leadsFromRows([[...REQUIRED_COLUMNS], lead], null, new Date(), null, null, { botcast: [H, row('01/12/2026 13:00', 'NS1', 1, '', 'secret words')] });
    const json = pack(f);
    expect(json).not.toMatch(/NS1|secret/);
    expect(unpack(JSON.parse(json)).botcast).toEqual(f.botcast);
  });
  it('picks the best message by reply rate, only among messages with enough sends', () => {
    const m = { name: '', num: 1, sent: 1000, replied: 50, purchases: 20, buyers: 20, amount: 10.1, repliedPurchases: 2, firstAt: '', lastAt: '' };
    const t = botcastTotals({ people: 1, repliers: 1, repliersNoPurchase: 0, before: { purchases: 0, amount: 0 }, messages: [{ ...m, name: 'a' }, { ...m, name: 'b', sent: 2000, replied: 200, purchases: 30 }, { ...m, name: 'c', sent: 50, replied: 50 }] });
    expect([t.bestReply?.name, t.sent, t.amount]).toEqual(['b', 3050, 30.3]);
  });
});
