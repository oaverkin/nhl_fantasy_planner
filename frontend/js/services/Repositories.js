// Что и где сохраняем: планы по неделям и последние данные ESPN.
class PlanRepository {
  /** @returns { начало недели: WeekPlan } */
  load() { return PlanRepository.fromRaw(LocalStore.read(STORAGE_KEYS.plans, {})); }

  /** Из сохранённого JSON (localStorage или файл) в { неделя: WeekPlan }. */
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

class SyncRepository {
  load() {
    const d = LocalStore.read(STORAGE_KEYS.sync, null);
    return LeagueData.isValid(d) ? d : null;
  }

  save(d) { LocalStore.write(STORAGE_KEYS.sync, d); }
}
