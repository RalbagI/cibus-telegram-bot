const methods = new Set(['getMe', 'getWebhookInfo', 'getUpdates', 'sendMessage']);
export class Telegram {
  constructor(token, request = fetch) {
    if (!/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(token)) throw Error('Invalid Telegram token');
    this.url = 'https://api.telegram.org/bot' + token + '/';
    this.request = request;
  }
  async call(method, data = {}, timeout = 12000, cancel) {
    if (!methods.has(method)) throw Error('Unsupported Telegram operation');
    try {
      const deadline = AbortSignal.timeout(timeout);
      const signal = cancel ? AbortSignal.any([deadline, cancel]) : deadline;
      const r = await this.request(this.url + method, {
        method: 'POST', redirect: 'error', signal,
        headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)
      });
      const body = await r.json();
      if (!r.ok || body.ok !== true) throw Error();
      return body.result;
    } catch { throw Error('Telegram request failed'); }
  }
  send(chat, text) { return this.call('sendMessage', {chat_id: chat, text}); }
  updates(offset, cancel) { return this.call('getUpdates', {offset, timeout: 25, limit: 25, allowed_updates: ['message']}, 32000, cancel); }
}
