/**
 * Deleting a project, for good: says what goes (and what stays), then asks once more. The project
 * disappears at once; its documents and files are removed in the background (deleteProject.ts).
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Trash2 } from 'lucide-react';
import type { Project } from '@acs/types';
import { api } from '../lib/api';
import { plural } from '../lib/format';
import { Button, Dialog } from '../ui';

export function DeleteProjectDialog({ project, open, onOpenChange, onDeleted }: {
  project: Pick<Project, 'id' | 'name' | 'status' | 'stats'>; open: boolean; onOpenChange: (v: boolean) => void; onDeleted?: () => void;
}) {
  const qc = useQueryClient();
  const del = useMutation({
    mutationFn: () => api.del<{ status: string }>(`/projects/${project.id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['projects'] });
      qc.removeQueries({ queryKey: ['project', project.id] });
      qc.removeQueries({ queryKey: ['cards', project.id] });
      toast.success(`Deleted “${project.name}”`);
      onOpenChange(false);
      onDeleted?.();
    },
    onError: (e) => toast.error(e.message),
  });
  const cards = project.stats?.total ?? 0;
  return (
    <Dialog open={open} onOpenChange={(v) => !del.isPending && onOpenChange(v)} title={`Delete “${project.name}”?`}
      footer={<>
        <Button onClick={() => onOpenChange(false)} disabled={del.isPending}>Cancel</Button>
        <Button variant="danger" icon={<Trash2 className="size-3.5" />} loading={del.isPending} onClick={() => del.mutate()} data-testid="confirm-delete-project">Delete project</Button>
      </>}>
      <div className="flex flex-col gap-2.5 text-[13px] leading-relaxed text-muted">
        <p>
          This deletes the project and everything in it{cards ? <>: <span className="text-ink">{plural(cards, 'card')}</span> with every version</> : null}, the
          images uploaded, generated or read from pages for it, its scans and its exports. They are removed from the studio’s database and file storage,
          and <span className="font-medium text-ink">can’t be brought back</span>.
        </p>
        <p>Images that another project still shows (a duplicate of this one) are kept for that project.</p>
        {project.status !== 'archived' ? <p>To put it out of sight without deleting anything, archive it instead.</p> : null}
      </div>
    </Dialog>
  );
}
