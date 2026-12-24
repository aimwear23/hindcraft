// A stand-in for the model, on this computer only. It plays back scripted steps, so the real Claude Code can be
// driven through whole sessions with no account and no cost, and it keeps every request so a test can see what the
// model was actually told.
import http from 'node:http';

const textOf = (content) => (typeof content === 'string' ? content
  : (content || []).map((b) => (b.type === 'text' ? b.text : b.type === 'tool_result' ? textOf(b.content) : '')).join('\n'));

export async function startModel(script) {
  const requests = [];
  let count = 0;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      if (!/\/messages(\?|$)/.test(req.url)) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"input_tokens":1}'); return; }
      const body = JSON.parse(raw);
      requests.push({ all: raw, text: body.messages.map((m) => textOf(m.content)).join('\n'), tools: (body.tools || []).map((t) => t.name) });
      // Which scripted prompt are we answering, and how many steps of it are done?
      let done = 0, plan = null;
      for (let i = body.messages.length - 1; i >= 0 && !plan; i -= 1) {
        const m = body.messages[i];
        if (m.role === 'assistant') done += 1;
        else { // match the start of what was typed, since notes from earlier sessions may quote the same words
          const typed = (Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]).filter((b) => b.type === 'text').flatMap((b) => b.text.split('\n'));
          plan = script.find((s) => typed.some((line) => line.startsWith(s.when)));
        }
      }
      const step = (body.tools?.length && plan?.steps[done]) || { say: 'ok' };
      const id = ++count;
      const block = step.tool ? { type: 'tool_use', id: `toolu_${Date.now()}${id}`, name: step.tool, input: {} } : { type: 'text', text: '' };
      const message = { id: `msg_${id}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
      const stop = step.tool ? 'tool_use' : 'end_turn';
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ...message, content: [step.tool ? { ...block, input: step.input } : { type: 'text', text: step.say }], stop_reason: stop }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      send('message_start', { message });
      send('content_block_start', { index: 0, content_block: block });
      send('content_block_delta', { index: 0, delta: step.tool ? { type: 'input_json_delta', partial_json: JSON.stringify(step.input) } : { type: 'text_delta', text: step.say } });
      send('content_block_stop', { index: 0 });
      send('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } });
      send('message_stop', {});
      res.end();
    });
  });
  await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
  return { url: `http://127.0.0.1:${server.address().port}`, requests, stop: () => server.close() };
}
