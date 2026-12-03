/** Minimal one-connection CDP client (browser endpoint), used for small control actions outside Playwright. */
export function openCdp(wsUrl, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const pending = new Map();
    let id = 0;
    const fail = e => {
      for (const p of pending.values()) p.reject(e);
      pending.clear();
    };
    const opener = setTimeout(() => {
      ws.close();
      reject(new Error('CDP connection timed out'));
    }, timeoutMs);
    ws.onerror = () => {
      clearTimeout(opener);
      reject(new Error('CDP connection failed'));
    };
    ws.onclose = () => fail(new Error('CDP connection closed'));
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    };
    ws.onopen = () => {
      clearTimeout(opener);
      resolve({
        send: (method, params) =>
          new Promise((res, rej) => {
            const i = ++id;
            const t = setTimeout(() => {
              pending.delete(i);
              rej(new Error(`CDP ${method} timed out`));
            }, timeoutMs);
            pending.set(i, { resolve: v => (clearTimeout(t), res(v)), reject: e => (clearTimeout(t), rej(e)) });
            ws.send(JSON.stringify({ id: i, method, params }));
          }),
        close: () => ws.close(),
      });
    };
  });
}
