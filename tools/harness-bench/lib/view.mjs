// The job viewer: one HTML page that puts the sites of one comparison side
// by side (one variable changes, the rest is fixed), page by page, on a
// desktop and a phone, above the comparison table. It reads the
// trials' screenshots where they are, so it opens from disk with no server.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
	AXES,
	change,
	describeFixed,
	fmt,
	fmtChange,
	groupTrials,
	METRICS,
	varyingAxes,
} from './report.mjs';

const escapeHtml = ( text ) =>
	String( text ).replace(
		/[&<>"']/g,
		( c ) => ( { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } )[ c ]
	);

// The data the page needs, with file paths relative to the page: for each
// axis the trials vary on, its comparison tables (lib/report.mjs).
function viewData( jobs, { viewDir, tasks = {}, models = {}, axes } ) {
	const records = jobs.flatMap( ( job ) =>
		job.trials.map( ( r ) => ( { ...r, jobDir: job.dir } ) )
	);
	const rel = ( jobDir, trialId, file ) =>
		file
			? path
					.relative( viewDir, path.join( jobDir, 'trials', trialId, file ) )
					.split( path.sep )
					.join( '/' )
			: null;
	const chosen = axes?.length ? axes : varyingAxes( records );
	return {
		jobs: jobs.map( ( job ) => ( { id: job.id, status: job.status?.state ?? 'unknown' } ) ),
		axes: chosen.map( ( axis ) => ( {
			axis,
			label: AXES[ axis ].label,
			groups: groupTrials( records, { axis } ).map( ( group ) => {
				const base = group.columns.find( ( c ) => c.value === group.baseline );
				return {
					task: group.task,
					title: `${ tasks[ group.task ]?.title ?? group.task } · ${ describeFixed(
						group.fixed
					) }`,
					instruction: tasks[ group.task ]?.text ?? null,
					baseline: group.baseline,
					columns: group.columns.map( ( c ) => {
						// The attempt to look at: the first successful one with screenshots.
						const shown =
							c.trials.find( ( r ) => r.success && r.screenshots?.pages?.length ) ?? c.trials[ 0 ];
						return {
							value: axis === 'model' ? models[ c.value ]?.label ?? c.label : c.label,
							isBaseline: c === base,
							ok: c.ok,
							total: c.trials.length,
							trialId: shown.trialId,
							problems: c.trials.flatMap( ( r ) =>
								r.problems.map( ( p ) => `${ r.trialId }: ${ p }` )
							),
							result: rel( shown.jobDir, shown.trialId, 'result.json' ),
							pages: ( shown.screenshots?.pages ?? [] ).map( ( page ) => ( {
								site: page.site,
								path: page.path,
								desktop: rel( shown.jobDir, shown.trialId, page.desktop ),
								mobile: rel( shown.jobDir, shown.trialId, page.mobile ),
							} ) ),
							metrics: METRICS.map( ( [ label, , better ] ) => {
								const value = c.cells[ label ];
								const delta = c === base ? null : change( value, base?.cells[ label ] );
								return {
									label,
									value: fmt( value ),
									delta: fmtChange( delta ),
									better: betterOrWorse( delta, better ),
								};
							} ),
						};
					} ),
				};
			} ),
		} ) ),
	};
}

function betterOrWorse( delta, better ) {
	if ( delta == null || ! better || Math.abs( delta ) < 5 ) return null;
	return delta < 0 === ( better === 'lower' ) ? 'better' : 'worse';
}

const STYLE = `
:root{color-scheme:light dark;--bg:#fff;--fg:#1e1e1e;--muted:#6b6b6b;--line:#e2e2e2;--card:#f6f6f6;--good:#0a7d32;--bad:#b3261e;--accent:#3858e9}
@media (prefers-color-scheme:dark){:root{--bg:#141414;--fg:#ededed;--muted:#9a9a9a;--line:#2e2e2e;--card:#1d1d1d;--good:#4cc27a;--bad:#ff7a6e;--accent:#7b90ff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif}
header{position:sticky;top:0;z-index:2;background:var(--bg);border-bottom:1px solid var(--line);padding:12px 20px;display:flex;gap:12px;flex-wrap:wrap;align-items:center}
h1{font-size:16px;margin:0 12px 0 0}label{color:var(--muted);font-size:12px;display:flex;gap:6px;align-items:center}
select,button{font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:6px;padding:4px 8px}
button[aria-pressed=true]{border-color:var(--accent);color:var(--accent)}
main{padding:16px 20px}.instruction{color:var(--muted);max-width:900px;margin:0 0 16px}
.grid{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(280px,1fr);gap:16px;overflow-x:auto;align-items:start}
.col{background:var(--card);border:1px solid var(--line);border-radius:8px;overflow:hidden}
.col h2{font-size:13px;margin:0;padding:8px 10px;border-bottom:1px solid var(--line);font-family:ui-monospace,Menlo,monospace;word-break:break-all}
.col .meta{padding:6px 10px;color:var(--muted);font-size:12px}.col .problems{color:var(--bad)}
.shot{height:70vh;overflow-y:auto;background:var(--bg)}.shot img{display:block;width:100%}.shot.mobile img{max-width:390px;margin:0 auto}
.empty{padding:40px 10px;color:var(--muted);text-align:center}
table{border-collapse:collapse;margin-top:24px;font-variant-numeric:tabular-nums}th,td{border-bottom:1px solid var(--line);padding:5px 10px;text-align:right;white-space:nowrap}
th:first-child,td:first-child{text-align:left;position:sticky;left:0;background:var(--bg)}thead th{font-family:ui-monospace,Menlo,monospace;font-weight:600;font-size:12px}
.better{color:var(--good)}.worse{color:var(--bad)}.delta{font-size:12px;margin-left:4px}a{color:var(--accent)}
`;

const SCRIPT = `
const data = JSON.parse(document.getElementById('data').textContent);
const $ = (id) => document.getElementById(id);
const state = { axis: 0, group: 0, page: '/', device: 'desktop', sync: true };
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const groups = () => data.axes[state.axis]?.groups ?? [];
function options() {
	$('axis').innerHTML = data.axes.map((a, i) => '<option value="' + i + '"' + (i === state.axis ? ' selected' : '') + '>' + esc(a.label) + '</option>').join('');
	$('group').innerHTML = groups().map((g, i) => '<option value="' + i + '">' + esc(g.title) + '</option>').join('');
}
function render() {
	const g = groups()[state.group];
	if (!g) { $('main').innerHTML = '<p class="empty">Nothing to compare yet: the trials differ in no variable, or none finished.</p>'; return; }
	const paths = [...new Set(g.columns.flatMap((c) => c.pages.map((p) => p.path)))];
	if (!paths.includes(state.page)) state.page = paths[0] ?? '/';
	$('page').innerHTML = paths.map((p) => '<option' + (p === state.page ? ' selected' : '') + '>' + esc(p) + '</option>').join('');
	const cols = g.columns.map((c) => {
		const page = c.pages.find((p) => p.path === state.page);
		const src = page && page[state.device];
		return '<section class="col"><h2>' + esc(c.value) + '</h2>' +
			'<div class="meta">' + c.ok + '/' + c.total + ' ok · <a href="' + esc(c.result) + '">' + esc(c.trialId) + '</a></div>' +
			(c.problems.length ? '<div class="meta problems">' + c.problems.map(esc).join('<br>') + '</div>' : '') +
			'<div class="shot ' + state.device + '">' + (src ? '<img loading="lazy" src="' + esc(src) + '" alt="' + esc(c.value + ' ' + state.page) + '">' : '<div class="empty">No screenshot of this page</div>') + '</div></section>';
	}).join('');
	const head = '<tr><th>Metric</th>' + g.columns.map((c) => '<th>' + esc(c.value) + (c.isBaseline ? ' (baseline)' : '') + '</th>').join('') + '</tr>';
	const rows = g.columns[0].metrics.map((m, i) => {
		const cells = g.columns.map((c) => c.metrics[i]);
		if (cells.every((c) => c.value === 'n/a')) return '';
		return '<tr><td>' + esc(m.label) + '</td>' + cells.map((c) => '<td>' + esc(c.value) + (c.delta ? '<span class="delta ' + (c.better ?? '') + '">' + esc(c.delta) + '</span>' : '') + '</td>').join('') + '</tr>';
	}).join('');
	$('main').innerHTML = (g.instruction ? '<p class="instruction">' + esc(g.instruction) + '</p>' : '') +
		'<div class="grid">' + cols + '</div><table><thead>' + head + '</thead><tbody>' + rows + '</tbody></table>';
	const shots = [...document.querySelectorAll('.shot')];
	for (const shot of shots) shot.addEventListener('scroll', () => {
		if (!state.sync || shot.dataset.syncing) return;
		const ratio = shot.scrollTop / Math.max(1, shot.scrollHeight - shot.clientHeight);
		for (const other of shots) if (other !== shot) { other.dataset.syncing = '1'; other.scrollTop = ratio * (other.scrollHeight - other.clientHeight); requestAnimationFrame(() => delete other.dataset.syncing); }
	});
}
options();
$('axis').onchange = (e) => { state.axis = Number(e.target.value); state.group = 0; options(); render(); };
$('group').onchange = (e) => { state.group = Number(e.target.value); render(); };
$('page').onchange = (e) => { state.page = e.target.value; render(); };
for (const d of ['desktop', 'mobile']) $(d).onclick = () => { state.device = d; $('desktop').setAttribute('aria-pressed', d === 'desktop'); $('mobile').setAttribute('aria-pressed', d === 'mobile'); render(); };
$('sync').onclick = () => { state.sync = !state.sync; $('sync').setAttribute('aria-pressed', state.sync); };
render();
`;

function viewHtml( data, { title } ) {
	const json = JSON.stringify( data ).replace( /</g, '\\u003c' );
	return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${ escapeHtml( title ) }</title><style>${ STYLE }</style>
<header><h1>${ escapeHtml( title ) }</h1>
<label>Compare by <select id="axis"></select></label>
<label>Holding fixed <select id="group"></select></label>
<label>Page <select id="page"></select></label>
<button id="desktop" aria-pressed="true">Desktop</button><button id="mobile" aria-pressed="false">Phone</button>
<button id="sync" aria-pressed="true">Scroll together</button></header>
<main id="main"></main>
<script type="application/json" id="data">${ json }</script>
<script>${ SCRIPT }</script></html>
`;
}

// Writes <viewDir>/index.html for one or more jobs; returns its path.
export function writeView( jobs, { viewDir, title, tasks, models, axes } ) {
	mkdirSync( viewDir, { recursive: true } );
	const file = path.join( viewDir, 'index.html' );
	writeFileSync( file, viewHtml( viewData( jobs, { viewDir, tasks, models, axes } ), { title } ) );
	return file;
}
