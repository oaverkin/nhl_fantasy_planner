# NHL Fantasy planner — планировщик недели для ESPN Fantasy Hockey

Планировщик недели для команды в ESPN NHL Fantasy (H2H Most Categories). Настроен на лигу Radio Tkachiki 66.
Есть онлайн-версия для участников лиги и локальный запуск на своём компьютере; для другой лиги при первом локальном запуске указывается ссылка на команду.
Показывает игры по дням, заполнение слотов (9 F, 6 D, 2 UTIL, 2 G), свободных агентов с прибавкой игр, лимит добавлений
и статистику игроков. Программа читает данные ESPN; изменить на сайте она может только
слоты ваших игроков и состав (взять свободного агента, сбросить игрока), по кнопке и после подтверждения (в локальной версии).

![Планировщик: слева меню разделов и туров, сверху счёт матча, «Сегодня», «Замечания» и неделя площадками по слотам, ниже состав со статистикой по дням](docs/screenshot.png)

## Начало работы: онлайн-версия

Планировщик работает в вебе: **https://nhl.averinteractive.com**. Устанавливать ничего не нужно, ключи ESPN не спрашиваются,
подходит и компьютер, и телефон. Доступны лиги Radio Tkachiki 66 и Radio Tkachiki 99.

1. **Попросите доступ.** Напишите владельцу планировщика свой e-mail, он добавит его в список участников.
2. **Войдите.** Откройте https://nhl.averinteractive.com, введите этот e-mail и одноразовый код из письма. Пароля нет, вход
   запоминается примерно на месяц.
3. **Выберите лигу и команду.** Окно появится при первом входе. Сменить команду потом можно ссылкой «сменить команду»
   вверху меню.
4. **Дождитесь загрузки.** Состав, свободные агенты и расписание подтянутся с ESPN за несколько секунд. Свежие данные
   в любой момент загружает кнопка «Обновить данные с ESPN».
5. **Составьте план.** Выберите тур в меню, уберите игрока кнопкой ✕, добавьте свободного агента кнопкой +. Полоса
   «Что сделать» покажет, какие замены и в какой день нужно сделать на самом ESPN: добавления и замены планировщик не делает.

Подробная справка со снимками экрана открывается по ссылке «Как пользоваться» в меню. Планы и избранное хранятся в
облаке отдельно для каждого пользователя и каждой команды, поэтому они одинаковы на всех устройствах, где вы вошли под
тем же e-mail.

Владельцу: участник добавляется в Cloudflare Zero Trust → Access controls → Policies → правило Allow → Include → Emails.
Список лиг для выбора задаёт `LEAGUES` в `wrangler.jsonc`; лига должна быть открыта для просмотра на ESPN.

## Локальный запуск

Этот способ нужен, если вы хотите запускать планировщик на своём компьютере или играете в другой лиге.

Нужен Python 3.8+ (сторонние пакеты не требуются). Для тестов интерфейса дополнительно нужен Node.js.
На Mac, если `python3` не установлен, система предложит поставить Command Line Tools (или установите Python с python.org).

```bash
cd nhl_fantasy_planner
python3 run.py
```

При первом запуске программа спросит два ключа из cookies сайта fantasy.espn.com (`espn_s2` и `SWID`; взять их можно
в инструментах разработчика браузера: Application → Cookies) и ссылку на страницу вашей команды на ESPN, затем сохранит
всё в `espn_config.json` (в `.gitignore`). Сезон определяется по дате, команда по ссылке или по вашему `SWID`.
Откроется страница http://127.0.0.1:8765, кнопка «Обновить данные с ESPN» тянет состав, вейверы, расписание и
статистику. Остановить программу: `Ctrl+C`. Планы недель сохраняются в `espn_plans.json` рядом с программой.

## Как запустить тесты

Из корня проекта:

```bash
python3 -W ignore -m unittest discover tests   # бэкенд: сервер, сборка данных, планы, игровые периоды
node tests/test_domain.js                       # фронтенд: слоты, лимит добавлений, итоги дня, слияние планов
node tests/test_worker.mjs                      # облачный сервер (Cloudflare Worker)
```

Тест `tests/test_worker_parity.py` (запускается вместе с бэкендом, нужен Node.js) сверяет, что облачный
сервер отдаёт странице тот же `/api/data`, `/api/live`, `/api/lineups`, поиск и карточку игрока, что и Python-сервер. Тесты облачного
сервера нужны Node.js 22 или новее (база D1 в них подменяется встроенным `node:sqlite`).

Тесты не обращаются к сети и не требуют ключей ESPN. Успешный прогон заканчивается строкой `OK`
(Python) и `Tests passed: N` (Node).

## Структура проекта

```
nhl_fantasy_planner/
├── run.py                       точка входа
├── wrangler.jsonc               настройки облачной версии (Cloudflare Worker `nhl-fantasy-planner`)
├── worker/src/                  облачный сервер на JS: тот же /api/*, что у Python (те же модули, что в backend/);
│                                планы и избранное хранятся в базе Cloudflare D1 (plan_store.js); вход через
│                                Cloudflare Access (access.js), лига и команда каждого пользователя в D1 (users.js)
├── backend/                     серверная часть (Python, только стандартная библиотека)
│   ├── settings.py              Settings (лига, команда, порт), константы, часовой пояс ET
│   ├── config_store.py          ConfigStore: чтение и запись ключей и настроек espn_config.json
│   ├── team_lookup.py           ссылка на команду → лига и команда; поиск своей команды по SWID
│   ├── espn_client.py           EspnClient: GET-запросы к ESPN, EspnError
│   ├── lineup_writer.py         запись на ESPN: слоты своих игроков, после подтверждения
│   ├── roster_writer.py         запись на ESPN: взять свободного агента и сбросить игрока, после подтверждения
│   ├── stats_packer.py          StatsPacker: статистика игрока в порядке колонок ESPN
│   ├── utils.py                 вспомогательные функции (дата по ET, название команды)
│   ├── scoring_periods.py       ScoringPeriods: соответствие даты и игрового периода ESPN, дни игр команд НХЛ
│   ├── week_history.py          WeekHistory: статистика по дням, расстановки и убранные игроки с начала прошлой недели
│   ├── game_results.py          Scoreboard, GameResults: соперники, время начала и счета матчей по дням
│   ├── matchup_score.py         MatchupScore: счёт матча по категориям и рекорды команд
│   ├── opponents.py             Opponents: соперники по матчам лиги и их составы
│   ├── plan_store.py            PlanStore: чтение и запись планов в espn_plans.json
│   ├── my_team.py               MyTeam: свой состав, название, использованные добавления; правило лимита
│   ├── players.py               PlayerLists: свободные агенты и вейверы, запланированные игроки, поиск по имени
│   ├── player_card.py           PlayerCard: карточка игрока как на ESPN (сезон, 7 дней, журнал игр)
│   ├── transactions.py          TransactionLog: добавления, отчисления и обмены всех команд лиги
│   ├── data_builder.py          PlannerDataBuilder: собирает части в ответ /api/data, кэши, одна сборка за раз
│   ├── http_server.py           PlannerHandler: статика и /api/ping, /api/data, /api/live, /api/lineups, /api/search, /api/player, /api/transactions, /api/plans
│   └── app.py                   main(): ключи, сервер, открытие браузера
├── frontend/                    страница (чистый HTML/CSS/JS, без сборки)
│   ├── index.html               разметка и порядок подключения скриптов
│   ├── help.html, help/         справка для участников со скриншотами (ссылка «Как пользоваться» в меню)
│   ├── css/                     base · layout · table · controls · panels · player-stats · day-panel · sidebar · calendar · week-board
│   ├── fonts/                   Sofia Sans (SIL OFL)
│   └── js/
│       ├── config/              constants.js (лимиты, названия), matchups.js (календарь матчей лиги)
│       ├── utils/               DateUtil, Html, SnapshotParser
│       ├── data/snapshot.js     встроенное расписание НХЛ (чтобы страница открывалась до первой синхронизации)
│       ├── domain/              логика без DOM
│       │   ├── LeagueCalendar   матчи лиги, подбор недель
│       │   ├── Week             дни недели, «с какого дня» для добавления
│       │   ├── Schedule         игры команд НХЛ по датам (ET)
│       │   ├── LeagueData       состав, агенты, статистика, расписание, убранные игроки из ESPN
│       │   ├── AcquisitionLimit лимит добавлений: 5/7 за игровой день, правило из настроек лиги
│       │   ├── PlayerRules      в составе ли игрок в день, в IR ли
│       │   ├── SlotCalculator   заполнение слотов, скамейка, вклад игрока
│       │   ├── WeekPlan         план недели: добавить, убрать, IR, дата действия
│       │   ├── PlanSummary      итоговые числа и предупреждения
│       │   ├── PlanSteps        что осталось сделать на ESPN: шаги плана по дням
│       │   ├── DayTotals        итог за день как строка TOTALS в ESPN
│       │   ├── EspnLineup       расстановка дня, как она стоит на ESPN: слоты и кто зря на скамейке
│       │   ├── PlanLineup       расстановка дня в плане: выбор слота, обмен, «Расставить игроков»
│       │   ├── LineupMoves      выбранные на странице слоты по дням: только отличия от ESPN
│       │   ├── EspnUpdate       что из расстановки плана отправить на ESPN по дням и что нельзя, с причиной
│       │   ├── EspnSwaps        сбросы и доборы плана, которые пора сделать на ESPN: места, ходы тура, что нельзя
│       │   ├── MatchupCompare   сравнение с соперником: игры в слотах и скамейка по дням
│       │   ├── MatchupScore     счёт матча по категориям, как на ESPN
│       │   ├── NhlGames         игры НХЛ дня и игроки обеих команд матча в каждой
│       │   ├── NhlCalendar      календарь НХЛ на тур: игры команд по дням и свободные слоты плана
│       │   ├── Transactions     транзакции лиги: фильтры, новые, разбивка по дням
│       │   ├── NhlOutlook       игры команд НХЛ на несколько туров вперёд
│       │   └── Favorites        избранные свободные агенты (до 50)
│       ├── services/            LocalStore, Repositories, LiveApi, PlanMerger,
│       │                        PlanSync (файл планов espn_plans.json), Account (облако: пользователь и команда)
│       ├── ui/                  отрисовка: WeekTabs, ScoreCard, SummaryTiles, MatchupPanel, RosterTable, DayPanel,
│       │                        FreeAgentList, PlayerCard, PlayerStatsView, SyncPanel, TeamPicker (выбор команды),
│       │                        NhlScores (раздел «Матчи НХЛ»), CalendarView (раздел «Календарь НХЛ»), TransactionsView (раздел «История транзакций»),
│       │                        StepsStrip (блок «Что сделать»), WeekBoard (неделя площадками), RinkTip (подсказка на ней),
│       │                        TodayCard (блок «Сегодня»), SectionNav (меню разделов и адрес страницы),
│       │                        LineupBar (кнопки расстановки над таблицей), SlotMenu (выбор слота),
│       │                        EspnUpdateDialog и EspnSwapsDialog (окна «Обновить состав на ESPN» и
│       │                        «Сделать ходы на ESPN»), EspnDialog (их общая основа)
│       ├── app/                 App (состояние и перерисовка), EventBinder (события)
│       └── main.js              запуск
└── tests/
    ├── test_backend.py          сервер, сборка данных, планы, игровые периоды (python3 -m unittest discover tests)
    ├── test_domain.js           слоты, лимит добавлений, итоги дня, план недели, слияние планов (node tests/test_domain.js)
    ├── test_worker.mjs          облачный сервер: API, вход, выбор команды, планы (node tests/test_worker.mjs)
    └── test_worker_parity.py    сверка ответов Python и облачного сервера (JS-часть в worker_replay.mjs)
```

## Как это работает

- **Две версии, одна страница.** Онлайн-версия и локальный запуск показывают одну и ту же страницу `frontend/` и считают
  одинаково. Отличается сервер: в облаке это Cloudflare Worker (`worker/src/`), локально `run.py` (`backend/`). В облаке есть
  вход по e-mail и выбор команды, а планы лежат в базе D1, а не в файле. Планы двух версий между собой не связаны.
- **Данные.** `PlannerDataBuilder` собирает ответ из нескольких запросов к ESPN: состав с датами прихода игроков,
  свободные агенты и вейверы (полевые и вратари, со статистикой), расписание команд НХЛ, боксскоры по дням,
  счётчик добавлений.
- **Запросы к ESPN.** Данные обновляются по кнопке «Обновить данные с ESPN», при открытии страницы и автоматически
  раз в 30 минут, но только пока вкладка на экране: фоновая или свёрнутая вкладка запросов не делает. Завершённые дни,
  и (при автообновлении) настройки лиги и составы будущих соперников сервер берёт из памяти. У ESPN запрашивается
  только нужное: сезонная статистика игроков, составы соперников (не всей лиги), матчи только недель на вкладках —
  около 3 МБ за обновление вместо 5,4 МБ. Сервер собирает данные по одному запросу за раз: вторая вкладка или окно
  при открытии и автообновлении получают ответ, собранный меньше 5 минут назад, кнопка всегда берёт свежие данные.
  Если какая-то второстепенная часть (история, счёт, соперники) не загрузилась, в окне сервера появляется строка
  с предупреждением. Пока открыт раздел «Матчи НХЛ» и идёт сегодняшняя игра, страница раз в минуту спрашивает
  `/api/live`: это два запроса (табло НХЛ и боксскор сегодняшнего дня), а не полное обновление; ответ общий для всех
  вкладок в течение 30 секунд. Слоты ESPN страница спрашивает отдельно (`/api/lineups`) после каждого обновления и
  только для открытого тура: по одному запросу (около 125 КБ) на сегодня и каждый следующий день тура.
- **Ходы, которые ESPN проведёт завтра.** Если добавить или сбросить игрока после начала сегодняшних игр (например,
  в воскресенье на следующий матч), ESPN покажет новый состав только со следующего игрового дня. Поэтому сервер
  берёт состав и на сегодня, и на завтра: пришедший игрок считается с завтрашнего дня, ушедший играет до сегодня
  включительно. Следующая неделя сразу строится по новому составу, а в отчёте об изменениях видно, кто пришёл и ушёл.
- **План.** Добавления, сбросы и перенос в IR хранятся отдельно по неделям, выбранные слоты — по дням и только там, где
  они отличаются от ESPN: онлайн в облаке, локально в `espn_plans.json` (и в `localStorage`
  браузера как запасной вариант). Файл можно держать в OneDrive: планы одинаковы на всех компьютерах, изменения,
  сделанные в другом месте, подхватываются при возврате в окно. При обновлении данных `PlanMerger` переносит план
  на свежий состав и сообщает, если игрока из плана забрала другая команда.
- **Даты действий.** Добавленный игрок считается с сегодняшнего дня (вейверы с завтрашнего), сброс и IR действуют с
  выбранного дня. Дату можно поменять кликом по дню в строке игрока. Расчёт идёт по целым дням по времени США (ET).
- **Лимит добавлений.** 5/7 за каждый игровой день матча, округление до ближайшего целого, как на ESPN. Дни без игр
  (праздники) не считаются: 21–27 декабря при четырёх игровых днях лимит равен 3 (2,86), при шести днях — 4 (4,29).
  Правило лимита берётся из настроек лиги ESPN при каждом обновлении данных; если лимит какой-то из текущих и будущих
  недель изменился, это видно в отчёте об изменениях.

## Что добавлено в последних версиях

- **Онлайн-версия.** https://nhl.averinteractive.com: вход по коду на почту, выбор лиги и команды, планы в облаке. Работает и на
  телефоне. Как начать, см. «Начало работы» выше.
- **Справка для участников.** Ссылка «Как пользоваться» в меню открывает страницу со снимками экрана; её можно
  распечатать или сохранить в PDF.
- **Туры с номером и датами.** Меню и заголовок страницы показывают тур (матч лиги) как «Тур 14 (28 Декабря – 3 Января)»,
  идущий отмечен словом «текущий». Под ним число игровых дней, лимит добавлений, соперник и счёт игр в слотах. В списке
  прошлый тур, текущий и два следующих.
- **Разделы и туры в новой вкладке.** Пункты меню — обычные ссылки: их можно открыть в новой вкладке средней кнопкой
  мыши, Ctrl+кликом или через контекстное меню браузера. Тур есть в адресе (`#vs/2026-12-28`; без даты — тур по умолчанию,
  обычно идущий). Адрес с днём, `#plan/2026-12-28/2026-12-30`, открывает «Состав и план» сразу на панели этого дня; после
  открытия день из адреса исчезает. В «Свободных агентах» в списке нет прошедшего тура (добавить в него никого нельзя), а в «Матчах НХЛ»
  списка туров нет.
- **Раздел «Календарь НХЛ».** Все 32 команды по дням выбранного тура с соперниками («@» — в гостях). Клетка бирюзовая, если
  в этот день в плане есть место полевому игроку, серая, если он сядет на скамейку; точка — второй матч за два дня. Сверху —
  сколько матчей НХЛ в день (жёлтым — лёгкие дни, играет не больше половины команд) сколько ваших полевых и
  вратарей играет (красным, если не все помещаются в слоты) и сколько у вас свободных слотов. Справа —
  сколько игр у команды, сколько в ней ваших игроков и игроков соперника и «Прирост»: сколько игр в слотах добавит её полевой
  игрок или вратарь. Нажмите на день (или несколько), чтобы оставить команды, которые в него играют; на заголовок колонки,
  чтобы отсортировать; на команду, чтобы увидеть игроков и свободных агентов с кнопкой «+». Переключатель «Несколько туров»
  показывает, сколько игр у каждой команды в каждом из следующих туров (пока есть расписание, около 60 дней) и сколько из них
  в лёгкие дни. Запросов к ESPN не добавляет.
- **Раздел «Матчи НХЛ».** Пункт меню со списком игр НХЛ за вчера, сегодня или завтра (переключатель над списком).
  Игровой день — по времени США (ET), как у ESPN: матч после полуночи по вашему времени относится к нему. До начала
  игры видно время по часам вашего компьютера (и дату, если по вашему времени это уже следующий день), во время —
  `LIVE`, период и время, после — `Финал` и OT/SO. Значки справа: сколько в игре ваших игроков и игроков соперника.
  Нажмите на игру, чтобы увидеть их: до начала — статистика сезона, во время и после — за матч, скамейка и IR
  приглушены. Вчера — составы, как они были в боксскоре ESPN, и соперник того дня. Пока идут сегодняшние игры, счёт
  и статистика обновляются сами раз в минуту (`/api/live`). Логотипы команд берутся с сайта ESPN.
- **Раздел «История транзакций».** Добавления, отчисления, заявки с вейверов и обмены всех команд лиги, как Recent Activity на
  ESPN, с фильтрами по типу, команде и датам (сначала последние 14 дней). Число в меню — сколько транзакций появилось с прошлого
  просмотра; когда раздел открыт, оно обнуляется, а новые строки подсвечены до ухода из него. Отметка о просмотре хранится вместе с планами,
  поэтому общая для всех компьютеров. Новые транзакции страница ищет при каждом обновлении данных. Кого обменяли, ESPN сообщает
  только с ключами; без них (онлайн-версия) видно лишь, какая команда приняла обмен.
- **Карточка игрока, как на ESPN.** Нажмите на имя игрока (в составе, у свободных агентов, в панели дня, на скамейке в
  «Против соперника»), и откроется окно: команда, позиция, владелец, статус
  (у травмированного — ожидаемая дата возвращения и вид травмы, если ESPN их знает), место по позиции, % в составах; статистика
  за сезон и последние 7 дней по всем 16 категориям лиги (у вратарей 8); журнал игр — 5 последних, «Показать ещё» — 15,
  сверху сегодняшняя игра (если сегодня игры нет — завтрашняя), прочерки там, где игрок не играл (например, запасной вратарь). Данные сервер берёт у ESPN тем же
  запросом, что и сайт (`/api/player`), и держит в памяти 5 минут. Закрыть: `Esc`, крестик или клик мимо окна.
- **Блок «Что сделать».** Под площадками недели: какие замены из плана ещё не сделаны на ESPN, по дням, сразу за все
  незавершённые туры. Каждый тур сворачивается щелчком по заголовку; сначала открыт ближайший из них. Туры без ходов не показываются. Сначала кого убрать или перевести в IR, потом кого добавить; для вейверов указан день заявки,
  для обмена — команда. Просроченные шаги красные, сделанные исчезают после обновления данных.
  Если после замен дня в составе больше 24 игроков, под ним красная строка «В составе 25 из 24: уберите ещё 1», а в итогах
  под заголовком тура стоит самый полный день: «в составе 25/24 (Пн 28)».
  Крестик у игрока отменяет этот шаг в плане, на ESPN ничего не меняется. Вместе с добавлением отменяется и сброс того же
  игрока. Если после отмены сброса не хватает места, блок пишет, в какой день и кто не помещается; «Вернуть» ставит шаг обратно.
- **Неделя площадками.** Над составом каждый день тура показан как площадка со слотами лиги: 9 F, 6 D, 2 UTIL, 2 G. Чёрная
  шайба — игра в слоте, пустой круг — место свободно, жёлтая — игра на скамейке, пунктир — пауза в НХЛ. Считается по плану.
  При наведении на шайбу видно игрока, соперника и слот на ESPN, если он другой; нажатие на площадку открывает список игроков дня.
- **Вид страницы.** Тёплый светлый фон, бирюзовый акцент, красный только для проблем и убранных игроков. Меню слева: разделы «Состав и план», «Против соперника», «Свободные
  агенты», «Счёт по категориям», «Матчи НХЛ», «Календарь НХЛ», «История транзакций» и список туров. На экране один раздел; выбранный раздел запоминается и есть в адресе
  (`#plan`, `#vs`, `#agents`, `#score`, `#nhl`, `#cal`, `#tx`). На телефоне меню листается вбок, а в таблице состава вместо статистики сезона видны дни недели
  (статистика есть в карточке игрока). Над составом — счёт матча, блок «Сегодня» (игры в слотах
  сегодня у вас и у соперника, кто на скамейке) и блок «Замечания» (предупреждения плана и игры на скамейке). Под заголовком тура — его итоги одной строкой.
  Кнопки в строке игрока видны всегда: ✕ убрать (у добавленного — отменить добавление), ↺ вернуть убранного, IR перевести в IR.
  У добавленного в плане есть ещё «Сбросить»: взять игрока и отпустить его в том же туре, не дожидаясь его прихода на ESPN.
  День сброса выбирается в его строке, не раньше чем на следующий день после прихода; добавление всё равно идёт в лимит.
  Кнопка «Отменить добавления и отчисления» возвращает состав выбранного тура, как он есть на ESPN (переводы в IR тоже отменяются, перестановки по слотам остаются). Пояснения спрятаны под «Как читать таблицу». Длинный отчёт об изменениях на ESPN свёрнут в одну строку.
- **Счёт матча**: блок над составом — общий счёт по категориям (В-П-Н) против соперника с его рекордом и
  местом в лиге, как на ESPN. Нажмите на него, чтобы открыть таблицу всех 20 категорий с общим счётом каждой команды: зелёным — выигранные.
  Счёт живой, как на сайте ESPN: с сегодняшними играми, в том числе идущими.
  На прошлой неделе показан итог прошлого матча, на будущих — матч с их соперником, который ещё не начался: 0-0-0 и нули.
- **Панель «Против соперника»**: по каждому дню недели — сколько ваших игроков играет в слотах и сколько у
  соперника, разница, вратари и скамейка (с фамилиями: травма без IR, не влез, лишний вратарь, не поставили).
  Прошедшие дни — как было в ESPN, свои будущие — по плану, у соперника — его состав на сегодня. IR не учитывается,
  DTD считаются играющими. Во вкладках туров («Тур 14 (28 Декабря – 3 Января)») видно соперника и общий счёт игр на текущую и две следующие недели.
- **Статус игрока.** Рядом с именем в составе, в панели дня и у свободных агентов стоит метка с ESPN: жёлтая DTD (может
  сыграть), красные OUT, IR (список травмированных НХЛ, а не слот IR) и SUSP (дисквалификация). Статус текущий, поэтому
  у прошедших дней и туров его нет. На расчёт плана он не влияет, но если игрок с красной меткой стоит в слоте в день
  игры, об этом скажет блок «Замечания».
- **Слоты с ESPN.** В клетках таблицы состава видно, где игрок стоит на ESPN в день игры: F, D, UTIL, G или Bench.
  Красный Bench — игра есть и место для игрока тоже, жёлтый — слоты заняты играющими. Строка «В слотах на ESPN»
  внизу сравнивает расстановку на сайте с лучшей возможной (`12/17`). Работает для текущего, будущих и прошлого туров,
  обновляется вместе с данными. План, «Вклад», «Прирост» и сравнение с соперником по-прежнему считаются по лучшей
  расстановке. «Игра» вместо слота — слоты не загрузились.
- **Расстановка в плане.** Кнопка «Расставить игроков» над таблицей сажает играющих в свободные слоты на все оставшиеся
  дни тура и почти не трогает остальных. Для одного дня есть кнопка в панели дня. Слот можно выбрать и вручную: нажмите
  на клетку игрока или на слот в панели дня. Слоты, которые отличаются от ESPN, обведены, строка «В слотах по
  расстановке» показывает итог. Начатые матчи и IR не двигаются. Перестановки хранятся вместе с планами. Если
  игрока потом переставили на самом ESPN, его старая перестановка в плане убирается, и над таблицей появляется сообщение. «Отменить перестановки»
  возвращает слоты тура, как они стоят на ESPN, а добавления и отчисления не трогает. В онлайн-версии расстановка остаётся
  в плане: перенесите её на ESPN сами.
- **«Обновить состав на ESPN»** (локальная версия). Кнопка заново читает расстановку с сайта и показывает окно: что
  изменится по дням во всех неоконченных турах, какой бы ни был открыт, что не отправится и почему. День или тур можно исключить галочкой. Запрос уходит только после
  подтверждения, затем состав читается ещё раз, и по каждому дню видно, применилось ли. Каждый день меняется
  отдельно: если ESPN переносит изменение на следующий день, программа возвращает его как было. Ваш игрок не уходит из слота ради того,
  кто есть только в плане: такой обмен отправится, когда новый игрок появится на ESPN. Меняются только слоты: игроки не
  добавляются, не убираются и не переводятся в IR.
- **«Сделать ходы на ESPN»** (локальная версия) в блоке «Что сделать». Показывает двумя списками, «Сбросить» и «Взять», ходы
  плана, которые пора сделать: на сегодня и просроченные. ESPN делает ход сразу и отложить его не умеет, поэтому ходы на
  потом остаются в «Что сделать». С началом первого матча НХЛ ходы считаются со следующего дня, и окно показывает также
  ходы на завтра. Всё отмечено сразу, лишнее снимите галочкой. Сверху видно, сколько игроков будет в составе и сколько
  ходов останется в туре (сброс ход не тратит); если места или ходов не хватает, кнопка не включится.
  Если состав полный, добор уходит одним запросом со сбросом, по возможности той же позиции: если игрока уже забрали, никто
  не будет сброшен. Если игрока взять нельзя, видно почему, и один сброс остаётся без галочки. Стрелка отправляет игрока раньше.
  В последний день тура с первым матчем открывается лимит следующего: если ходов не осталось, окно можно открыть заранее,
  ходы на завтра уже будут в нём, а кнопка включится по отсчёту. Перед отправкой игрок проверяется ещё раз, результат
  сверяется с составом на ESPN. Игроков с вейверов, обмены и переводы в IR делайте на сайте ESPN.
- **Панель дня**: клик по дате в шапке (Пн30 и т.д.) раскрывает весь состав этого дня по слотам, как на ESPN, вместе со
  скамейкой и IR: соперник, время начала или счёт, статистика матча (для будущих дней — сезонная), строка «Общая
  (TOTALS)» без скамейки и IR, отдельно для вратарей. Игроки только из плана отмечены «на ESPN нет». Показываются три недели и прошлая.
- **Вкладка прошлого тура**: закончившийся матч только для просмотра. Состав по дням берётся из боксскоров ESPN (кто был
  в составе, кто пришёл и ушёл, IR), панель дня — со статистикой и счётом матчей, панель «Против соперника» — как было.
  Планы прошлой недели не меняются и не переносятся на текущую.
- **Свободные агенты таблицей**: статистика сезона (GP, G, A, PTS … DEF; у вратарей GS … SV%) в колонках рядом с
  игроком, без раскрытия. Нажмите на заголовок колонки, чтобы отсортировать по ней, ещё раз — в обратном порядке.
  Над таблицей: позиция (All Skaters, F, D, G), поиск по фамилии и команда НХЛ.
- **Игроки других команд в поиске.** Список агентов включает 300 полевых и 50 вратарей с наибольшим % владения. Если
  набрать в поиске от 3 букв фамилии, страница через полсекунды спрашивает ESPN (`/api/search`) и показывает всех подходящих
  игроков лиги, кроме ваших, с меткой «у «Команда»». Такого игрока можно добавить в план, чтобы прикинуть обмен:
  лимит добавлений он не тратит и при обновлении данных остаётся в плане, пока числится за другой командой.
- **Фильтр агентов по дням.** Кнопки «Играет в дни» над списком оставляют игроков, у которых в выбранный день матч; если
  дней несколько, матч должен быть в каждый из них. Работает вместе с остальными фильтрами и сортировкой. Прошедшие дни и
  дни без матчей НХЛ недоступны, игрок с вейверов учитывается с завтрашнего дня, при смене тура выбор сбрасывается.
- **Избранные агенты.** Звёздочка ☆ у игрока в списке свободных агентов добавляет его в избранное (★ убирает).
  Фильтр «Только избранные» показывает только их, в том числе тех, кого уже нет среди свободных. Не больше 50 игроков:
  при попытке добавить 51-го появляется сообщение о лимите. Избранное хранится вместе с планами (локально в `espn_plans.json`, ключ `_fav`).
- **Статистика сезона в колонках** и в составе, и в списке агентов, без раскрытия. Строки игроков чередуются серым
  и белым, как на ESPN.
- **Убранные и добавленные игроки** видны в днях недели: красная полоска у дня, с которого игрок убран, зелёная у дня,
  с которого добавлен. Дни вне состава заштрихованы, в дни матчей зачёркнутая позиция. У имени метки «убран» или «добавлен» и дата.
- **Планы в файле `espn_plans.json`** при локальном запуске, для переноса между компьютерами.
- Исправлено смещение дат игровых периодов, статистика за вчерашние матчи больше не пропадает.

## Для других игроков лиги

Проще всего пользоваться онлайн-версией (см. «Начало работы»). Но любой участник той же лиги может запустить приложение и
у себя, со своей командой:

1. Скачайте проект (без файлов `espn_config.json` и `espn_plans.json`: в них ключи и планы владельца).
2. Запустите `python3 run.py`. При первом запуске введите свои `espn_s2` и `SWID` (cookies сайта fantasy.espn.com) и
   вставьте ссылку на страницу своей команды (из неё берутся лига и команда). Для лиги по умолчанию можно просто нажать
   Enter: команда определится по вашему `SWID`. Сезон определяется по дате. Всё сохранится в `espn_config.json`.
3. Нажмите «Обновить данные с ESPN»: название команды и состав подтянутся с ESPN. До первой синхронизации страница
   показывает только расписание НХЛ и подсказку «Данных ещё нет».

Ключи `espn_s2` и `SWID` равны входу в ваш аккаунт ESPN, никому их не передавайте. Другая лига: вставьте ссылку на её
команду при первом запуске (или поменяйте `league_id` в `espn_config.json`), а календарь матчей в `frontend/js/config/matchups.js`.
Сезон можно закрепить вручную, добавив `season_override` в `espn_config.json`.

## Как добавлять функции

| Что менять | Где |
|---|---|
| Расчёт слотов, лимиты | `frontend/js/domain/` и `config/constants.js` |
| Внешний вид таблиц и плиток | `frontend/js/ui/` и `frontend/css/` |
| Новые данные из ESPN | модуль части в `backend/` (`my_team.py`, `players.py`, …), сборка в `data_builder.py`, на странице `LeagueData.apply` |
| Календарь матчей на новый сезон | `frontend/js/config/matchups.js` |

Скрипты подключаются обычными тегами `<script>` в `index.html`, порядок важен: сначала config и utils, потом domain,
services, ui и в конце app и main.js.

---

# NHL Fantasy planner — weekly lineup planner for ESPN Fantasy Hockey

A weekly lineup planner for a team in ESPN NHL Fantasy (H2H Most Categories). Configured for the league Radio Tkachiki 66.
There is an online version for league members, and it can also run locally on your computer; for another league give your team link on the first local run.
It shows games by day, slot usage (9 F, 6 D, 2 UTIL, 2 G), free agents with their extra games, the acquisition limit
and player stats. The program reads ESPN data; all it can change on the site is
the slots of your own players and your roster (add a free agent, drop a player), with a button and after a confirmation (in the local version).

![The planner: the menu of sections and matchups on the left; the matchup score, Today, Notes and the week as rinks with slots on top; the roster with stats by day below](docs/screenshot.png)

## Getting started: the online version

The planner runs on the web: **https://nhl.averinteractive.com**. There is nothing to install and no ESPN keys to enter, and it
works on a computer or a phone. The leagues Radio Tkachiki 66 and Radio Tkachiki 99 are available. The page is in Russian.

1. **Ask for access.** Send your e-mail to the planner's owner, who adds it to the member list.
2. **Sign in.** Open https://nhl.averinteractive.com, enter that e-mail and the one-time code sent to it. There is no password;
   the sign-in lasts about a month.
3. **Choose your league and team.** The window opens on the first sign-in. To switch teams later, use the "сменить
   команду" (change team) link at the top of the menu.
4. **Wait for the data.** The roster, free agents and schedule load from ESPN in a few seconds. The "Обновить данные с
   ESPN" (refresh) button loads fresh data at any time.
5. **Make a plan.** Pick a matchup in the menu, drop a player with ✕, add a free agent with +. The "Что сделать" (What to
   do) strip lists the moves to make on ESPN itself and their days: the planner changes nothing there.

The "Как пользоваться" (How to use) link in the menu opens a detailed guide with screenshots, in Russian. Plans and
favorites are kept in the cloud separately for each user and team, so they are the same on every device where you sign in
with the same e-mail.

For the owner: add a member in Cloudflare Zero Trust → Access controls → Policies → the Allow rule → Include → Emails.
`LEAGUES` in `wrangler.jsonc` sets the leagues to choose from; a league must be open for viewing on ESPN.

## Running locally

Use this if you want to run the planner on your own computer or play in another league.

Requires Python 3.8+ (no third-party packages). Node.js is only needed for the frontend tests.
On a Mac without `python3`, the system offers to install Command Line Tools (or install Python from python.org).

```bash
cd nhl_fantasy_planner
python3 run.py
```

On the first run the program asks for two cookie values from fantasy.espn.com (`espn_s2` and `SWID`; find them in
your browser's developer tools: Application → Cookies) and the link to your team page on ESPN, then stores everything
in `espn_config.json` (git-ignored). The season is derived from the date; the team from the link or from your `SWID`.
The page opens at http://127.0.0.1:8765; the "Обновить данные с ESPN" (refresh) button loads the roster, waivers,
schedule and stats. Stop the program with `Ctrl+C`. Weekly plans are saved to `espn_plans.json` next to the program.

## Running the tests

From the project root:

```bash
python3 -W ignore -m unittest discover tests   # backend: server, data building, plans, scoring periods
node tests/test_domain.js                       # frontend: slots, acquisition limit, day totals, plan merging
node tests/test_worker.mjs                      # cloud server (Cloudflare Worker)
```

The `tests/test_worker_parity.py` test (runs with the backend suite, needs Node.js) checks that the cloud
server gives the page the same `/api/data`, `/api/live`, `/api/lineups`, search and player card as the Python server. The cloud server
tests need Node.js 22 or newer (they stand in for the D1 database with the built-in `node:sqlite`).

The tests do not touch the network or need ESPN keys. A passing run ends with `OK` (Python) and
`Tests passed: N` (Node).

## Project structure

```
nhl_fantasy_planner/
├── run.py                       entry point
├── wrangler.jsonc               cloud version settings (Cloudflare Worker `nhl-fantasy-planner`)
├── worker/src/                  cloud server in JS: the same /api/* as the Python one (the same modules as backend/);
│                                plans and favorites are kept in the Cloudflare D1 database (plan_store.js); sign-in
│                                through Cloudflare Access (access.js), each user's league and team in D1 (users.js)
├── backend/                     server side (Python, standard library only)
│   ├── settings.py              Settings (league, team, port), constants, ET time zone
│   ├── config_store.py          ConfigStore: reads and writes the keys and settings in espn_config.json
│   ├── team_lookup.py           team link → league and team; finding your team by SWID
│   ├── espn_client.py           EspnClient: GET requests to ESPN, EspnError
│   ├── lineup_writer.py         writes to ESPN: my players' slots, after a confirmation
│   ├── roster_writer.py         writes to ESPN: adds a free agent and drops a player, after a confirmation
│   ├── stats_packer.py          StatsPacker: player stats in ESPN column order
│   ├── utils.py                 helpers (ET date, team name)
│   ├── scoring_periods.py       ScoringPeriods: maps dates to ESPN scoring periods, NHL teams' game days
│   ├── week_history.py          WeekHistory: per-day stats, lineups and dropped players since the previous week
│   ├── game_results.py          Scoreboard, GameResults: opponents, start times and scores of games by day
│   ├── matchup_score.py         MatchupScore: matchup score by category and team records
│   ├── opponents.py             Opponents: league matchup opponents and their rosters
│   ├── plan_store.py            PlanStore: reads and writes plans in espn_plans.json
│   ├── my_team.py               MyTeam: my roster, team name, acquisitions used; the limit rule
│   ├── players.py               PlayerLists: free agents and waivers, planned players, name search
│   ├── player_card.py           PlayerCard: a player's card as on ESPN (season, last 7 days, game log)
│   ├── transactions.py          TransactionLog: adds, drops and trades of all league teams
│   ├── data_builder.py          PlannerDataBuilder: puts the parts into the /api/data answer, caches, one build at a time
│   ├── http_server.py           PlannerHandler: static files and /api/ping, /api/data, /api/live, /api/lineups, /api/search, /api/player, /api/transactions, /api/plans
│   └── app.py                   main(): keys, server, opening the browser
├── frontend/                    the page (plain HTML/CSS/JS, no build step)
│   ├── index.html               markup and script order
│   ├── help.html, help/         user guide with screenshots (the "Как пользоваться" link in the menu)
│   ├── css/                     base · layout · table · controls · panels · player-stats · day-panel · sidebar · calendar · week-board
│   ├── fonts/                   Sofia Sans (SIL OFL)
│   └── js/
│       ├── config/              constants.js (limits, names), matchups.js (league matchup calendar)
│       ├── utils/               DateUtil, Html, SnapshotParser
│       ├── data/snapshot.js     built-in NHL schedule (so the page opens before the first sync)
│       ├── domain/              logic without DOM
│       │   ├── LeagueCalendar   league matchups, week selection
│       │   ├── Week             days of the week, "from which day" for an add
│       │   ├── Schedule         NHL team games by date (ET)
│       │   ├── LeagueData       roster, free agents, stats, schedule, dropped players from ESPN
│       │   ├── AcquisitionLimit acquisition limit: 5/7 per game day, rule from league settings
│       │   ├── PlayerRules      whether a player is on the roster / on IR on a given day
│       │   ├── SlotCalculator   slot filling, bench, player contribution
│       │   ├── WeekPlan         week plan: add, drop, IR, effective date
│       │   ├── PlanSummary      totals and warnings
│       │   ├── PlanSteps        what is left to do on ESPN: planned moves by day
│       │   ├── DayTotals        day totals like ESPN's TOTALS row
│       │   ├── EspnLineup       a day's lineup as set on ESPN: slots and who is benched for nothing
│       │   ├── PlanLineup       a day's lineup in the plan: choosing a slot, swapping, filling the slots
│       │   ├── LineupMoves      slots chosen on the page by day: only what differs from ESPN
│       │   ├── EspnUpdate       what of the plan's lineup to send to ESPN by day, and what cannot go and why
│       │   ├── EspnSwaps        the plan's drops and adds due on ESPN now: roster places, adds left, what cannot go
│       │   ├── MatchupCompare   comparison with the opponent: games in slots and bench by day
│       │   ├── MatchupScore     matchup score by category, as on ESPN
│       │   ├── NhlGames         a day's NHL games and both fantasy teams' players in each
│       │   ├── NhlCalendar      a matchup's NHL calendar: team games by day against the plan's free slots
│       │   ├── Transactions     the league's transactions: filters, new ones, grouping by day
│       │   ├── NhlOutlook       NHL teams' games over several matchups ahead
│       │   └── Favorites        favorite free agents (up to 50)
│       ├── services/            LocalStore, Repositories, LiveApi, PlanMerger,
│       │                        PlanSync (plans file espn_plans.json), Account (cloud: the user and the team)
│       ├── ui/                  rendering: WeekTabs, ScoreCard, SummaryTiles, MatchupPanel, RosterTable, DayPanel,
│       │                        FreeAgentList, PlayerCard, PlayerStatsView, SyncPanel, TeamPicker (team choice),
│       │                        NhlScores (the "NHL games" section), CalendarView (the "NHL calendar" section), TransactionsView (the "Transactions" section),
│       │                        StepsStrip (the "What to do" block), WeekBoard (the week as rinks), RinkTip (its tooltip),
│       │                        TodayCard (the "Today" block), SectionNav (the section menu and the page address),
│       │                        LineupBar (the lineup buttons above the table), SlotMenu (choosing a slot),
│       │                        EspnUpdateDialog and EspnSwapsDialog (the "Обновить состав на ESPN" and
│       │                        "Сделать ходы на ESPN" windows), EspnDialog (their common base)
│       ├── app/                 App (state and re-rendering), EventBinder (events)
│       └── main.js              startup
└── tests/
    ├── test_backend.py          server, data building, plans, scoring periods (python3 -m unittest discover tests)
    ├── test_domain.js           slots, acquisition limit, day totals, week plan, plan merging (node tests/test_domain.js)
    ├── test_worker.mjs          cloud server: API, sign-in, team choice, plans (node tests/test_worker.mjs)
    └── test_worker_parity.py    compares the Python and cloud servers' answers (JS part in worker_replay.mjs)
```

## How it works

- **Two versions, one page.** The online version and a local run show the same `frontend/` page and calculate the same way.
  The server differs: a Cloudflare Worker (`worker/src/`) in the cloud, `run.py` (`backend/`) locally. The cloud adds e-mail
  sign-in and a team choice, and keeps plans in a D1 database instead of a file. The two versions do not share plans.
- **Data.** `PlannerDataBuilder` combines several ESPN requests: roster with acquisition dates, free agents and
  waivers (skaters and goalies, with stats), NHL team schedules, per-day box scores, the acquisition counter.
- **ESPN requests.** Data refreshes on the "Обновить данные с ESPN" button, on page load and automatically every
  30 minutes, but only while the tab is visible: a background or minimized tab makes no requests. Finished days, the
  league settings and future opponents' rosters (on auto-refresh) are served from the server's memory. Only what is
  needed is asked from ESPN: season player stats, the opponents' rosters (not the whole league), matchups of the
  shown weeks only — about 3 MB per refresh instead of 5.4 MB. The server builds one response at a time: another tab
  or window gets a response built less than 5 minutes ago on page load and auto-refresh, while the button always
  fetches fresh data. If an optional part (history, score, opponents) fails to load, the server window shows a warning.
  While the "NHL games" section is open and a game of today is on, the page asks `/api/live` once a minute: two
  requests (the NHL scoreboard and today's box score), not a full refresh; all tabs share the answer for 30 seconds.
  ESPN lineup slots are asked separately (`/api/lineups`) after each refresh and only for the open matchup: one
  request (about 125 KB) for today and each later day of it.
- **Moves ESPN applies tomorrow.** Adds and drops made after today's games start (e.g. on Sunday for the next
  matchup) show on ESPN only from the next game day. The server reads both today's and tomorrow's roster: an added
  player counts from tomorrow, a dropped one plays through today. The next week is built from the new roster right
  away, and the change report lists who came and left.
- **Plan.** Adds, drops and IR moves are stored per week, chosen slots per day and only where they differ from ESPN: in the cloud online, in `espn_plans.json` locally (and in the browser's `localStorage`
  as a fallback). The file can live in OneDrive so plans are the same on every computer; changes made elsewhere are
  picked up when the window regains focus. On refresh, `PlanMerger` carries the plan over to the new roster and
  reports if a planned player was claimed by another team.
- **Action dates.** An added player counts from today (waiver claims from tomorrow); drops and IR apply from the
  chosen day, which can be changed by clicking a day in the player's row. Calculations use whole days in US Eastern time.
- **Acquisition limit.** 5/7 per game day of the matchup, rounded to the nearest integer as ESPN does; days without
  games (holidays) don't count: with four game days on Dec 21–27 the limit is 3 (2.86), with six days it is 4 (4.29).
  The limit rule is read from the ESPN league settings on every data refresh; if the limit of a current or upcoming
  week changes, the change report says so.

## Recent features

- **Online version.** https://nhl.averinteractive.com: sign-in with a code sent by e-mail, a league and team choice, plans in the
  cloud. It works on phones too. See "Getting started" above.
- **User guide.** The "Как пользоваться" (How to use) link in the menu opens a page with screenshots (in Russian) that can be
  printed or saved as PDF.
- **Matchups with a number and dates.** The menu and the page title show a league matchup as "Тур 14 (28 Декабря – 3 Января)";
  the running one is marked "текущий" (current). Below it: game days, the acquisition limit, the opponent and the games-in-slots
  score. The list has the previous matchup, the current one and the next two.
- **Sections and matchups in a new tab.** Menu items are regular links: open them in a new tab with the middle mouse
  button, Ctrl+click or the browser's context menu. The matchup is in the address (`#vs/2026-12-28`; without a date, the
  default one, usually the running one). An address with a day, `#plan/2026-12-28/2026-12-30`, opens "Roster and plan" at that
  day's panel; the day then leaves the address. In "Free agents" the list leaves out the finished matchup (nobody can be added to it),
  and "NHL games" has no matchup list.
- **"NHL calendar" section.** All 32 teams by the days of the selected matchup with their opponents ("@" means away). A cell is
  teal when the plan has a free slot for a skater that day and grey when he would sit on the bench; a dot marks the second game
  in two days. On top: the number of NHL games a day (light days, at most half of the teams playing, are yellow) how many of your
  skaters and goalies play (red when they do not all fit into the slots) and your free slots. On the right: the team's games, how many of your and the opponent's players it has, and the gain, the games in slots
  a skater or a goalie of the team would add. Click a day (or several) to keep the teams playing then, a column header to sort,
  a team to see its players and free agents with the "+" button. The "Несколько туров" (several matchups) switch shows how many games
  every team has in each of the next matchups (as far as the schedule goes, about 60 days) and how many of them are on light
  days. It makes no extra ESPN requests.
- **"NHL games" section.** A menu item listing the NHL games of yesterday, today or tomorrow (switch above the list).
  The game day is ET, as on ESPN: a game after midnight your time still belongs to it. Before a game its start time is
  shown by your computer's clock (with the date when it is already the next day for you), during it `LIVE` with the
  period and clock, after it `Финал` with OT/SO. Badges on the right: how many of your players and the opponent's are
  in the game. Click a game to see them: season stats before it, game stats during and after, bench and IR dimmed.
  Yesterday shows the lineups as they were in ESPN's box score and that day's opponent. While today's games are on,
  the score and stats refresh by themselves once a minute (`/api/live`). Team logos come from ESPN's site.
- **"Transactions" section.** Adds, drops, waiver claims and trades of all league teams, like Recent Activity on ESPN, with
  filters by type, team and dates (the last 14 days at first). The number in the menu is how many were made since you last looked; opening
  the section makes it zero, and the new rows stay marked until you leave. What you have seen is kept with the plans, so it is the same on
  every computer. New ones are looked for at every data refresh. ESPN tells who was traded only with keys; without them (the online
  version) you see just the team that accepted the trade.
- **Player card, as on ESPN.** Click a player's name (on the roster, among free agents, in the day panel, on the bench in
  "Vs opponent") to open a pop-up: team, position, manager, status (for an injured player the
  expected return date and the injury, if ESPN knows them), position rank, % rostered; season and last 7 days
  stats in all 16 league categories (8 for goalies); the game log, 5 games, 15 after "Показать ещё", today's game on top (tomorrow's when there is none today)
  and dashes where the player did not play (a backup goalie, say). The server asks ESPN with the same request as the site
  (`/api/player`) and keeps the answer for 5 minutes. Close it with `Esc`, the cross or a click outside.
- **"What to do" block.** Under the week's rinks: planned moves not made on ESPN yet, by day, for all unfinished matchups at
  once. A click on a matchup's title folds it; the nearest one is open at first. Matchups without moves are not listed. Drops and IR moves come first, then adds; waiver adds show the claim day, trades show the other team. Overdue
  steps are red, finished ones disappear after a data refresh.
  If a day's moves leave more than 24 players on the roster, a red line under it says how many more to drop, and the totals
  under the matchup's title show the fullest day: "в составе 25/24 (Пн 28)".
  The cross next to a player cancels the move in the plan; nothing changes on ESPN. An add is cancelled together with the
  drop of the same player. If there is no roster place left after a cancelled drop, the block says on what day and who does
  not fit; "Вернуть" (put back) restores the move.
- **The week as rinks.** Above the roster every day of the matchup is a rink with the league's slots: 9 F, 6 D, 2 UTIL, 2 G. A black
  puck is a game in a slot, an empty circle a free slot, a yellow puck a benched game, a dashed rink an NHL pause. It follows the plan.
  Hovering a puck shows the player, his opponent and his ESPN slot if it differs; a click or a tap on a rink lists the day's players.
- **Page look.** A warm off-white background, a teal accent, red only for problems and dropped players. On phones the menu scrolls sideways, and the
  roster table shows the week's days instead of the season stats (those are in the player card). A side menu: "Roster and plan", "Vs opponent", "Free agents", "Category score",
  "NHL games", "NHL calendar", "Transactions" and the list of matchups. One section is on screen at a time; the chosen one is remembered and is in the address
  (`#plan`, `#vs`, `#agents`, `#score`, `#nhl`, `#cal`, `#tx`). Above the roster: the matchup score, a "Today" block (today's games in slots,
  yours and the opponent's, and who is benched) and a "Notes" block (plan warnings and benched games). The matchup's totals fit in one line under its
  title. The buttons in a player's row are always visible: ✕ drops the player (or cancels a planned add), «Сбросить» (Drop) on a planned add
  lets him go later in the same matchup before ESPN even has him (the day after he comes at the earliest; the add still counts), ↺ brings a dropped one
  back, IR moves to IR. "Отменить добавления и отчисления" (undo adds and drops) returns the selected matchup to the ESPN roster; planned IR moves are undone too, chosen slots stay. Explanations are folded under "How to read the table". A long ESPN change report is folded into one line.
- **Matchup score**: a block above the roster, the category score (W-L-T) against the opponent with their season
  record and standing, as on ESPN. Click it to open all 20 categories with each team's overall score; won categories are green.
  The score is live, as on the ESPN site: it includes today's games, finished and in progress. The previous week
  shows the final score of the last matchup; a future week shows its not-yet-started matchup: 0-0-0 and zeros.
- **"Vs opponent" panel**: for each day of the week, how many of your players play in slots versus the opponent's,
  the difference, goalies and the bench (with names: injured but not on IR, no room, extra goalie, not started).
  Past days come from ESPN, your future days from the plan, the opponent's from their current roster. IR is ignored,
  DTD players count as playing. Week tabs ("Тур 14 (28 Декабря – 3 Января)": matchup number and dates) show the opponent and the total game count for the current and next two weeks.
- **Player status.** A mark from ESPN next to the name in the roster, the day panel and the free agents: amber DTD (may
  play), red OUT, IR (the NHL injured reserve, not the IR slot) and SUSP (suspended). It is the current status, so past
  days and matchups do not show it. It does not affect the plan's numbers, but if a player with a red mark is in a slot on
  a game day, the "Notes" block says so.
- **ESPN slots.** The roster table shows where a player stands on ESPN on each game day: F, D, UTIL, G or Bench. A red
  Bench means he has a game and there is room for him, a yellow one that the slots are taken by playing players. The
  "В слотах на ESPN" (in slots on ESPN) row at the bottom compares the lineup on the site with the best possible one
  (`12/17`). It works for the current, future and previous matchups and refreshes with the data. The plan, player
  contribution and gain, and the comparison with the opponent still count the best lineup. "Игра" (game) instead of a
  slot means the slots did not load.
- **The lineup in the plan.** The "Расставить игроков" (set the lineup) button above the table seats everyone who plays
  in the free slots on all remaining days of the matchup and moves as few others as possible; the day panel has a button
  for one day. A slot can also be chosen by hand: click a player's cell, or his slot in the day panel. Slots that differ
  from ESPN are outlined, and the "В слотах по расстановке" row shows the result. Players whose games have started and
  those on IR stay put. The moves are saved with the plans; if a player
  is moved on ESPN after that, his old move is dropped from the plan and a message above the table says so. "Отменить
  перестановки" (undo the moves) puts the matchup's slots back as on ESPN and leaves adds and drops alone. In the online version
  the lineup stays in the plan: set it on ESPN yourself.
- **"Обновить состав на ESPN" (update the lineup on ESPN)**: the local version. The button reads the lineup from the site
  again and opens a window: the changes by day in all matchups that are not over, whichever is on screen, and what will not be sent and why. A day or a matchup can be left out. The request goes
  out only after a confirmation; then the lineup is read once more and each day shows whether it was applied. Each day is changed on its own: if ESPN
  copies a change to the next day, the app puts that day back. Your player does not leave his slot for someone who is only in
  the plan: that swap goes once the new player is on ESPN. Only slots
  change: no player is added, dropped or put on IR.
- **"Сделать ходы на ESPN" (make the moves on ESPN)**: the local version, in the "What to do" block. It shows as two lists,
  drops and adds, the planned moves that are due: today's and overdue ones. ESPN makes a move at once and cannot put it off,
  so later moves stay in "What to do". Once the day's first NHL game has started, moves count from the next day and the
  window also shows tomorrow's. Everything is ticked at first; untick what you do not want. Two counters show how many
  players the roster will have and how many adds will be left in the matchup (a drop uses none); if there are not enough
  places or adds, the button stays off. With a full roster an add goes in one request with a drop, of the same position if
  possible: if the player has just been taken, nobody is dropped. If a player cannot be added, the window says why and one
  drop is left unticked. The arrow sends a player earlier. On the last day of a matchup the first game opens the next
  matchup's limit: with no adds left, open the window in advance, tomorrow's moves are already there and the button turns on
  when the countdown ends. Each player is checked again right before sending, and the result is compared with the roster on
  ESPN. Make waiver claims, trades and IR moves on the ESPN site.
- **Day panel**: click a date in the header (Mon 30, etc.) to list that day's whole roster by slots, as on ESPN, with
  the bench and IR: opponent, start time or score, game stats (season stats for future days), and a "TOTALS" row
  without the bench and IR, with goalies separate. Players only in the plan are marked "на ESPN нет" (not on ESPN). Three weeks are shown, plus the previous one.
- **Previous matchup tab**: the finished matchup, read-only. The daily roster comes from ESPN box scores (who was on the
  roster, who came and left, IR); the day panel has game stats and scores, the vs-opponent panel shows what happened.
  Past plans are not edited and are not carried into the current week.
- **Free agents as a table**: season stats (GP, G, A, PTS … DEF; goalies GS … SV%) in columns next to the player,
  no expanding. Click a column header to sort by it, again to reverse the order. Above the table: position
  (All Skaters, F, D, G), last-name search and NHL team.
- **Other teams' players in search.** The list holds the 300 most-owned skaters and 50 goalies. Typing 3+ letters in
  the search box queries ESPN (`/api/search`) after a short pause and shows every matching player in the league except
  yours, tagged with the owning team. You can add such a player to the plan to try out a trade: it doesn't use the
  acquisition limit and stays in the plan on refresh while another team owns it.
- **Free agents by game day.** The "Играет в дни" (plays on) buttons above the list keep players with a game on the
  selected day; with several days selected, a game on every one of them. It works together with the other filters and
  sorting. Past days and days without NHL games are unavailable, a player on waivers counts from tomorrow, and
  switching the matchup clears the selection.
- **Favorite free agents.** The ☆ next to a free agent adds them to favorites (★ removes). The "Только избранные"
  (favorites only) filter shows just them, including those no longer available. Up to 50 players: trying to add a 51st
  shows a limit message. Favorites are stored with the plans (locally in `espn_plans.json`, key `_fav`).
- **Season stats in columns** in both the roster and the free-agent list, no expanding. Player rows alternate grey
  and white, as on ESPN.
- **Dropped and added players** are marked in the week's days: a red line at the day a player is dropped from, a green
  line at the day he is added from. Days off the roster are hatched and game days show the position struck through. Tags next to the name say
  "убран" (dropped) or "добавлен" (added) with the date.
- **Plans in `espn_plans.json`** when run locally, for syncing between computers.
- Fixed the scoring-period date offset, so stats for yesterday's games no longer go missing.

## For other league members

The online version is the easiest way (see "Getting started"). Anyone in the same league can also run the app themselves with
their own team:

1. Download the project (without `espn_config.json` and `espn_plans.json`: they hold the owner's keys and plans).
2. Run `python3 run.py`. On the first run enter your own `espn_s2` and `SWID` (cookies of fantasy.espn.com) and paste
   the link to your team page (league and team are taken from it). For the default league just press Enter: the team
   is found by your `SWID`. The season is derived from the date. Everything is stored in `espn_config.json`.
3. Press "Обновить данные с ESPN" (refresh): the team name and roster are loaded from ESPN. Until the first sync the
   page shows only the NHL schedule and a "no data yet" hint.

`espn_s2` and `SWID` are equivalent to logging in to your ESPN account, so never share them. For another league paste its
team link on the first run (or edit `league_id` in `espn_config.json`) and update the matchup calendar in
`frontend/js/config/matchups.js`. To pin the season manually, add `season_override` to `espn_config.json`.

## Adding features

| What to change | Where |
|---|---|
| Slot calculation, limits | `frontend/js/domain/` and `config/constants.js` |
| Tables and tiles appearance | `frontend/js/ui/` and `frontend/css/` |
| New ESPN data | the part's module in `backend/` (`my_team.py`, `players.py`, …), assembled in `data_builder.py`; `LeagueData.apply` on the page |
| Next season's matchup calendar | `frontend/js/config/matchups.js` |

Scripts are plain `<script>` tags in `index.html`; order matters: config and utils first, then domain, services, ui,
and finally app and main.js.
