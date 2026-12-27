// The league's transactions (/api/transactions): filters, new ones, what to show of each. Dates are the reader's own, like the times.
class Transactions {
  static DAYS = 14;    // shown by default, and where new ones are looked for

  /** The reader's own date of a moment (ms). */
  static localDate(ms) {
    const d = new Date(ms), two = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  }

  /** { from, to }: the last DAYS days. */
  static defaultRange(now = Date.now()) {
    const to = Transactions.localDate(now);
    return { from: DateUtil.addDays(to, 1 - Transactions.DAYS), to };
  }

  /** @param f { kind: 'add' | 'drop' | 'trade' | '', team: league team id or 0, from, to } */
  static filter(tx, f) {
    return tx.filter(x => {
      const day = Transactions.localDate(x.t);
      return day >= f.from && day <= f.to && (!f.kind || Transactions.kinds(x).includes(f.kind)) && (!f.team || Transactions.teams(x).includes(f.team));
    });
  }

  static kinds(x) {
    if (x.h === 'tr') return ['trade'];
    return [x.m.some(m => m[2]) ? 'add' : '', x.m.some(m => !m[2]) ? 'drop' : ''].filter(Boolean);
  }

  /** League teams the transaction is about. */
  static teams(x) { return [...new Set([x.tm, ...x.m.flatMap(m => [m[1], m[2]])])].filter(Boolean); }

  /** Its moves, adds before drops: [{ kind: 'add' | 'drop' | 'trade', id, to }]. */
  static moves(x) {
    const kind = m => (x.h === 'tr' ? 'trade' : m[2] ? 'add' : 'drop');
    return x.m.map(m => ({ kind: kind(m), id: m[0], to: m[2] })).sort((a, b) => (a.kind === 'drop') - (b.kind === 'drop'));
  }

  static countNew(tx, seen) { return tx.filter(x => x.t > seen).length; }

  /** When the latest one was made (ms), 0 if there are none. */
  static newest(tx) { return tx.reduce((t, x) => Math.max(t, x.t), 0); }

  /** [{ day, rows }] in the order of the list. */
  static byDay(tx) {
    const out = [];
    tx.forEach(x => {
      const day = Transactions.localDate(x.t);
      if (!out.length || out[out.length - 1].day !== day) out.push({ day, rows: [] });
      out[out.length - 1].rows.push(x);
    });
    return out;
  }
}
