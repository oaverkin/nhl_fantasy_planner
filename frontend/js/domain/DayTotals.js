// Day total like ESPN's box score (the TOTALS row): players in slots count, bench and IR do not.
// A player row: skaters 16 values (GP..DEF) or goalies 8 (GS..SV%), the slot number comes last.
class DayTotals {
  static isGoalieRow(a) { return a.length <= 9; }

  static slotOf(a) { return a[a.length - 1]; }

  /** Player rows that go into the total. If the slot is unknown (old data), all count. */
  static counted(dayRows, goalie) {
    return Object.values(dayRows || {}).filter(a =>
      DayTotals.isGoalieRow(a) === goalie && DayTotals.slotOf(a) !== BENCH_SLOT_ID && DayTotals.slotOf(a) !== IR_SLOT_ID);
  }

  /**
   * @param dayRows { name: [stats..., slot] } for one day
   * @param goalie true for goalies
   * @returns { count, values } values in column order (skaters without GP), or null if there is nothing to count
   */
  static compute(dayRows, goalie) {
    const rows = DayTotals.counted(dayRows, goalie);
    if (!rows.length) return null;
    const sum = i => rows.reduce((t, a) => t + (+a[i] || 0), 0);
    if (goalie) {
      const ga = sum(2), sv = sum(3), min = sum(5);
      return { count: rows.length, values: [sum(0), sum(1), ga, sv, sum(4), min, min ? ga * 60 / min : 0, sv + ga ? sv / (sv + ga) : 0] };
    }
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(sum);       // G A PTS +/- PIM PPP SHP GWG SHFT
    values.push(sum(10) / rows.length);                          // ATOI: the average
    [11, 12, 13, 14, 15].forEach(i => values.push(sum(i)));     // HAT SOG HIT BLK DEF
    return { count: rows.length, values };
  }
}
