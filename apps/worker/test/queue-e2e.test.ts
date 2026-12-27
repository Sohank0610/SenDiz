import { WAVE_A } from '@sendiz/adapters';
import { postTargets } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import { pgBossDb } from '@sendiz/db/testing';
import { PgBoss } from 'pg-boss';
import { afterAll, expect, it } from 'vitest';
import { makeEnqueuers, publishQueue, queueStarter, startQueues } from '../src/queues';
import { dispatchDue } from '../src/scheduler';
import { harness, type Harness } from './harness';

let h: Harness;
let boss: PgBoss;
afterAll(async () => {
  await boss?.stop({ graceful: false, wait: true } as never).catch(() => undefined);
  await h?.t.close();
});

it('dispatcher -> pg-boss platform queue -> worker -> published (real queue)', async () => {
  h = await harness();
  h.deps.now = () => new Date(); // pg-boss schedules on the database clock
  boss = new PgBoss({ db: pgBossDb(h.t.pg), supervise: false, schedule: false } as never);
  await boss.start();
  Object.assign(h.deps, makeEnqueuers(boss));
  await startQueues(boss, h.deps, WAVE_A);
  const postId = await h.newPost('Through the real queue', new Date());
  expect(await dispatchDue(h.deps)).toBe(1);
  const deadline = Date.now() + 20_000;
  let status = '';
  while (Date.now() < deadline) {
    status = (await h.t.db.select().from(postTargets).where(eq(postTargets.postId, postId)))[0]!.status;
    if (status === 'published') break;
    await new Promise((r) => setTimeout(r, 500));
  }
  expect(status).toBe('published');
  expect(h.adapter.posts).toHaveLength(1);

  // A platform switched on while the worker runs gets its own queue, once.
  const start = queueStarter(boss, h.deps);
  await start(['instagram']);
  await start(['instagram']);
  expect(await boss.getQueue(publishQueue('instagram'))).toBeTruthy();
}, 60_000);
