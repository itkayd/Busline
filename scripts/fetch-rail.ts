// Fetch (and cache) TfL stop sequences and timetables for trains and trams.
// Run: npx tsx scripts/fetch-rail.ts   (then npm run data:build to rebuild network.json)
import { tfl } from './lib/http.ts';
import { HAS_TIMETABLE, RAIL_LINES, seqPath, ttPath } from './rail.ts';

async function main() {
  for (const [id, mode] of RAIL_LINES) {
    const origins = new Set<string>();
    for (const dir of ['outbound', 'inbound']) {
      const seq = await tfl(seqPath(id, dir), { allow404: true });
      for (const r of seq?.orderedLineRoutes ?? []) if (r.naptanIds?.length) origins.add(r.naptanIds[0]);
    }
    if (HAS_TIMETABLE.has(mode)) for (const o of origins) await tfl(ttPath(id, o), { allow404: true });
    console.log(`${id}: ${origins.size} route starts`);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
