/** The background half of deleting a project (packages/firestore/src/services/deleteProject.ts). */
import { deleteProjectEverywhere, type Ctx } from '@acs/firestore';
import type { Job } from '@acs/types';
import { store } from '../env';

export async function deleteProject(ctx: Ctx, job: Job) {
  const { projectId } = job.input as { projectId: string };
  const s = store();
  const result = await deleteProjectEverywhere(ctx, projectId, { list: (prefix) => s.list(prefix), deleteMany: (keys) => s.deleteMany(keys) }, { selfJobId: job.id });
  return result as unknown as Record<string, unknown>;
}
