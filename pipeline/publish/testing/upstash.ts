/**
 * Loopback fake of the Upstash Redis REST protocol (row D14b-5 tests only): `POST` with a JSON command array, `{result}` / `{error}` answers, the five commands the publisher
 * and the reader use (`EVAL` of the real CAS script, `HMGET`, `HSET`, `HGET`, `SET`, `GET`, `INCR`), plus error/timeout injection. No network beyond 127.0.0.1.
 */
import http from 'node:http';
import { CAS_SCRIPT } from '../casScript.ts';

export interface UpstashRequest {
  readonly command: readonly string[];
  readonly headers: http.IncomingHttpHeaders;
}

export interface UpstashFake {
  readonly url: string;
  readonly requests: UpstashRequest[];
  readonly hashes: Map<string, Map<string, string>>;
  readonly strings: Map<string, string>;
  setString(key: string, value: string): void;
  setHash(key: string, fields: Record<string, string>): void;
  setScriptingUnavailable(message: string | null): void;
  /** The next `count` HTTP calls answer this status and JSON error body. */
  queueError(status: number, error: string, count?: number): void;
  /** The next `count` HTTP calls answer this status and an arbitrary JSON body (for example a non-200 `{result}`). */
  queueReply(status: number, body: unknown, count?: number): void;
  /** The next `count` HTTP calls get no answer (the adapter's timeout must fire). */
  hangNext(count?: number): void;
  close(): Promise<void>;
}

export async function startUpstashFake(options: { readonly scriptingUnavailable?: string } = {}): Promise<UpstashFake> {
  const requests: UpstashRequest[] = [];
  const hashes = new Map<string, Map<string, string>>();
  const strings = new Map<string, string>();
  let scriptingUnavailable: string | null = options.scriptingUnavailable ?? null;
  const queued: { readonly status: number; readonly body: unknown }[] = [];
  let hangs = 0;

  const hash = (key: string): Map<string, string> => {
    let found = hashes.get(key);
    if (found === undefined) {
      found = new Map();
      hashes.set(key, found);
    }
    return found;
  };

  const execute = (command: readonly string[]): { readonly status?: number; readonly result?: unknown; readonly error?: string } => {
    const name = (command[0] ?? '').toUpperCase();
    if (name === 'EVAL') {
      if (scriptingUnavailable !== null) return { status: 400, error: scriptingUnavailable };
      if (command[1] !== CAS_SCRIPT) return { error: "ERR Error compiling script (new function): user_script:1: syntax error near 'script'" };
      const pointerJson = command[4] ?? '';
      const cutUs = command[5] ?? '';
      const g = Number(command[6]);
      const current = hash('snapshot:current');
      const curCut = current.get('cut_us');
      const curG = current.get('g');
      if (curCut !== undefined) {
        const c = Number(curCut);
        const cg = Number(curG);
        const nc = Number(cutUs);
        if (c > nc || (c === nc && cg >= g)) return { result: 0 };
      }
      current.set('cut_us', cutUs);
      current.set('g', String(g));
      current.set('json', pointerJson);
      return { result: 1 };
    }
    if (name === 'HMGET') {
      const key = command[1] ?? '';
      const fields = command.slice(2);
      const found = hashes.get(key);
      return { result: fields.map((field) => found?.get(field) ?? null) };
    }
    if (name === 'HGET') {
      const found = hashes.get(command[1] ?? '');
      const value = found?.get(command[2] ?? '');
      return { result: value ?? null };
    }
    if (name === 'HSET') {
      const current = hash(command[1] ?? '');
      let added = 0;
      for (let index = 2; index + 1 < command.length; index += 2) {
        const field = command[index] as string;
        if (!current.has(field)) added += 1;
        current.set(field, command[index + 1] as string);
      }
      return { result: added };
    }
    if (name === 'SET') {
      strings.set(command[1] ?? '', command[2] ?? '');
      return { result: 'OK' };
    }
    if (name === 'GET') {
      return { result: strings.get(command[1] ?? '') ?? null };
    }
    if (name === 'INCR') {
      const key = command[1] ?? '';
      const next = Number(strings.get(key) ?? '0') + 1;
      strings.set(key, String(next));
      return { result: next };
    }
    return { error: `ERR unknown command '${command[0] ?? ''}'` };
  };

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      let command: string[] = [];
      try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'string')) throw new Error('not a command array');
        command = parsed;
      } catch {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'ERR bad request' }));
        return;
      }
      requests.push({ command, headers: req.headers });
      if (hangs > 0) {
        hangs -= 1;
        return; // never answers: the adapter timeout must abort
      }
      const forced = queued.shift();
      if (forced !== undefined) {
        res.writeHead(forced.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(forced.body));
        return;
      }
      const answer = execute(command);
      const status = answer.status ?? 200;
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answer.error !== undefined ? { error: answer.error } : { result: answer.result ?? null }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no loopback port');
  const url = `http://127.0.0.1:${address.port}`;
  return {
    url,
    requests,
    hashes,
    strings,
    setString(key, value) {
      strings.set(key, value);
    },
    setHash(key, fields) {
      const current = hash(key);
      for (const [field, value] of Object.entries(fields)) current.set(field, value);
    },
    setScriptingUnavailable(message) {
      scriptingUnavailable = message;
    },
    queueError(status, error, count = 1) {
      for (let index = 0; index < count; index += 1) queued.push({ status, body: { error } });
    },
    queueReply(status, body, count = 1) {
      for (let index = 0; index < count; index += 1) queued.push({ status, body });
    },
    hangNext(count = 1) {
      hangs += count;
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
