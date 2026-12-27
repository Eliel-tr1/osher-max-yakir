'use client';

import type { Botcast } from '@/lib/leads/types';
import { BOTCAST_WINDOW_HOURS } from '@/lib/leads/fromSheet';
import { botcastTotals, BOTCAST_MIN_SENT } from '@/lib/metrics';
import { Fold, fmtDay, Info, SimpleTable, Stats, money, nf } from '../charts';

/** השיעורים כאן קטנים (1% עד 9%), ולכן עם ספרה אחת אחרי הנקודה */
const pct = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : '-');

/**
 * הבוטקאסט: רצף המסרים הקבוע, מהלשונית "דיוורי בוטקאסט" (בקשת ירדן, 24/12/2026).
 * לא מושפע מטווח התאריכים, כמו סקשן הדיוור.
 */
export function BotcastSection({ botcast, open, onToggle }: { botcast: Botcast; open: boolean; onToggle: () => void }) {
  const t = botcastTotals(botcast);
  return (
    <Fold
      id="botcast" title="בוטקאסט" open={open} onToggle={onToggle}
      stats={[
        { label: 'מסרים שנשלחו', value: nf.format(t.sent) },
        { label: 'ענו', value: pct(t.replied, t.sent) },
        { label: 'ענו ואז רכשו', value: nf.format(t.repliedPurchases) },
      ]}
    >
      <Stats items={[
        { label: 'ענו ואז רכשו', value: nf.format(t.repliedPurchases), sub: `רכישות עד ${BOTCAST_WINDOW_HOURS} שעות אחרי המסר` },
        { label: 'אנשים שקיבלו', value: nf.format(botcast.people), sub: `${nf.format(t.sent)} מסרים` },
        { label: 'אנשים שענו', value: nf.format(botcast.repliers), sub: `${pct(botcast.repliers, botcast.people)} מהאנשים` },
        { label: 'ענו ולא רכשו', value: nf.format(botcast.repliersNoPurchase), sub: 'אין להם רכישה רשומה' },
      ]} />
      {t.bestReply && <p className="hint">הכי הרבה תגובות: <b>{t.bestReply.name}</b> ({pct(t.bestReply.replied, t.bestReply.sent)}).</p>}
      <h3>
        רכישות לפני ואחרי מסר{' '}
        <Info>
          אותם אנשים, {BOTCAST_WINDOW_HOURS} שעות לפני כל מסר ו-{BOTCAST_WINDOW_HOURS} שעות אחריו. רק הפרש ברור לטובת &quot;אחרי&quot; מרמז שהמסר הביא רכישות, וגם אז זו לא הוכחה.
        </Info>
      </h3>
      <SimpleTable
        headers={['מתי', 'רכישות', 'סכום']}
        rows={[
          { key: 'before', cells: [`${BOTCAST_WINDOW_HOURS} שעות לפני מסר`, nf.format(botcast.before.purchases), money.format(botcast.before.amount)] },
          { key: 'after', cells: [`${BOTCAST_WINDOW_HOURS} שעות אחרי מסר`, nf.format(t.purchases), money.format(t.amount)] },
        ]}
      />
      <h3>
        לפי מסר{' '}
        <Info>
          רכישה נספרת עד {BOTCAST_WINDOW_HOURS} שעות אחרי השליחה, למסר האחרון שנשלח לפניה. היא לא בהכרח בזכות המסר. &quot;ענו ואז רכשו&quot; הוא הקשר הקרוב יותר.
          המסרים הראשונים נשלחים לאנשים חדשים יותר, ולכן ההשוואה בין מסרים היא כיוון ולא מבחן. מסר עם פחות מ-{BOTCAST_MIN_SENT} שליחות לא נבחר כמוביל.
        </Info>
      </h3>
      <SimpleTable
        headers={['מסר', 'נשלחו', 'ענו', '% ענו', 'ענו ואז רכשו', 'רכישות אחרי', '% רכישות', 'סכום', 'שליחה אחרונה']}
        rows={botcast.messages.map((m) => ({
          key: m.name,
          cells: [m.name, nf.format(m.sent), nf.format(m.replied), pct(m.replied, m.sent), nf.format(m.repliedPurchases), nf.format(m.purchases), pct(m.purchases, m.sent), money.format(m.amount), fmtDay(m.lastAt.slice(0, 10))],
        }))}
        max={20}
      />
    </Fold>
  );
}
