// What is saved and where: plans by week and the last ESPN data.
class PlanRepository {
  /** @returns { week start: WeekPlan } */
  load() { return PlanRepository.fromRaw(LocalStore.read(STORAGE_KEYS.plans, {})); }

  /** From saved JSON (localStorage or the file) to { week: WeekPlan }. */
  static fromRaw(raw) {
    raw = raw || {};
    const plans = {};
    for (const w in raw) {
      const plan = WeekPlan.fromJSON(raw[w]);
      if (plan) plans[w] = plan;
    }
    return plans;
  }

  save(plans) { LocalStore.write(STORAGE_KEYS.plans, plans); }
}

class FavoritesRepository {
  load() { return new Favorites(LocalStore.read(STORAGE_KEYS.favorites, [])); }

  save(favs) { LocalStore.write(STORAGE_KEYS.favorites, favs); }
}

class MovesRepository {
  load() { return new LineupMoves(LocalStore.read(STORAGE_KEYS.moves, {})); }

  save(moves) { LocalStore.write(STORAGE_KEYS.moves, moves); }
}

class SyncRepository {
  load() {
    const d = LocalStore.read(STORAGE_KEYS.sync, null);
    return LeagueData.isValid(d) ? d : null;
  }

  save(d) { LocalStore.write(STORAGE_KEYS.sync, d); }
}

/** My last known lineups set on ESPN, today and later: shown on page load until the fresh ones come. */
class LineupRepository {
  /** @returns { date: rows }; empty if they were saved for another team. */
  load(teamId, today) {
    const s = LocalStore.read(STORAGE_KEYS.lineups, null);
    return s && s.lu && s.tid === teamId ? LineupRepository.current(s.lu, today) : {};
  }

  save(teamId, lineups, today) {
    LocalStore.write(STORAGE_KEYS.lineups, { tid: teamId, lu: LineupRepository.current(lineups, today) });
  }

  /** Past days are dropped: their lineups come from box scores. */
  static current(lineups, today) {
    return Object.fromEntries(Object.entries(lineups).filter(([iso]) => iso >= today));
  }
}
