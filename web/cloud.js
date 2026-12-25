// Accounts and saved reports. The key below is public by design: the database rules decide who may read or write what.
const URL_ = 'https://vtxmubvysudrmdjjsgek.supabase.co', KEY = 'sb_publishable_XYKOohScpACE1ySdFmJ1oA_NHdMpNy1';
export const SITE = 'https://twinge-app.vercel.app', PENDING = 'twinge-pending';
export const CLOUD = /(^|\.)vercel\.app$|^localhost$|^127\.0\.0\.1$/.test(location.hostname);
export const WORD = { ok: 'Pass', note: 'Look at this', bad: 'Fault', unknown: 'Not checked' };
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const day = t => new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
export const link = code => `${SITE}/report.html?r=${encodeURIComponent(code)}`;
export const headline = r => r.faults ? [`${r.faults} fault${r.faults > 1 ? 's' : ''} found`, 'bad'] : r.notes ? [`No faults, ${r.notes} thing${r.notes > 1 ? 's' : ''} to look at`, 'note'] : r.passed ? ['No faults found', 'ok'] : ['Nothing could be checked', 'unknown'];
let c; export async function client() { return c ||= (await import('./supabase.js')).createClient(URL_, KEY); }
