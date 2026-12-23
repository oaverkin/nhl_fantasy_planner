// Rules for a player in the week's plan: position, whether on the roster that day, whether in IR.
class PlayerRules {
  /** F, D or G for slot assignment. */
  static group(p) {
    return p.pos === GOALIE_ID ? 'G' : p.pos === DEFENSEMAN_ID ? 'D' : 'F';
  }

  /** Whether the player is on the roster that day ("from day" and "dropped from day" count). */
  static presentOn(p, iso, weekFirstIso) {
    return !((p.from && iso < p.from) || (p.dropped && iso >= (p.dropFrom || weekFirstIso)));
  }

  /**
   * How the roster move shows in the player's cell that day:
   * away: not on the roster; gone: away because he was dropped (not "not added yet");
   * move: 'out' on the day he is dropped from, 'in' on the day he is added from, otherwise ''.
   */
  static moveOn(p, iso, weekFirstIso) {
    const dropFrom = p.dropped ? (p.dropFrom || weekFirstIso) : '';
    return {
      away: !PlayerRules.presentOn(p, iso, weekFirstIso),
      gone: !!dropFrom && iso >= dropFrom,
      move: iso === dropFrom ? 'out' : iso === p.from ? 'in' : '',
    };
  }

  /** Whether the player is in IR that day. */
  static isIR(p, iso) {
    return p.irAt ? (iso >= p.irAt ? !!p.ir : !!p.ir0) : !!p.ir;
  }
}
