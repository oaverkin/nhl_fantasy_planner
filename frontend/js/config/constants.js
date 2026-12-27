// App constants: names, slot limits, storage keys.
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const POSITIONS = { 1: 'C', 2: 'LW', 3: 'RW', 4: 'D', 5: 'G' };
// NHL team names by ESPN team id (the server sends only abbreviations)
const NHL_TEAM_NAMES = {
  1: 'Boston Bruins', 2: 'Buffalo Sabres', 3: 'Calgary Flames', 4: 'Chicago Blackhawks', 5: 'Detroit Red Wings',
  6: 'Edmonton Oilers', 7: 'Carolina Hurricanes', 8: 'Los Angeles Kings', 9: 'Dallas Stars', 10: 'Montreal Canadiens',
  11: 'New Jersey Devils', 12: 'New York Islanders', 13: 'New York Rangers', 14: 'Ottawa Senators', 15: 'Philadelphia Flyers',
  16: 'Pittsburgh Penguins', 17: 'Colorado Avalanche', 18: 'San Jose Sharks', 19: 'St. Louis Blues', 20: 'Tampa Bay Lightning',
  21: 'Toronto Maple Leafs', 22: 'Vancouver Canucks', 23: 'Washington Capitals', 25: 'Anaheim Ducks', 26: 'Florida Panthers',
  27: 'Nashville Predators', 28: 'Winnipeg Jets', 29: 'Columbus Blue Jackets', 30: 'Minnesota Wild', 37: 'Vegas Golden Knights',
  124292: 'Seattle Kraken', 129764: 'Utah Mammoth',
};
const GOALIE_ID = 5;
const DEFENSEMAN_ID = 4;

// League slots: 9 F, 6 D, 2 UTIL, 2 G, 24 on the roster without IR, 2 IR spots
const SLOT_LIMITS = { F: 9, D: 6, U: 2, G: 2, IR: 2, ACTIVE: 24 };

// Acquisition limit: 5/7 per game day of the matchup (matchupAcquisitionLimit and matchupLimitPerScoringPeriod
// in the league settings). This is the default: after a sync the value sent by ESPN is used.
const ADDS_PER_GAME_DAY = 5 / 7;

const LIGHT_DAY_GAMES = 8;        // a light day: at most half of the 32 NHL teams play
const WEEKS_SHOWN = 3;            // how many weeks the tabs show: the current one and the next ones
const WEEKS_PAST = 1;             // and how many past ones before them (view only: stats and history)
const FORECAST_DAYS = 60;         // how many days ahead the data has a schedule for
const DEFAULT_DATA_END = '2027-01-28';
const AUTO_SYNC_MS = 30 * 60 * 1000;    // ESPN auto-refresh: not more often, and only while the tab is on screen
const AUTO_SYNC_CHECK_MS = 60 * 1000;   // how often to check whether it is time
const LIVE_POLL_MS = 60 * 1000;         // today's score in the NHL section while games are on: not more often
const SEARCH_MIN_CHARS = 3;         // search for other teams' players on ESPN: from this text length
const SEARCH_DELAY_MS = 400;        // and this long after the last key press

// Roster slots in the ESPN box score
const BENCH_SLOT_ID = 7;
const IR_SLOT_ID = 8;
const UTIL_SLOT_ID = 6;
// Slot names as in the SLOT column on ESPN
const SLOT_NAMES = { 0: 'C', 1: 'LW', 2: 'RW', 3: 'F', 4: 'D', 5: 'G', 6: 'UTIL', 7: 'Bench', 8: 'IR' };

// Injury statuses (server labels) that keep a player out: the page treats him as sitting on the bench
const NOT_PLAYING_INJURIES = ['OUT', 'IR', 'SUSP'];
// Tooltips of the injury statuses. IR here is the NHL status, not my IR slot
const INJURY_TITLES = {
  DTD: 'Травма: под вопросом, может сыграть (day-to-day)',
  OUT: 'Травма: не играет',
  IR: 'Травма: в списке травмированных своей команды НХЛ (не слот IR в вашем составе)',
  SUSP: 'Дисквалификация: не играет',
};

// What is injured, by ESPN's names; the page shows an unknown one as it is
const INJURY_TYPES = {
  'Lower Body': 'нижняя часть тела', 'Upper Body': 'верхняя часть тела', Undisclosed: 'травма не раскрыта', Illness: 'болезнь', Personal: 'личные причины',
  Head: 'голова', Concussion: 'сотрясение мозга', Face: 'лицо', Eye: 'глаз', 'Impaired Vision': 'нарушение зрения', Jaw: 'челюсть', Neck: 'шея',
  Shoulder: 'плечо', Collarbone: 'ключица', Pectoral: 'грудная мышца', Chest: 'грудь', Ribs: 'рёбра', Back: 'спина', Abdomen: 'живот', Oblique: 'косая мышца живота',
  Arm: 'рука', Biceps: 'бицепс', Triceps: 'трицепс', Elbow: 'локоть', Forearm: 'предплечье', Wrist: 'запястье', Hand: 'кисть', Finger: 'палец руки', Thumb: 'большой палец руки',
  Hip: 'бедро (сустав)', Groin: 'пах', Thigh: 'бедро', Quadriceps: 'квадрицепс', Hamstring: 'задняя мышца бедра', Leg: 'нога', Knee: 'колено', Calf: 'икра',
  Ankle: 'голеностоп', Achilles: 'ахилл', Foot: 'стопа', Heel: 'пятка', Toe: 'палец ноги',
};

// scope: whose data the other keys hold in the cloud version ('e-mail|league:team'); owner: the site owner was signed in on the last visit (only for the menu)
const STORAGE_KEYS = { plans: 'bsr-plans', sync: 'bsr-sync', lineups: 'bsr-lineups', moves: 'bsr-moves', favorites: 'bsr-favs', section: 'bsr-section', scope: 'bsr-scope', owner: 'bsr-owner', txSeen: 'bsr-tx-seen' };

// Favorite free agents: how many can be marked and the key they are stored under in espn_plans.json
// (the key does not look like a week date, so PlanRepository skips it)
const FAVORITES_MAX = 50;
const FAVORITES_FILE_KEY = '_fav';
// Slots chosen on the page (LineupMoves) are stored in the same file under this key
const MOVES_FILE_KEY = '_lineup';
// When the latest league transaction the user has seen was made (ms): in the same file, so another computer does not count it as new
const TX_SEEN_FILE_KEY = '_tx';

// Stat columns (in ESPN's table order)
const SKATER_STAT_LABELS = ['GP', 'G', 'A', 'PTS', '+/-', 'PIM', 'PPP', 'SHP', 'GWG', 'SHFT', 'ATOI', 'HAT', 'SOG', 'HIT', 'BLK', 'DEF'];
const GOALIE_STAT_LABELS = ['GS', 'W', 'GA', 'SV', 'SO', 'MIN', 'GAA', 'SV%'];

// Matchup score categories (H2H): in ESPN's score table order, skaters first, then goalies
const MATCHUP_SKATER_LABELS = ['G', 'A', 'PTS', '+/-', 'PIM', 'PPP', 'SHP', 'GWG', 'SHFT', 'ATOI', 'HAT', 'SOG', 'HIT', 'BLK', 'DEF'];
const MATCHUP_GOALIE_LABELS = ['W', 'SV', 'SO', 'GAA', 'SV%'];
