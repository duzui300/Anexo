import { defineContentScript } from 'wxt/utils/define-content-script';
import { boot } from '@/app/lifecycle';

const matches = ['https://chatgpt.com/*', 'https://chat.openai.com/*'];

export default defineContentScript({
  matches,
  runAt: 'document_start',
  allFrames: false,
  main(ctx) {
    void boot(ctx);
  },
});
