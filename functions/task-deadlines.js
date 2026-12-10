'use strict';

const TEST_PROJECT = 'dominionapp-45bfa';
const TEST_DATABASE_URL = 'https://dominionapp-45bfa-default-rtdb.europe-west1.firebasedatabase.app';

function rolloutTime(value) {
  // Keep the boundary fixed across restarts and deployments.
  const timestamp = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(timestamp) && value === new Date(timestamp).toISOString().replace('.000Z', 'Z')
    ? timestamp : NaN;
}

function isList(value) {
  return Array.isArray(value) || (value != null && typeof value === 'object' &&
    Object.keys(value).every(key => /^(0|[1-9]\d*)$/.test(key)));
}

function deadlineCandidate(task, { now, start, deadlineTime, isRoleTwo }) {
  if (task?.taskV26 !== true || task.status !== 'open' || task.done === true ||
      task.closedAt || !isRoleTwo(task.assignee) || task.taskKind === 'personal' ||
      typeof task.id !== 'string' || !task.id || !Array.isArray(task.history ?? [])) return false;
  const cycle = Number(task.cycle ?? 0);
  const due = deadlineTime(task.deadline);
  if (!Number.isSafeInteger(cycle) || cycle < 0 || !Number.isFinite(due) ||
      !Number.isFinite(start) || !Number.isFinite(now) || due < start || due >= now) return false;
  // A prior penalty can still be in the history after ledger removal.
  const history = task.history ?? [];
  const extension = history.findLastIndex(row => row?.event === 'Frist verlängert');
  return !history.slice(extension + 1).some(row => row?.event === 'Frist überschritten');
}

function applyTaskDeadlines(room, options) {
  const tasks = room?.mgmt?.aufgaben;
  if (!isList(tasks)) return;
  const ledger = room.rewardLedger ?? [];
  const deleted = room.deletedRewardKeys ?? [];
  if (!isList(ledger) || !isList(deleted)) throw new Error('Unsupported task ledger format.');
  const rows = Object.values(ledger).filter(row => row != null);
  const tombstones = Object.values(deleted).filter(key => key != null);
  if (rows.some(row => typeof row?.id !== 'string') || tombstones.some(key => typeof key !== 'string'))
    throw new Error('Invalid task ledger entries.');
  const usedKeys = new Set([...rows.map(row => row.id), ...tombstones]);
  const counts = new Map();
  for (const task of Object.values(tasks)) counts.set(task?.id, (counts.get(task?.id) ?? 0) + 1);

  const changedTasks = Array.isArray(tasks) ? tasks.slice() : { ...tasks };
  const bookings = [];
  let changed = false;
  for (const [index, task] of Object.entries(tasks)) {
    if (!deadlineCandidate(task, options) || counts.get(task.id) !== 1) continue;
    const prefix = 'task:' + task.id + ':late:';
    const key = prefix + Number(task.cycle ?? 0);
    if (usedKeys.has(key) || usedKeys.has(prefix + (task.cycle || 0))) continue;
    const points = Math.floor(Number(task.minusPoints || 0));
    if (!Number.isSafeInteger(points) || points < 0) continue;
    changedTasks[index] = {
      ...task,
      status: 'overdue',
      history: [...(task.history ?? []), { event: 'Frist überschritten', at: options.now }]
    };
    if (points > 0) bookings.push({
      id: key, amount: -points, description: 'Frist überschritten: ' + task.title,
      timestamp: options.now, actorRole: options.actorRole
    });
    changed = true;
  }
  if (!changed) return;
  const next = { ...room, mgmt: { ...room.mgmt, aufgaben: changedTasks } };
  if (bookings.length) {
    // Keep existing numeric RTDB keys and gaps intact.
    const nextLedger = Array.isArray(ledger) ? ledger.slice() : { ...ledger };
    const first = Object.keys(ledger).reduce((max, key) => Math.max(max, Number(key) + 1), 0);
    if (!Number.isSafeInteger(first + bookings.length)) throw new Error('Invalid task ledger index.');
    bookings.forEach((row, index) => { nextLedger[first + index] = row; });
    next.rewardLedger = nextLedger;
  }
  return next;
}

async function runTestTaskDeadlines({ project, configuredStart, openRoom, ...options }) {
  options.start = rolloutTime(configuredStart);
  if (project !== TEST_PROJECT || !Number.isFinite(options.start) || options.now <= options.start)
    return { enabled: false };
  const room = openRoom(TEST_DATABASE_URL);
  const tasks = (await room.child('mgmt/aufgaben').get()).val();
  if (!isList(tasks) || !Object.values(tasks).some(task => deadlineCandidate(task, options)))
    return { enabled: true, committed: false };
  const result = await room.transaction(current =>
    // RTDB may start with an empty local cache. A null compare-and-set
    // cannot overwrite a room that already exists.
    current == null ? null : applyTaskDeadlines(current, options), undefined, false);
  return { enabled: true, committed: result.committed && result.snapshot.exists() };
}

module.exports = { TEST_PROJECT, TEST_DATABASE_URL, applyTaskDeadlines, runTestTaskDeadlines };
