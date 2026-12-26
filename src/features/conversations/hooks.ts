import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import {
  deleteConversation,
  getConversation,
  listConversationPage,
  listProjects,
  patchConversation,
  searchConversationPage,
  type ConversationPage,
  type ConversationPatch,
} from '@/chatgpt/conversations';
import { dispatchAndCommit } from '@/stores/actions';
import type { ConversationDetail, ConversationSummary, ProjectSummary } from '@/types/chatgpt';
import { conversationKeys } from './query-keys';

const PAGE_SIZE = 40;
const PROJECTS_STALE_MS = 5 * 60_000;

export function useProjects(enabled = true) {
  return useQuery<ProjectSummary[]>({
    queryKey: conversationKeys.projects,
    queryFn: async ({ signal }) => {
      try {
        return await listProjects({ signal });
      } catch (error) {
        if (signal.aborted) throw error;
        return [];
      }
    },
    enabled,
    staleTime: PROJECTS_STALE_MS,
    retry: false,
  });
}

export function useConversationIndex(enabled: boolean) {
  return useInfiniteQuery({
    queryKey: conversationKeys.index,
    queryFn: ({ pageParam, signal }) =>
      listConversationPage({ offset: pageParam, limit: PAGE_SIZE }, { signal }),
    initialPageParam: 0,
    getNextPageParam: (lastPage) => {
      if (lastPage.items.length === 0) return undefined;
      if (lastPage.total !== null) {
        const loaded = lastPage.offset + lastPage.items.length;
        return loaded < lastPage.total ? loaded : undefined;
      }
      return lastPage.items.length < lastPage.limit
        ? undefined
        : lastPage.offset + lastPage.items.length;
    },
    enabled,
  });
}

export function useConversationDetail(id: string | null, enabled = true) {
  return useQuery({
    queryKey: conversationKeys.detail(id ?? 'none'),
    queryFn: ({ signal }) => getConversation(id!, { signal }),
    enabled: Boolean(id) && enabled,
  });
}

export function useConversationSearch(query: string) {
  const trimmed = query.trim();
  return useInfiniteQuery({
    queryKey: conversationKeys.search(trimmed),
    queryFn: ({ pageParam, signal }) => searchConversationPage(trimmed, pageParam, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.cursor ?? undefined,
    enabled: trimmed.length > 0,
  });
}

export function conversationItems(
  data: InfiniteData<ConversationPage> | undefined,
): ConversationSummary[] {
  if (!data) return [];
  const seen = new Set<string>();
  const result: ConversationSummary[] = [];
  for (const page of data.pages) {
    for (const item of page.items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      result.push(item);
    }
  }
  return result;
}

function patchPages(
  data: InfiniteData<ConversationPage> | undefined,
  id: string,
  patch: ConversationPatch,
): InfiniteData<ConversationPage> | undefined {
  if (!data) return data;

  const remove = patch.isArchived === true || patch.isVisible === false;
  const found = remove && data.pages.some((page) => page.items.some((item) => item.id === id));
  return {
    ...data,
    pages: data.pages.map((page) => {
      return {
        ...page,
        items: remove
          ? page.items.filter((item) => item.id !== id)
          : page.items.map((item) =>
              item.id === id
                ? {
                    ...item,
                    ...(patch.title !== undefined ? { title: patch.title } : {}),
                    ...(patch.isStarred !== undefined ? { isStarred: patch.isStarred } : {}),
                    ...(patch.gizmoId !== undefined ? { gizmoId: patch.gizmoId } : {}),
                  }
                : item,
            ),
        total: found && page.total !== null ? Math.max(0, page.total - 1) : page.total,
      };
    }),
  };
}

function removeFromPages(
  data: InfiniteData<ConversationPage> | undefined,
  id: string,
): InfiniteData<ConversationPage> | undefined {
  if (!data) return data;
  const found = data.pages.some((page) => page.items.some((item) => item.id === id));
  return {
    ...data,
    pages: data.pages.map((page) => {
      return {
        ...page,
        items: page.items.filter((item) => item.id !== id),
        total: found && page.total !== null ? Math.max(0, page.total - 1) : page.total,
      };
    }),
  };
}

export type ConversationDeleteInput = string | { id: string; signal?: AbortSignal };

export function useConversationDelete() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (input: ConversationDeleteInput) => {
      const id = typeof input === 'string' ? input : input.id;
      const signal = typeof input === 'string' ? undefined : input.signal;
      if (signal) {
        await deleteConversation(id, { signal });
      } else {
        await deleteConversation(id);
      }
      await dispatchAndCommit({ kind: 'conversation/delete', conversationId: id });
      return id;
    },
    onSuccess: (id) => {
      client.setQueriesData<InfiniteData<ConversationPage>>(
        { queryKey: conversationKeys.index },
        (data) => removeFromPages(data, id),
      );
      client.setQueriesData<InfiniteData<ConversationPage>>(
        { queryKey: conversationKeys.searches },
        (data) => removeFromPages(data, id),
      );
      client.removeQueries({ queryKey: conversationKeys.detail(id) });
      // ChatGPT's list endpoint can lag behind a successful delete. Refetching
      // right away makes the row reappear, so let the next natural fetch reconcile.
    },
  });
}

export function useConversationPatch() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: ({
      id,
      patch,
      signal,
    }: {
      id: string;
      patch: ConversationPatch;
      signal?: AbortSignal;
    }) => (signal ? patchConversation(id, patch, { signal }) : patchConversation(id, patch)),
    onMutate: async ({ id, patch, signal }) => {
      if (signal?.aborted) return undefined;
      const detailKey = conversationKeys.detail(id);
      await Promise.all([
        client.cancelQueries({ queryKey: conversationKeys.index }),
        client.cancelQueries({ queryKey: conversationKeys.searches }),
        client.cancelQueries({ queryKey: detailKey }),
      ]);
      if (signal?.aborted) return undefined;
      const previousIndex = client.getQueriesData<InfiniteData<ConversationPage>>({
        queryKey: conversationKeys.index,
      });
      const previousSearch = client.getQueriesData<InfiniteData<ConversationPage>>({
        queryKey: conversationKeys.searches,
      });
      const previousDetail = client.getQueryData<ConversationDetail | null>(detailKey);

      client.setQueriesData<InfiniteData<ConversationPage>>(
        { queryKey: conversationKeys.index },
        (data) => patchPages(data, id, patch),
      );
      client.setQueriesData<InfiniteData<ConversationPage>>(
        { queryKey: conversationKeys.searches },
        (data) => patchPages(data, id, patch),
      );
      const nextTitle = patch.title;
      if (previousDetail && nextTitle !== undefined) {
        const updated: ConversationDetail = { ...previousDetail, title: nextTitle };
        client.setQueryData(detailKey, updated);
      }

      return { previous: [...previousIndex, ...previousSearch], detailKey, previousDetail };
    },
    onError: (_error, _variables, context) => {
      if (!context) return;
      for (const [key, data] of context.previous) client.setQueryData(key, data);
      if (context.previousDetail !== undefined) {
        client.setQueryData(context.detailKey, context.previousDetail);
      }
    },
    onSuccess: (_data, { patch }) => {
      if (patch.isArchived === false) {
        void client.invalidateQueries({ queryKey: conversationKeys.index });
        void client.invalidateQueries({ queryKey: conversationKeys.searches });
      }
      // Like delete, rename/star/archive updates are applied in place; let staleTime reconcile
      // naturally so bulk queues and AI plans avoid redundant GET refetches and list-lag flicker.
    },
  });
}
