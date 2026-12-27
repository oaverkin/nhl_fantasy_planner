// The tasks of the Home section (for the site owner): the page works the tasks out itself with the planner's own classes (frontend/js/owner/OwnerTasks.js);
// here is what it cannot know: when each one appeared and how the injury statuses have changed. In D1 (OwnerCache, kind 'tasks').
import { isDict } from './db.js';
import { dayNum, etDate } from './dates.js';
import { Injured, isOut } from './injured.js';
import { Opponents } from './opponents.js';
import { OwnerLog } from './owner.js';

const MOVES_KEY = '_lineup';   // slots chosen on the page, in the plans (MOVES_FILE_KEY in constants.js)
const INJURY = 6;        // columns of a roster row of /api/data (my_team.js)
const PLAYER_ID = 7;

export class TaskTimes {
  constructor(cache) { this.cache = cache; }

  /** Keys of everything planned: 'mv|day|name|slot' for a lineup slot, 'add|week|name', 'drop|…', 'ir|…', 'unir|…' for a roster
   *  move. The same as OwnerTasks builds on the page; the kinds are chosen as in PlanSteps._moves. */
  static planKeys(plans) {
    const keys = [];
    for (const [week, plan] of Object.entries(plans || {})) {
      if (week === MOVES_KEY) {
        for (const [day, moves] of Object.entries(isDict(plan) ? plan : {})) {
          for (const [name, x] of Object.entries(isDict(moves) ? moves : {})) keys.push(`mv|${day}|${name}|${Array.isArray(x) ? x[0] : x}`);
        }
      } else if (isDict(plan) && Array.isArray(plan.players)) {
        for (const p of plan.players) {
          if (!p || p.locked) continue;
          const kinds = [p.added && 'add', p.dropped && 'drop'].filter(Boolean);
          if (!kinds.length && p.irAt) kinds.push(p.ir ? 'ir' : 'unir');
          for (const kind of kinds) keys.push(`${kind}|${week}|${p.name}`);
        }
      }
    }
    return keys;
  }

  /** ESPN ids of the players planned to be added: /api/data must look them up. */
  static wantIds(plans) {
    return [...new Set(Object.values(plans || {}).flatMap((w) => (isDict(w) && Array.isArray(w.players) ? w.players : []))
      .filter((p) => p && p.added && Number.isInteger(p.id)).map((p) => p.id))];
  }

  /** The plans as saved at t (ms): what is new in them appeared then. Returns {key: ms}. */
  planned(plans, t) { return this.keep('planned', TaskTimes.planKeys(plans), t); }

  /** What the page has found itself (key: any text): new since now. Returns {key: ms}. */
  found(keys, now = Date.now()) { return this.keep('found', keys, now); }

  /** Keeps the time of the keys known before, gives t to the new ones and forgets the rest. */
  async keep(name, keys, t) {
    const old = (await this.cache.all('tasks')).get(name) || {};
    const next = Object.fromEntries(keys.map((k) => [k, Object.hasOwn(old, k) ? old[k] : t]));
    const same = Object.keys(old).length === Object.keys(next).length && Object.keys(next).every((k) => Object.hasOwn(old, k));
    if (!same) await this.cache.put('tasks', [[name, next]]);
    return next;
  }

  /** Compares the injury statuses of my roster with the last ones. data: an answer of /api/data.
   *  Returns {name: {was, t}} for those whose status has changed since they joined the roster; '' is healthy. */
  async statuses(data) {
    const at = Date.parse(data.ts), old = (await this.cache.all('tasks')).get('status') || { at: 0, p: {} };
    let p = old.p;
    if (at > old.at && (data.roster || []).length) {         // an answer reused by another instance may be older than what is known
      p = Object.fromEntries((data.roster || []).filter((r) => r[PLAYER_ID]).map((r) => {
        const now = r[INJURY] || '', x = Object.hasOwn(old.p, r[PLAYER_ID]) ? old.p[r[PLAYER_ID]] : null;
        return [r[PLAYER_ID], !x ? { s: now } : x.s === now ? x : { s: now, was: x.s, t: at }];
      }));
      if (JSON.stringify(p) !== JSON.stringify(old.p)) await this.cache.put('tasks', [['status', { at, p }]]);
    }
    return Object.fromEntries((data.roster || []).filter((r) => (p[r[PLAYER_ID]] || {}).t)
      .map((r) => [r[0], { was: p[r[PLAYER_ID]].was, t: p[r[PLAYER_ID]].t }]));
  }
}

/** The hourly check (Cron Trigger): reads my roster, one small ESPN request, and notes the changed injury statuses, so that
 *  their time does not depend on when the panel is opened. Returns {players, changed: how many changes are known}. */
export async function checkStatuses(settings, client, cache, now = Date.now()) {
  const period = dayNum(etDate(now)) - await new OwnerLog(settings, client, cache).offset();
  const team = ((await client.teamRoster(period)).teams || []).find((t) => t.id === settings.teamId) || {};
  const rows = ((team.roster || {}).entries || []).map(Opponents.rosterRow);
  if (!rows.length) throw new Error('ESPN прислал пустой состав');
  // the columns of /api/data that statuses() reads
  const roster = rows.map(([name, pos, proTeam, , inj, id]) => [name, pos, proTeam, 0, '', '', inj, id]);
  await Injured.prune(cache, roster.filter((r) => isOut(r[INJURY])).map((r) => r[PLAYER_ID]));
  const known = await new TaskTimes(cache).statuses({ ts: new Date(now).toISOString(), roster });
  return { players: roster.length, changed: Object.keys(known).length };
}
