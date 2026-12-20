// Константы приложения: названия, лимиты слотов, ключи хранилища.
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const POSITIONS = { 1: 'C', 2: 'LW', 3: 'RW', 4: 'D', 5: 'G' };
const GOALIE_ID = 5;
const DEFENSEMAN_ID = 4;

// Слоты лиги: 9 F, 6 D, 2 UTIL, 2 G, всего в составе 24 без IR, в IR 2 места
const SLOT_LIMITS = { F: 9, D: 6, U: 2, G: 2, IR: 2, ACTIVE: 24 };

// Лимит добавлений: 5/7 на каждый игровой день матча (matchupAcquisitionLimit и matchupLimitPerScoringPeriod
// в настройках лиги). Это значение по умолчанию: после синхронизации берётся то, что прислал ESPN.
const ADDS_PER_GAME_DAY = 5 / 7;

const WEEKS_SHOWN = 3;            // сколько недель показывать во вкладках: текущая и следующие
const WEEKS_PAST = 1;             // и сколько прошедших перед ними (только просмотр: статистика и история)
const FORECAST_DAYS = 60;         // на сколько дней вперёд есть расписание в данных
const DEFAULT_DATA_END = '2027-01-28';
const AUTO_SYNC_MS = 30 * 60 * 1000;    // автообновление с ESPN: не чаще, и только пока вкладка на экране
const AUTO_SYNC_CHECK_MS = 60 * 1000;   // как часто проверять, не пора ли
const SEARCH_MIN_CHARS = 3;         // поиск игроков других команд на ESPN: с какой длины строки
const SEARCH_DELAY_MS = 400;        // и через сколько после последнего нажатия

// Слоты состава в боксскоре ESPN
const BENCH_SLOT_ID = 7;
const IR_SLOT_ID = 8;

// Статусы травм (метки сервера), с которыми игрок не играет: на странице он считается сидящим на скамейке
const NOT_PLAYING_INJURIES = ['OUT', 'IR', 'SUSP'];

const STORAGE_KEYS = { plans: 'bsr-plans', sync: 'bsr-sync', favorites: 'bsr-favs' };

// Избранные свободные агенты: сколько можно отметить и под каким ключом они лежат в espn_plans.json
// (ключ не похож на дату недели, поэтому PlanRepository его пропускает)
const FAVORITES_MAX = 50;
const FAVORITES_FILE_KEY = '_fav';

// Колонки статистики (порядок как в таблице ESPN)
const SKATER_STAT_LABELS = ['GP', 'G', 'A', 'PTS', '+/-', 'PIM', 'PPP', 'SHP', 'GWG', 'SHFT', 'ATOI', 'HAT', 'SOG', 'HIT', 'BLK', 'DEF'];
const GOALIE_STAT_LABELS = ['GS', 'W', 'GA', 'SV', 'SO', 'MIN', 'GAA', 'SV%'];

// Категории счёта матча (H2H): порядок как в таблице счёта ESPN, сначала полевые, потом вратари
const MATCHUP_SKATER_LABELS = ['G', 'A', 'PTS', '+/-', 'PIM', 'PPP', 'SHP', 'GWG', 'SHFT', 'ATOI', 'HAT', 'SOG', 'HIT', 'BLK', 'DEF'];
const MATCHUP_GOALIE_LABELS = ['W', 'SV', 'SO', 'GAA', 'SV%'];
