let failed = 0;
export function check(name: string, ok: boolean, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
}
export function done() {
  if (failed) { console.error(`\n${failed} test falliti`); process.exit(1); }
}
