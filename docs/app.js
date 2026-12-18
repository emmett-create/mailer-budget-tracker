// Mailer Project Budget Tracker — built 2026-10-01 for Loulou Viemeister's
// mailer projects (Slack, 2026-09-30/10-01): "i need to be able to separate
// client and then mailer project, so madegood - bts, madegood - evergreen
// etc." One tracker spans every client's mailer projects, rather than one
// tracker per client like the other budget trackers — client + project are
// just columns on each entry here, not separate tables.
//
// No Lumanu/DocuSign/invoice flow and no per-project dollar budget caps
// (Emmett's call, 2026-10-01: "No, just log spend") — this just logs actual
// spend and rolls it up by client.

// Source: Loulou's Slack message, 2026-10-01 ("CLIENT - MAILER PROJECT:").
// This is now just a STARTER list of suggestions for the Client/Project
// autocomplete (Loulou, 2026-12-07: "can i be able to edit the client name
// or something?") — the form fields are free-text, so a brand-new client or
// project can be typed directly without editing this file. Anything typed
// gets folded into the suggestions (see allClients()/projectsFor() below)
// and into the "By Client" breakdown once it has at least one entry.
const CLIENT_PROJECTS = {
  "MadeGood":       ["Evergreen", "BTS", "Pumpkin Spice"],
  "Stardust":       ["Tarot Mailer"],
  "Magna":          ["Creatine", "Iced Tea", "Shirley Temple"],
  "Gimme Seaweed":  ["K Crips"],
  "Tein":           ["6 Pack Mailer"],
  "Biossance":      ["Evergreen Shipper"],
  "Magic Molecule": ["Evergreen Shipper"],
};

const API       = `${SUPABASE_URL}/rest/v1/mailer_budget_entries`;
const TASKS_API = `${SUPABASE_URL}/rest/v1/mailer_tasks`;
const SB  = { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' };

let rows         = [];
let clientSettings = {}; // client -> fixed default pass_through_pct (or null)
let clientFilter = null; // shared between Entries and Tasks tabs
let invoicedFilter = 'all'; // 'all' | 'yes' | 'no'
let billableFilter = 'all'; // 'all' | 'yes' | 'no'
let search       = '';
let sortCol      = 'date';
let sortDir      = 'desc';
let deleteId     = null;
let editId       = null;

// Tasks & Timeline
let taskRows    = [];
let taskSearch  = '';
let deleteTaskId = null;
let editTaskId   = null;
let editTaskStatusLocked = false; // true while editing a task that's already Done, via the modal
const STATUS_COLOR = { 'To Do': '#8b949e', 'In Progress': '#58a6ff', 'Done': '#3fb950' };
// All three on by default (nothing filtered out); unchecking a status pill
// hides tasks in that status from both the table and the timeline.
let statusFilters = new Set(['To Do', 'In Progress', 'Done']);

// ── Boot ─────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  bindAll();
  load();
});

// ── Data ─────────────────────────────────────────────────────────────────────
async function load() {
  const [entriesRes, tasksRes] = await Promise.all([
    fetch(`${API}?order=date.desc,created_at.desc`, { headers: SB }),
    fetch(`${TASKS_API}?order=due_date.asc,created_at.asc`, { headers: SB }),
    loadClientSettings(),
  ]);
  rows     = entriesRes.ok ? await entriesRes.json() : [];
  taskRows = tasksRes.ok   ? await tasksRes.json()   : [];
  render();
}

async function insertTask(task) {
  try {
    const r = await fetch(TASKS_API, {
      method: 'POST',
      headers: { ...SB, 'Prefer': 'return=minimal' },
      body: JSON.stringify(task),
    });
    return r.ok;
  } catch { return false; }
}

async function updateTask(id, data) {
  try {
    const r = await fetch(`${TASKS_API}?id=eq.${id}`, {
      method: 'PATCH',
      headers: { ...SB, 'Prefer': 'return=minimal' },
      body: JSON.stringify(data),
    });
    return r.ok;
  } catch { return false; }
}

async function removeTask(id) {
  try {
    const r = await fetch(`${TASKS_API}?id=eq.${id}`, { method: 'DELETE', headers: SB });
    return r.ok;
  } catch { return false; }
}

async function loadClientSettings() {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/mailer_client_settings?select=client,pass_through_pct`, { headers: SB });
  const data = r.ok ? await r.json() : [];
  clientSettings = {};
  data.forEach(c => { clientSettings[c.client] = c.pass_through_pct; });
}

async function upsertClientSetting(client, pct) {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/mailer_client_settings?on_conflict=client`, {
      method: 'POST',
      headers: { ...SB, 'Prefer': 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ client, pass_through_pct: pct }),
    });
    return r.ok;
  } catch { return false; }
}

async function insert(entry) {
  try {
    const r = await fetch(API, {
      method: 'POST',
      headers: { ...SB, 'Prefer': 'return=minimal' },
      body: JSON.stringify(entry),
    });
    return r.ok;
  } catch { return false; }
}

async function remove(id) {
  try {
    const r = await fetch(`${API}?id=eq.${id}`, { method: 'DELETE', headers: SB });
    return r.ok;
  } catch { return false; }
}

async function update(id, data) {
  try {
    const r = await fetch(`${API}?id=eq.${id}`, {
      method: 'PATCH',
      headers: { ...SB, 'Prefer': 'return=minimal' },
      body: JSON.stringify(data),
    });
    return r.ok;
  } catch { return false; }
}

// ── Render ────────────────────────────────────────────────────────────────────
function render() {
  populateClientDatalist();
  renderSummary();
  renderTable();
  renderTasksTable();
  renderTimeline();
}

function renderSummary() {
  const total  = sum(rows);
  const billed = rows.reduce((s, r) => s + billedAmount(r), 0);
  setText('total-spent', fmt(total));
  setText('total-billed', fmt(billed));
  setText('total-count', `${rows.length} entr${rows.length === 1 ? 'y' : 'ies'}`);

  // Every client from CLIENT_PROJECTS always shows, even at $0, so Loulou
  // can see who hasn't logged anything yet, not just who has — plus any
  // client typed in that isn't in that starter list yet. Sorted by spend
  // descending so the biggest line items are immediately visible.
  const byClient = allClients()
    .map(client => ({ client, amt: sum(rows.filter(r => r.client === client)) }))
    .sort((a, b) => b.amt - a.amt);

  const wrap = document.getElementById('client-breakdown');
  wrap.innerHTML = byClient.map(({ client, amt }) => {
    const isOpen = clientFilter === client;
    // Expanded client shows its own projects' spend right underneath —
    // same sum-by-filter logic as the client total, just one level deeper
    // (Emmett, 2026-10-01: "show the dropdown of categories within the
    // client and the spend there" when clicked from this list).
    const projectRows = isOpen
      ? projectsFor(client).map(project => {
          const pAmt = sum(rows.filter(r => r.client === client && r.project === project));
          return `<div class="project-row">
            <span class="project-name">${esc(project)}</span>
            <span class="project-amt">${fmt(pAmt)}</span>
          </div>`;
        }).join('')
      : '';
    return `
    <div class="client-row${isOpen ? ' selected' : ''}" data-client="${esc(client)}">
      <span class="client-name">${esc(client)}</span>
      <span class="client-amt">${fmt(amt)}</span>
    </div>
    ${isOpen ? `<div class="project-breakdown">${projectRows}</div>` : ''}`;
  }).join('');

  wrap.querySelectorAll('.client-row').forEach(el =>
    el.addEventListener('click', () => {
      const c = el.dataset.client;
      clientFilter = clientFilter === c ? null : c;
      applyClientFilterBanners();
      renderSummary();
      renderTable();
      renderTasksTable();
      renderTimeline();
    })
  );
}

// Shared clientFilter drives the filter banner on both the Entries and the
// Tasks & Timeline tabs, so clicking a client in "By Client" filters both.
function applyClientFilterBanners() {
  document.getElementById('filter-banner').classList.toggle('hidden', !clientFilter);
  document.getElementById('filter-banner-tasks').classList.toggle('hidden', !clientFilter);
  if (clientFilter) {
    setText('filter-banner-label', clientFilter);
    setText('filter-banner-tasks-label', clientFilter);
  }
}

// ── Table view ────────────────────────────────────────────────────────────────
function filtered() {
  let data = [...rows];
  if (clientFilter) data = data.filter(r => r.client === clientFilter);
  if (invoicedFilter === 'yes') data = data.filter(r => !!r.invoiced);
  if (invoicedFilter === 'no')  data = data.filter(r => !r.invoiced);
  if (billableFilter === 'yes') data = data.filter(r => r.billable_to_client !== false);
  if (billableFilter === 'no')  data = data.filter(r => r.billable_to_client === false);
  if (search) {
    const q = search.toLowerCase();
    data = data.filter(r =>
      (r.client      || '').toLowerCase().includes(q) ||
      (r.project     || '').toLowerCase().includes(q) ||
      (r.description || '').toLowerCase().includes(q)
    );
  }
  data.sort((a, b) => {
    let av = a[sortCol], bv = b[sortCol];
    if (sortCol === 'amount') { av = +av; bv = +bv; }
    if (av < bv) return sortDir === 'asc' ? -1 : 1;
    if (av > bv) return sortDir === 'asc' ?  1 : -1;
    return 0;
  });
  return data;
}

function renderTable() {
  document.querySelectorAll('th.sh').forEach(th => {
    const col = th.dataset.col;
    const isSorted = col === sortCol;
    th.classList.toggle('sorted', isSorted);
    th.textContent = {
      date:    'Date',
      client:  'Client',
      project: 'Project',
      amount:  'Amount',
    }[col] + (isSorted ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ' ↕');
  });

  const data = filtered();
  const tbody = document.getElementById('entries-tbody');

  if (!data.length) {
    tbody.innerHTML = `<tr><td colspan="11" class="empty-cell">No entries match your filters.</td></tr>`;
    return;
  }

  tbody.innerHTML = data.map(e => {
    const explicit  = e.pass_through_pct != null ? Number(e.pass_through_pct) : null;
    const pct       = effectivePct(e);
    const isDefault = explicit == null && pct != null;
    const billable  = e.billable_to_client !== false;
    const rowClasses = [e.invoiced ? 'row-invoiced' : '', billable ? '' : 'dim'].filter(Boolean).join(' ');
    return `<tr${rowClasses ? ` class="${rowClasses}"` : ''}>
    <td style="white-space:nowrap;color:#8b949e">${fmtDate(e.date)}</td>
    <td>${esc(e.client)}</td>
    <td>${esc(e.project)}</td>
    <td class="amount-actual" style="white-space:nowrap">${fmt(+e.amount)}</td>
    <td style="width:1%;text-align:center"><input type="checkbox" class="billable-checkbox" data-id="${e.id}"${billable ? ' checked' : ''} title="Billable to client"></td>
    <td style="white-space:nowrap"><input type="number" class="pct-inline-input${isDefault ? ' pct-is-default' : ''}" data-id="${e.id}" value="${pct != null ? pct : ''}" min="0" step="0.1" placeholder="0" title="${isDefault ? `Using ${esc(e.client)}'s default (${pct}%) — edit to override just this entry` : ''}">%</td>
    <td class="amount-actual" style="white-space:nowrap;color:#58a6ff">${billable ? fmt(billedAmount(e)) : '—'}</td>
    <td style="width:1%;text-align:center"><input type="checkbox" class="invoiced-checkbox" data-id="${e.id}"${e.invoiced ? ' checked' : ''}></td>
    <td style="white-space:nowrap"><input type="text" class="invoice-number-input" data-id="${e.id}" value="${esc(e.invoice_number || '')}" placeholder="e.g. INV-1042"></td>
    <td class="note-text">${esc(e.description || '')}</td>
    <td style="white-space:nowrap"><button class="btn-edit" data-id="${e.id}" title="Edit">✏</button> <button class="btn-del" data-id="${e.id}">✕</button></td>
  </tr>`;
  }).join('');

  tbody.querySelectorAll('.btn-del').forEach(b =>
    b.addEventListener('click', () => openDelete(b.dataset.id))
  );
  tbody.querySelectorAll('.btn-edit').forEach(b =>
    b.addEventListener('click', () => {
      const entry = rows.find(r => String(r.id) === b.dataset.id);
      if (entry) openEditModal(entry);
    })
  );
  tbody.querySelectorAll('.billable-checkbox').forEach(cb =>
    cb.addEventListener('change', async () => {
      const id = cb.dataset.id;
      cb.disabled = true;
      const ok = await update(id, { billable_to_client: cb.checked });
      cb.disabled = false;
      if (!ok) { alert('Error saving — please try again.'); cb.checked = !cb.checked; return; }
      const entry = rows.find(r => String(r.id) === id);
      if (entry) entry.billable_to_client = cb.checked;
      renderTable();
      renderSummary();
    })
  );
  tbody.querySelectorAll('.invoiced-checkbox').forEach(cb =>
    cb.addEventListener('change', async () => {
      const id = cb.dataset.id;
      cb.disabled = true;
      const ok = await update(id, { invoiced: cb.checked });
      cb.disabled = false;
      if (!ok) { alert('Error saving — please try again.'); cb.checked = !cb.checked; return; }
      const entry = rows.find(r => String(r.id) === id);
      if (entry) entry.invoiced = cb.checked;
      renderTable();
    })
  );
  tbody.querySelectorAll('.invoice-number-input').forEach(inp =>
    inp.addEventListener('change', async () => {
      const id  = inp.dataset.id;
      const val = inp.value.trim() || null;
      inp.disabled = true;
      const ok = await update(id, { invoice_number: val });
      inp.disabled = false;
      if (!ok) { alert('Error saving — please try again.'); return; }
      const entry = rows.find(r => String(r.id) === id);
      if (entry) entry.invoice_number = val;
    })
  );
  // Inline pass-through-% edit right in the table — no need to open the edit
  // modal just to set this one field (Emmett, 2026-12-07: "a pass through %
  // column at the end that you can add to without having to click edit").
  // Whatever's typed here becomes a per-entry override, taking priority over
  // the client's fixed default from the Client Pass-Through % tab.
  tbody.querySelectorAll('.pct-inline-input').forEach(inp =>
    inp.addEventListener('change', async () => {
      const id  = inp.dataset.id;
      const raw = inp.value;
      const pct = raw === '' ? null : parseFloat(raw);
      inp.disabled = true;
      const ok = await update(id, { pass_through_pct: pct });
      inp.disabled = false;
      if (!ok) { alert('Error saving — please try again.'); return; }
      const entry = rows.find(r => String(r.id) === id);
      if (entry) entry.pass_through_pct = pct;
      renderTable();
      renderSummary();
    })
  );
}

// ── Client Pass-Through % tab ────────────────────────────────────────────────
function renderClientSettings() {
  const clients = [...new Set([...allClients(), ...Object.keys(clientSettings)])].sort();
  const tbody = document.getElementById('client-settings-tbody');

  if (!clients.length) {
    tbody.innerHTML = `<tr><td colspan="3" class="empty-cell">No clients yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = clients.map(c => {
    const pct = defaultPctFor(c);
    return `<tr>
      <td>${esc(c)}</td>
      <td style="white-space:nowrap"><input type="number" class="pct-inline-input client-setting-input" data-client="${esc(c)}" value="${pct != null ? pct : ''}" min="0" step="0.1" placeholder="0">%</td>
      <td style="white-space:nowrap"><button class="btn-edit-client" data-client="${esc(c)}" title="Rename this client everywhere">✏ Rename</button></td>
    </tr>`;
  }).join('');

  tbody.querySelectorAll('.client-setting-input').forEach(inp =>
    inp.addEventListener('change', async () => {
      const client = inp.dataset.client;
      const raw    = inp.value;
      const pct    = raw === '' ? null : parseFloat(raw);
      inp.disabled = true;
      const ok = await upsertClientSetting(client, pct);
      inp.disabled = false;
      if (!ok) { alert('Error saving — please try again.'); return; }
      clientSettings[client] = pct;
      renderTable();
      renderSummary();
    })
  );

  tbody.querySelectorAll('.btn-edit-client').forEach(btn =>
    btn.addEventListener('click', () => renameClient(btn.dataset.client))
  );
}

// Renames a client everywhere it appears — entries, tasks, and its
// Pass-Through % setting — instead of just the one row you happened to
// click from (Loulou, Slack 2026-12-18: "can i edit the client names").
// Uses Supabase's own filtered PATCH (?client=eq.<old>) so every matching
// row updates in one request per table, not a loop per entry.
async function renameClient(oldName) {
  const newName = prompt(`Rename "${oldName}" to:`, oldName);
  if (!newName || !newName.trim() || newName.trim() === oldName) return;
  const trimmed = newName.trim();

  if (allClients().includes(trimmed) && trimmed.toLowerCase() !== oldName.toLowerCase()) {
    if (!confirm(`"${trimmed}" already exists as a client — merge "${oldName}" into it?`)) return;
  }

  try {
    const [entriesResp, tasksResp] = await Promise.all([
      fetch(`${API}?client=eq.${encodeURIComponent(oldName)}`, {
        method: 'PATCH', headers: { ...SB, 'Prefer': 'return=minimal' },
        body: JSON.stringify({ client: trimmed }),
      }),
      fetch(`${TASKS_API}?client=eq.${encodeURIComponent(oldName)}`, {
        method: 'PATCH', headers: { ...SB, 'Prefer': 'return=minimal' },
        body: JSON.stringify({ client: trimmed }),
      }),
    ]);
    if (!entriesResp.ok || !tasksResp.ok) { alert('Error renaming — please try again.'); return; }

    // Pass-through % setting: only rename if one actually exists for the
    // old name; merging into an existing new-name setting just keeps
    // whichever % the new name already had rather than overwriting it.
    if (Object.prototype.hasOwnProperty.call(clientSettings, oldName) &&
        !Object.prototype.hasOwnProperty.call(clientSettings, trimmed)) {
      await fetch(`${SUPABASE_URL}/rest/v1/mailer_client_settings?client=eq.${encodeURIComponent(oldName)}`, {
        method: 'PATCH', headers: { ...SB, 'Prefer': 'return=minimal' },
        body: JSON.stringify({ client: trimmed }),
      });
    } else if (Object.prototype.hasOwnProperty.call(clientSettings, oldName)) {
      await fetch(`${SUPABASE_URL}/rest/v1/mailer_client_settings?client=eq.${encodeURIComponent(oldName)}`, {
        method: 'DELETE', headers: SB,
      });
    }
  } catch (e) {
    alert('Error renaming — please try again. ' + (e.message || ''));
    return;
  }

  await load();
  renderClientSettings();
}

// ── Tasks & Timeline ──────────────────────────────────────────────────────────
function filteredTasks() {
  let data = [...taskRows];
  if (clientFilter) data = data.filter(t => t.client === clientFilter);
  data = data.filter(t => statusFilters.has(t.status));
  if (taskSearch) {
    const q = taskSearch.toLowerCase();
    data = data.filter(t =>
      (t.client  || '').toLowerCase().includes(q) ||
      (t.project || '').toLowerCase().includes(q) ||
      (t.task    || '').toLowerCase().includes(q)
    );
  }
  return data;
}

function renderTasksTable() {
  const data  = filteredTasks();
  const tbody = document.getElementById('tasks-tbody');
  if (!tbody) return;

  if (!data.length) {
    tbody.innerHTML = `<tr><td colspan="9" class="empty-cell">No tasks match your filters.</td></tr>`;
    return;
  }

  // "Done" is set via the checkbox, not the dropdown — the dropdown only
  // covers the two in-progress states. Checking the box sets status to
  // 'Done'; unchecking resets it to 'To Do' (it doesn't try to remember
  // whatever in-progress state it was in before — same as a plain to-do
  // checkbox).
  tbody.innerHTML = data.map(t => {
    const isDone = t.status === 'Done';
    return `<tr>
    <td style="width:1%"><input type="checkbox" class="task-done-checkbox" data-id="${t.id}"${isDone ? ' checked' : ''}></td>
    <td>${esc(t.client)}</td>
    <td>${esc(t.project)}</td>
    <td>${esc(t.task)}</td>
    <td style="white-space:nowrap">
      <select class="task-status-inline" data-id="${t.id}"${isDone ? ' disabled' : ''} style="background:#21262d;color:${STATUS_COLOR[isDone ? 'To Do' : t.status] || '#f0f0f0'};border:1px solid #30363d;border-radius:4px;padding:4px 6px;font-size:12px;font-weight:600;opacity:${isDone ? 0.5 : 1}">
        ${['To Do', 'In Progress'].map(s => `<option${!isDone && s === t.status ? ' selected' : ''}>${s}</option>`).join('')}
      </select>
    </td>
    <td style="white-space:nowrap;color:#8b949e">${t.start_date ? fmtDate(t.start_date) : '—'}</td>
    <td style="white-space:nowrap;color:#8b949e">${t.due_date ? fmtDate(t.due_date) : '—'}</td>
    <td class="note-text">${esc(t.notes || '')}</td>
    <td style="white-space:nowrap"><button class="btn-edit" data-id="${t.id}" title="Edit">✏</button> <button class="btn-del" data-id="${t.id}">✕</button></td>
  </tr>`;
  }).join('');

  tbody.querySelectorAll('.task-done-checkbox').forEach(cb =>
    cb.addEventListener('change', async () => {
      const id = cb.dataset.id;
      const newStatus = cb.checked ? 'Done' : 'To Do';
      cb.disabled = true;
      const ok = await updateTask(id, { status: newStatus });
      cb.disabled = false;
      if (!ok) { alert('Error saving — please try again.'); cb.checked = !cb.checked; return; }
      const t = taskRows.find(r => String(r.id) === id);
      if (t) t.status = newStatus;
      renderTasksTable();
      renderTimeline();
    })
  );
  tbody.querySelectorAll('.task-status-inline').forEach(sel =>
    sel.addEventListener('change', async () => {
      const id = sel.dataset.id;
      sel.disabled = true;
      const ok = await updateTask(id, { status: sel.value });
      sel.disabled = false;
      if (!ok) { alert('Error saving — please try again.'); return; }
      const t = taskRows.find(r => String(r.id) === id);
      if (t) t.status = sel.value;
      renderTasksTable();
      renderTimeline();
    })
  );
  tbody.querySelectorAll('.btn-del').forEach(b =>
    b.addEventListener('click', () => openDeleteTask(b.dataset.id))
  );
  tbody.querySelectorAll('.btn-edit').forEach(b =>
    b.addEventListener('click', () => {
      const t = taskRows.find(r => String(r.id) === b.dataset.id);
      if (t) openEditTaskModal(t);
    })
  );
}

// Simple CSS-bar timeline, not a full Gantt library: group tasks by
// client/project, scale each task's start→due range against the earliest
// start and latest due date across the current filter so everything lines
// up on one shared axis. Tasks with no dates are listed separately since
// they have nothing to plot.
function renderTimeline() {
  const wrap = document.getElementById('timeline-wrap');
  if (!wrap) return;

  const data   = filteredTasks();
  const dated  = data.filter(t => t.start_date || t.due_date);
  const undated = data.filter(t => !t.start_date && !t.due_date);

  if (!dated.length) {
    wrap.innerHTML = `<div class="empty-cell" style="padding:10px 0">No tasks with start/due dates yet${undated.length ? ` (${undated.length} task${undated.length === 1 ? '' : 's'} without dates — add one to plot a timeline)` : ''}.</div>`;
    return;
  }

  const todayMs = new Date(new Date().toISOString().split('T')[0]).getTime();

  const starts = dated.map(t => new Date(t.start_date || t.due_date).getTime());
  const ends   = dated.map(t => new Date(t.due_date || t.start_date).getTime());
  const min = Math.min(...starts, todayMs);
  const max = Math.max(...ends, todayMs);
  const span = Math.max(max - min, 86400000); // avoid divide-by-zero on single-day spans
  const todayLeft = ((todayMs - min) / span) * 100;

  const byProject = {};
  dated.forEach(t => {
    const key = `${t.client} — ${t.project}`;
    (byProject[key] = byProject[key] || []).push(t);
  });

  const axisLabel = `${fmtDate(new Date(min).toISOString().split('T')[0])} → ${fmtDate(new Date(max).toISOString().split('T')[0])}`;

  wrap.innerHTML = `
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">
      <div style="width:160px"></div>
      <div style="flex:1;font-size:11px;color:#8b949e">${axisLabel}</div>
      <div style="width:90px"></div>
    </div>
    ${Object.entries(byProject).map(([key, tasks]) => `
      <div style="margin-bottom:16px">
        <div style="font-size:12px;font-weight:600;color:#c9d1d9;margin-bottom:6px">${esc(key)}</div>
        ${tasks.map(t => {
          const s = new Date(t.start_date || t.due_date).getTime();
          const e = new Date(t.due_date || t.start_date).getTime();
          const left  = ((s - min) / span) * 100;
          const width = Math.max(((e - s) / span) * 100, 1.2);
          const dueMs = t.due_date ? new Date(t.due_date).getTime() : null;
          const isOverdue = dueMs !== null && dueMs < todayMs && t.status !== 'Done';
          const color = isOverdue ? '#f85149' : (STATUS_COLOR[t.status] || '#8b949e');

          let daysText = '';
          if (t.status !== 'Done' && dueMs !== null) {
            const diffDays = Math.round((dueMs - todayMs) / 86400000);
            daysText = diffDays > 0 ? `${diffDays}d left` : diffDays === 0 ? 'Due today' : `${Math.abs(diffDays)}d overdue`;
          }

          const tip = `${t.task}: ${t.start_date ? fmtDate(t.start_date) : '?'} → ${t.due_date ? fmtDate(t.due_date) : '?'} (${isOverdue ? 'Overdue' : t.status})`;
          return `
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:5px">
            <div style="width:160px;font-size:12px;color:#f0f0f0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(t.task)}">${esc(t.task)}</div>
            <div class="tl-track">
              <div class="tl-today" style="left:${todayLeft}%"></div>
              <div class="tl-bar" style="left:calc(${left}% + 2px);width:calc(${width}% - 4px);background:${color}">
                <div class="tl-tip">${esc(tip)}</div>
              </div>
            </div>
            <div style="width:90px;font-size:11px;color:${isOverdue ? '#f85149' : '#8b949e'};font-weight:${isOverdue ? '600' : '400'};white-space:nowrap">${daysText}</div>
          </div>`;
        }).join('')}
      </div>
    `).join('')}
    <div style="display:flex;align-items:center;gap:10px;margin-top:-4px">
      <div style="width:160px"></div>
      <div style="flex:1;position:relative;height:14px">
        <div style="position:absolute;top:0;left:${todayLeft}%;transform:translateX(-50%);font-size:10px;font-weight:600;color:#d29922;white-space:nowrap">Today</div>
      </div>
      <div style="width:90px"></div>
    </div>
    ${undated.length ? `<div style="font-size:12px;color:#8b949e;margin-top:8px">${undated.length} task${undated.length === 1 ? '' : 's'} without dates not shown here.</div>` : ''}
  `;
}

function openTaskModal() {
  editTaskId = null;
  editTaskStatusLocked = false;
  document.getElementById('task-modal-title').textContent = 'Add Task';
  document.getElementById('task-btn-submit').textContent  = 'Add Task';
  document.getElementById('task-form').reset();
  document.getElementById('t-status').disabled = false;
  populateClientDatalist();
  populateTaskProjectDatalist('');
  document.getElementById('task-modal-overlay').classList.remove('hidden');
}

function openEditTaskModal(t) {
  editTaskId = t.id;
  editTaskStatusLocked = t.status === 'Done';
  document.getElementById('task-modal-title').textContent = 'Edit Task';
  document.getElementById('task-btn-submit').textContent  = 'Save Changes';
  document.getElementById('task-form').reset();
  populateClientDatalist();
  populateTaskProjectDatalist(t.client);
  document.getElementById('t-client').value     = t.client;
  document.getElementById('t-project').value    = t.project;
  document.getElementById('t-task').value       = t.task;
  document.getElementById('t-status').value     = editTaskStatusLocked ? 'To Do' : t.status;
  document.getElementById('t-status').disabled   = editTaskStatusLocked;
  document.getElementById('t-start-date').value = t.start_date || '';
  document.getElementById('t-due-date').value   = t.due_date || '';
  document.getElementById('t-notes').value      = t.notes || '';
  document.getElementById('task-modal-overlay').classList.remove('hidden');
}

function closeTaskModal() {
  editTaskId = null;
  document.getElementById('task-modal-overlay').classList.add('hidden');
}
function openDeleteTask(id) {
  deleteTaskId = id;
  document.getElementById('delete-task-overlay').classList.remove('hidden');
}
function closeDeleteTask() {
  deleteTaskId = null;
  document.getElementById('delete-task-overlay').classList.add('hidden');
}

function populateTaskProjectDatalist(client) {
  document.getElementById('task-project-list').innerHTML =
    projectsFor(client).map(p => `<option value="${esc(p)}">`).join('');
}

function switchView(view) {
  document.getElementById('tab-entries').classList.toggle('active', view === 'entries');
  document.getElementById('tab-tasks').classList.toggle('active', view === 'tasks');
  document.getElementById('tab-settings').classList.toggle('active', view === 'settings');
  document.getElementById('view-entries').classList.toggle('hidden', view !== 'entries');
  document.getElementById('view-tasks').classList.toggle('hidden', view !== 'tasks');
  document.getElementById('view-settings').classList.toggle('hidden', view !== 'settings');
  if (view === 'settings') renderClientSettings();
  if (view === 'tasks') { renderTasksTable(); renderTimeline(); }
}

// ── Client / Project free-text + autocomplete ────────────────────────────────
// Both fields are plain text inputs with a <datalist> of suggestions, not
// locked dropdowns — Loulou (2026-12-07 Slack): "can i be able to edit the
// client name or something?" A brand-new client or project can just be
// typed; it shows up as a suggestion (and in "By Client") from then on.
function allClients() {
  const set = new Set(Object.keys(CLIENT_PROJECTS));
  rows.forEach(r => { if (r.client) set.add(r.client); });
  // A client added only on the Client Pass-Through % tab (no entries yet)
  // was missing everywhere else — the "By Client" breakdown and the Client
  // autocomplete both only looked at CLIENT_PROJECTS + clients with actual
  // entries (Loulou, Slack 2026-12-18: "i added more clients to the pass
  // through tab but they aren't transferring over to the main tab").
  Object.keys(clientSettings).forEach(c => set.add(c));
  return [...set].sort();
}

function projectsFor(client) {
  const set = new Set(CLIENT_PROJECTS[client] || []);
  rows.forEach(r => { if (r.client === client && r.project) set.add(r.project); });
  return [...set].sort();
}

function populateClientDatalist() {
  document.getElementById('client-list').innerHTML =
    allClients().map(c => `<option value="${esc(c)}">`).join('');
}

function populateProjectDatalist(client) {
  document.getElementById('project-list').innerHTML =
    projectsFor(client).map(p => `<option value="${esc(p)}">`).join('');
}

// Billed-to-client = cost + the pass-through % (Loulou, 2026-12-07:
// "i need a place to mark the pass through percentage cost we charge").
// An entry's own pass_through_pct (set inline in the Entries table) always
// wins; otherwise it falls back to the client's fixed default from the
// Client Pass-Through % tab (Emmett, 2026-12-07) — so a client's default can
// change later and every entry that isn't individually overridden picks it
// up automatically.
function defaultPctFor(client) {
  const v = clientSettings[client];
  return v != null ? Number(v) : null;
}

function effectivePct(e) {
  const explicit = e.pass_through_pct != null ? Number(e.pass_through_pct) : null;
  return explicit != null ? explicit : defaultPctFor(e.client);
}

function billedAmount(e) {
  if (e.billable_to_client === false) return 0;
  return Number(e.amount) * (1 + (effectivePct(e) || 0) / 100);
}

// ── Modal helpers ─────────────────────────────────────────────────────────────
function openModal() {
  editId = null;
  document.getElementById('modal-title').textContent = 'Add Entry';
  document.getElementById('btn-submit').textContent  = 'Add Entry';
  document.getElementById('entry-form').reset();
  populateClientDatalist();
  populateProjectDatalist('');
  document.getElementById('f-date').value = todayStr();
  document.getElementById('f-billable').checked = true;
  document.getElementById('modal-overlay').classList.remove('hidden');
}

function openEditModal(entry) {
  editId = entry.id;
  document.getElementById('modal-title').textContent = 'Edit Entry';
  document.getElementById('btn-submit').textContent  = 'Save Changes';
  document.getElementById('entry-form').reset();
  populateClientDatalist();
  populateProjectDatalist(entry.client);
  document.getElementById('f-client').value       = entry.client;
  document.getElementById('f-project').value      = entry.project;
  document.getElementById('f-date').value         = entry.date;
  document.getElementById('f-amount').value       = entry.amount;
  document.getElementById('f-billable').checked   = entry.billable_to_client !== false;
  document.getElementById('f-pass-through').value = entry.pass_through_pct != null ? entry.pass_through_pct : '';
  document.getElementById('f-description').value  = entry.description || '';
  document.getElementById('f-invoiced').checked   = !!entry.invoiced;
  document.getElementById('f-invoice-number').value = entry.invoice_number || '';
  document.getElementById('modal-overlay').classList.remove('hidden');
}

function closeModal() {
  editId = null;
  document.getElementById('modal-overlay').classList.add('hidden');
}
function openDelete(id) {
  deleteId = id;
  document.getElementById('delete-overlay').classList.remove('hidden');
}
function closeDelete() {
  deleteId = null;
  document.getElementById('delete-overlay').classList.add('hidden');
}

// ── Bind events ───────────────────────────────────────────────────────────────
function bindAll() {
  document.getElementById('tab-entries').addEventListener('click', () => switchView('entries'));
  document.getElementById('tab-tasks').addEventListener('click', () => switchView('tasks'));
  document.getElementById('tab-settings').addEventListener('click', () => switchView('settings'));

  document.getElementById('btn-add-client-setting').addEventListener('click', async () => {
    const nameInp = document.getElementById('new-client-name');
    const pctInp  = document.getElementById('new-client-pct');
    const client  = nameInp.value.trim();
    if (!client) { alert('Enter a client name.'); return; }
    const raw = pctInp.value;
    const pct = raw === '' ? null : parseFloat(raw);
    const ok = await upsertClientSetting(client, pct);
    if (!ok) { alert('Error saving — please try again.'); return; }
    clientSettings[client] = pct;
    nameInp.value = '';
    pctInp.value  = '';
    populateClientDatalist();
    renderClientSettings();
    renderTable();
    renderSummary();
  });

  document.getElementById('btn-add-entry').addEventListener('click', openModal);
  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('btn-cancel').addEventListener('click', closeModal);
  document.getElementById('modal-overlay').addEventListener('click', e => {
    if (e.target.id === 'modal-overlay') closeModal();
  });

  document.getElementById('f-client').addEventListener('input', e => {
    populateProjectDatalist(e.target.value.trim());
  });

  document.getElementById('entry-form').addEventListener('submit', async e => {
    e.preventDefault();
    const btn    = document.getElementById('btn-submit');
    const isEdit = !!editId;
    const client  = document.getElementById('f-client').value.trim();
    const project = document.getElementById('f-project').value.trim();
    if (!client || !project) { alert('Enter a client and project first.'); return; }

    const passThroughRaw = document.getElementById('f-pass-through').value;
    btn.disabled = true; btn.textContent = 'Saving…';
    const payload = {
      date:        document.getElementById('f-date').value,
      client,
      project,
      amount:      parseFloat(document.getElementById('f-amount').value),
      billable_to_client: document.getElementById('f-billable').checked,
      pass_through_pct: passThroughRaw === '' ? null : parseFloat(passThroughRaw),
      description: document.getElementById('f-description').value.trim() || null,
      invoiced: document.getElementById('f-invoiced').checked,
      invoice_number: document.getElementById('f-invoice-number').value.trim() || null,
    };
    const ok = isEdit ? await update(editId, payload) : await insert(payload);
    btn.disabled = false; btn.textContent = isEdit ? 'Save Changes' : 'Add Entry';
    if (!ok) { alert('Error saving — please try again.'); return; }
    closeModal();
    await load();
  });

  document.getElementById('delete-cancel').addEventListener('click', closeDelete);
  document.getElementById('delete-overlay').addEventListener('click', e => {
    if (e.target.id === 'delete-overlay') closeDelete();
  });
  document.getElementById('delete-confirm').addEventListener('click', async () => {
    if (!deleteId) return;
    await remove(deleteId);
    closeDelete();
    await load();
  });

  document.getElementById('filter-clear').addEventListener('click', () => {
    clientFilter = null;
    applyClientFilterBanners();
    renderSummary();
    renderTable();
    renderTasksTable();
    renderTimeline();
  });
  document.getElementById('filter-clear-tasks').addEventListener('click', () => {
    clientFilter = null;
    applyClientFilterBanners();
    renderSummary();
    renderTable();
    renderTasksTable();
    renderTimeline();
  });

  document.getElementById('search-input').addEventListener('input', e => {
    search = e.target.value;
    renderTable();
  });

  document.querySelectorAll('#invoiced-filter-tabs .ttab').forEach(btn =>
    btn.addEventListener('click', () => {
      invoicedFilter = btn.dataset.val;
      document.querySelectorAll('#invoiced-filter-tabs .ttab').forEach(b =>
        b.classList.toggle('active', b.dataset.val === invoicedFilter));
      renderTable();
    })
  );
  document.querySelectorAll('#billable-filter-tabs .ttab').forEach(btn =>
    btn.addEventListener('click', () => {
      billableFilter = btn.dataset.val;
      document.querySelectorAll('#billable-filter-tabs .ttab').forEach(b =>
        b.classList.toggle('active', b.dataset.val === billableFilter));
      renderTable();
    })
  );

  // ── Tasks & Timeline ───────────────────────────────────────────────────────
  document.getElementById('btn-add-task').addEventListener('click', openTaskModal);
  document.getElementById('task-modal-close').addEventListener('click', closeTaskModal);
  document.getElementById('task-btn-cancel').addEventListener('click', closeTaskModal);
  document.getElementById('task-modal-overlay').addEventListener('click', e => {
    if (e.target.id === 'task-modal-overlay') closeTaskModal();
  });

  document.getElementById('t-client').addEventListener('input', e => {
    populateTaskProjectDatalist(e.target.value.trim());
  });

  document.getElementById('task-form').addEventListener('submit', async e => {
    e.preventDefault();
    const btn    = document.getElementById('task-btn-submit');
    const isEdit = !!editTaskId;
    const client  = document.getElementById('t-client').value.trim();
    const project = document.getElementById('t-project').value.trim();
    const task    = document.getElementById('t-task').value.trim();
    if (!client || !project || !task) { alert('Enter a client, project, and task first.'); return; }

    btn.disabled = true; btn.textContent = 'Saving…';
    const payload = {
      client,
      project,
      task,
      status:     editTaskStatusLocked ? 'Done' : document.getElementById('t-status').value,
      start_date: document.getElementById('t-start-date').value || null,
      due_date:   document.getElementById('t-due-date').value || null,
      notes:      document.getElementById('t-notes').value.trim() || null,
    };
    const ok = isEdit ? await updateTask(editTaskId, payload) : await insertTask(payload);
    btn.disabled = false; btn.textContent = isEdit ? 'Save Changes' : 'Add Task';
    if (!ok) { alert('Error saving — please try again.'); return; }
    closeTaskModal();
    await load();
  });

  document.getElementById('delete-task-cancel').addEventListener('click', closeDeleteTask);
  document.getElementById('delete-task-overlay').addEventListener('click', e => {
    if (e.target.id === 'delete-task-overlay') closeDeleteTask();
  });
  document.getElementById('delete-task-confirm').addEventListener('click', async () => {
    if (!deleteTaskId) return;
    await removeTask(deleteTaskId);
    closeDeleteTask();
    await load();
  });

  document.getElementById('task-search-input').addEventListener('input', e => {
    taskSearch = e.target.value;
    renderTasksTable();
    renderTimeline();
  });

  document.querySelectorAll('#status-filter-tabs .ttab').forEach(btn =>
    btn.addEventListener('click', () => {
      const status = btn.dataset.status;
      const allStatuses = ['To Do', 'In Progress', 'Done'];
      // Clicking a status filters the list down to just that status.
      // Clicking the already-isolated status again goes back to showing all.
      statusFilters = (statusFilters.size === 1 && statusFilters.has(status))
        ? new Set(allStatuses)
        : new Set([status]);
      document.querySelectorAll('#status-filter-tabs .ttab').forEach(b =>
        b.classList.toggle('active', statusFilters.has(b.dataset.status))
      );
      renderTasksTable();
      renderTimeline();
    })
  );

  document.querySelectorAll('th.sh').forEach(th => {
    th.addEventListener('click', () => {
      const col = th.dataset.col;
      if (sortCol === col) {
        sortDir = sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        sortCol = col;
        sortDir = col === 'amount' ? 'desc' : 'asc';
      }
      renderTable();
    });
  });
}

// ── Utilities ─────────────────────────────────────────────────────────────────
function sum(arr) { return arr.reduce((s, r) => s + Number(r.amount), 0); }
function fmt(n)   { return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }); }
function todayStr() { return new Date().toISOString().split('T')[0]; }
function fmtDate(s) {
  if (!s) return '';
  const [y, m, d] = s.split('-');
  return `${+m}/${+d}/${y}`;
}
function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}
function esc(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
