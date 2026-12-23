import { browser } from 'wxt/browser';

export async function getLocalBytesInUse(): Promise<number> {
  return browser.storage.local.getBytesInUse(null);
}
