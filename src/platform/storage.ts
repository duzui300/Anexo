import { request } from '@/platform/messaging';

export async function getLocalBytesInUse(): Promise<number> {
  return request<number>({ type: 'storage:bytesInUse' });
}
