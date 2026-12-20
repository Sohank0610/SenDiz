'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ActionError, guard, run } from '@/lib/action';
import { importCsv } from '@/lib/csv-import';
import { db } from '@/lib/db';
import { objectStore } from '@/lib/platform-env';
import { workspaceZone } from '@/lib/post-service';
import { limit } from '@/lib/security/rate-limit';

export async function importCsvAction(input: { workspaceId: string; csv: string }) {
  return run(async () => {
    const v = z.object({ workspaceId: z.string().uuid(), csv: z.string().max(1_000_000) }).parse(input);
    const access = await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'manager' });
    const rl = await limit('csv:user', access.userId, 10, '1 h');
    if (!rl.success) throw new ActionError('Too many imports. Try again later.');
    const result = await importCsv(
      { db: db(), store: objectStore(), orgId: access.orgId, workspaceId: v.workspaceId, userId: access.userId, timeZone: await workspaceZone(db(), v.workspaceId) },
      v.csv,
    );
    revalidatePath('/app/w', 'layout');
    return result;
  });
}
