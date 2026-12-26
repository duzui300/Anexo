import { createServer } from 'node:http';

const PORT = Number(process.env.PORT ?? 11435);
const HOST = process.env.HOST ?? '127.0.0.1';

let lastRequest = null;
const lastRequestByModel = new Map();
const lastRequestByToken = new Map();

const MODELS = [
  'mock-ok',
  'mock-optimizer',
  'mock-followups',
  'mock-session-agent',
  'mock-session-agent-inspect',
  'mock-session-agent-mixed',
  'mock-401',
  'mock-429',
  'mock-slow',
  'mock-abort',
];

function json(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
  });
  res.end(JSON.stringify(body));
}

function sseHead(res) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
  });
}

function sendDelta(res, text) {
  res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: text } }] })}\n\n`);
}

function sendDone(res) {
  res.write(
    `data: ${JSON.stringify({
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      usage: { prompt_tokens: 12, completion_tokens: 24, total_tokens: 36 },
    })}\n\n`,
  );
  res.write('data: [DONE]\n\n');
  res.end();
}

function hasInspectedExcerpts(payload) {
  if (!Array.isArray(payload?.messages)) return false;
  return payload.messages.some(
    (msg) => typeof msg?.content === 'string' && msg.content.includes('### id="'),
  );
}

function textFor(model, payload) {
  switch (model) {
    case 'mock-optimizer':
      return '<enhanced>Rewrite this as a clear, detailed prompt with explicit scope and output format.</enhanced>';
    case 'mock-followups':
      return '{"items":["Tell me more","Show me an example","Go deeper"]}';
    case 'mock-session-agent':
      return [
        'I have organized your bookmark chat into a dedicated folder.',
        '',
        '<session_actions>',
        JSON.stringify([
          { type: 'create_folder', name: 'AI Organized', color: '#8b9d77' },
          {
            type: 'move_conversations',
            conversationIds: ['conv-anexo-1'],
            folderName: 'AI Organized',
          },
        ]),
        '</session_actions>',
      ].join('\n');
    case 'mock-session-agent-inspect':
      if (hasInspectedExcerpts(payload)) {
        return [
          'After inspecting the selected chat excerpts, here is the updated folder plan.',
          '',
          '<session_actions>',
          JSON.stringify([
            { type: 'create_folder', name: 'Inspected Research', color: '#5b8a72' },
            {
              type: 'move_conversations',
              conversationIds: ['conv-anexo-1'],
              folderName: 'Inspected Research',
            },
          ]),
          '</session_actions>',
        ].join('\n');
      }
      return [
        'I need to inspect these two conversations before deciding how to file them.',
        '',
        '<session_actions>',
        JSON.stringify([
          {
            type: 'inspect_conversations',
            conversationIds: ['conv-anexo-1', 'conv-anexo-2'],
            reason: 'Need excerpts to classify accurately.',
          },
        ]),
        '</session_actions>',
      ].join('\n');
    case 'mock-session-agent-mixed':
      return [
        'Here is a mixed plan with local folders, remote edits, and cleanup.',
        '',
        '<session_actions>',
        JSON.stringify([
          { type: 'create_folder', name: 'Mixed Plan Folder', color: '#6b7fa3' },
          {
            type: 'move_conversations',
            conversationIds: ['conv-anexo-1'],
            folderName: 'Mixed Plan Folder',
          },
          {
            type: 'rename_conversation',
            conversationId: 'conv-anexo-1',
            title: 'Bookmark Architecture Notes',
          },
          {
            type: 'archive_conversations',
            conversationIds: ['conv-anexo-1', 'ghost-conv-1'],
            archived: true,
          },
          {
            type: 'delete_conversations',
            conversationIds: ['conv-anexo-2', 'ghost-conv-2'],
          },
        ]),
        '</session_actions>',
      ].join('\n');
    default:
      return 'Hello from the Anexo mock provider.';
  }
}

function streamText(res, model, payload) {
  const text = textFor(model, payload);
  const chunks = text.match(/.{1,12}/gs) ?? [text];
  let i = 0;
  const timer = setInterval(() => {
    if (i >= chunks.length) {
      clearInterval(timer);
      sendDone(res);
      return;
    }
    sendDelta(res, chunks[i] ?? '');
    i += 1;
  }, 30);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${HOST}:${PORT}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
    });
    res.end();
    return;
  }

  if (req.method === 'GET' && url.pathname === '/v1/_last') {
    const token = url.searchParams.get('token');
    const model = url.searchParams.get('model');
    const record = token
      ? lastRequestByToken.get(token)
      : model
        ? lastRequestByModel.get(model)
        : lastRequest;
    json(res, 200, record ?? {});
    return;
  }

  if (req.method === 'GET' && url.pathname === '/v1/models') {
    json(res, 200, {
      object: 'list',
      data: MODELS.map((id) => ({ id, object: 'model', created: 0, owned_by: 'anexo-mock' })),
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
    let payload;
    try {
      payload = JSON.parse(await readBody(req));
    } catch {
      json(res, 400, { error: { message: 'Invalid JSON', type: 'invalid_request_error' } });
      return;
    }

    const model = String(payload?.model ?? 'mock-ok');
    const authHeader = req.headers.authorization;
    const token =
      typeof authHeader === 'string' ? authHeader.replace(/^Bearer\s+/i, '').trim() : '';
    const record = {
      model,
      stream: payload?.stream === true,
      reasoning_effort: payload?.reasoning_effort ?? null,
      thinking: payload?.thinking ?? null,
      max_tokens: payload?.max_tokens ?? null,
      temperature: payload?.temperature ?? null,
      messageCount: Array.isArray(payload?.messages) ? payload.messages.length : 0,
      firstRole: payload?.messages?.[0]?.role ?? null,
      hasAuth: Boolean(authHeader),
      hasInspectedExcerpts: hasInspectedExcerpts(payload),
    };
    lastRequest = record;
    lastRequestByModel.set(model, record);
    if (token) lastRequestByToken.set(token, record);

    if (model === 'mock-401') {
      json(res, 401, { error: { message: 'Invalid API key', type: 'authentication_error' } });
      return;
    }
    if (model === 'mock-429') {
      json(res, 429, { error: { message: 'Rate limit reached', type: 'rate_limit_error' } });
      return;
    }
    if (model === 'mock-abort') {
      sseHead(res);
      sendDelta(res, 'This stream will never finish.');
      return;
    }
    if (model === 'mock-slow') {
      await new Promise((resolve) => setTimeout(resolve, 2500));
    }

    if (payload?.stream === true) {
      sseHead(res);
      streamText(res, model, payload);
      return;
    }

    json(res, 200, {
      id: 'chatcmpl-anexo-mock',
      object: 'chat.completion',
      created: 0,
      model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: textFor(model, payload) },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 12, completion_tokens: 24, total_tokens: 36 },
    });
    return;
  }

  json(res, 404, { error: { message: 'Not found', type: 'invalid_request_error' } });
});

server.listen(PORT, HOST, () => {
  console.log(`Anexo mock OpenAI-compatible server: http://${HOST}:${PORT}/v1`);
});
