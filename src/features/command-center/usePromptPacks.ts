import { useMemo, useState } from 'react';
import type { DbCommand } from '@/data/commands';
import type { InstalledPack, Prompt } from '@/data/schema';
import { newId } from '@/domain/id';
import { isDefaultPackPrompt, packSource, type PromptPack } from '@/domain/prompt-packs';
import { dispatchAndCommit } from '@/stores/actions';

export interface UsePromptPacksOptions {
  installedPacks: Record<string, InstalledPack>;
  prompts: Record<string, Prompt>;
  onError: (message: string | null) => void;
  onPromptsRemoved: (promptIds: readonly string[]) => void;
}

export function usePromptPacks({
  installedPacks,
  prompts,
  onError,
  onPromptsRemoved,
}: UsePromptPacksOptions) {
  const [busyPackSlug, setBusyPackSlug] = useState<string | null>(null);

  const installedBySlug = useMemo(() => {
    const map = new Map<string, InstalledPack>();
    for (const pack of Object.values(installedPacks)) {
      map.set(pack.slug, pack);
    }
    return map;
  }, [installedPacks]);

  const installPack = async (pack: PromptPack) => {
    if (installedBySlug.has(pack.slug) || busyPackSlug) return;
    try {
      onError(null);
      setBusyPackSlug(pack.slug);
      const now = Date.now();
      const source = packSource(pack.slug);
      const commands: DbCommand[] = [
        {
          kind: 'pack/install',
          pack: {
            id: `pack_${pack.slug}`,
            name: pack.name,
            slug: pack.slug,
            version: pack.version,
            installedAt: now,
          },
        },
        ...pack.prompts.map((item): DbCommand => ({
          kind: 'prompt/add',
          prompt: {
            id: newId('prompt'),
            label: item.label,
            content: item.content,
            source,
            sourceMessageId: null,
            createdAt: now,
            updatedAt: now,
          },
        })),
      ];
      await dispatchAndCommit({ kind: 'batch', commands });
    } catch (installError) {
      onError(installError instanceof Error ? installError.message : String(installError));
    } finally {
      setBusyPackSlug(null);
    }
  };

  const removePack = async (pack: PromptPack) => {
    const installed = installedBySlug.get(pack.slug);
    if (!installed || busyPackSlug) return;
    try {
      onError(null);
      setBusyPackSlug(pack.slug);
      const source = packSource(pack.slug);
      const packPrompts = Object.values(prompts).filter((prompt) => prompt.source === source);
      const removablePromptIds: string[] = [];
      const detachCommands: DbCommand[] = [];
      for (const prompt of packPrompts) {
        if (isDefaultPackPrompt(pack, prompt)) {
          removablePromptIds.push(prompt.id);
        } else {
          detachCommands.push({
            kind: 'prompt/update',
            id: prompt.id,
            patch: { source: 'manual' },
          });
        }
      }
      const commands: DbCommand[] = [
        { kind: 'pack/remove', id: installed.id },
        ...detachCommands,
        ...removablePromptIds.map((id): DbCommand => ({ kind: 'prompt/remove', id })),
      ];
      await dispatchAndCommit({ kind: 'batch', commands });
      onPromptsRemoved(removablePromptIds);
    } catch (removeError) {
      onError(removeError instanceof Error ? removeError.message : String(removeError));
    } finally {
      setBusyPackSlug(null);
    }
  };

  return {
    installedBySlug,
    busyPackSlug,
    installPack,
    removePack,
  };
}
