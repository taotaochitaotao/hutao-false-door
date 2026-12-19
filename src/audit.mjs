import fs from 'node:fs';
import path from 'node:path';

// 白名单而不是好习惯：以后加事件不能顺手把答案/口令/凭据塞进来。
const ALLOWED_FIELDS = new Set([
  'tag', 'stage', 'from', 'to', 'reward', 'attempt', 'realAccess', 'version', 'host', 'port'
]);

// 只记事件与短标签；调用方不得传入口令、答案或任何真凭据。
export function createAudit(file, { now = Date.now } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return {
    file,
    write(event, fields = {}) {
      if (typeof event !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(event)) {
        throw new Error('audit: 事件名不合法');
      }
      for (const key of Object.keys(fields)) {
        if (!ALLOWED_FIELDS.has(key)) throw new Error(`audit: 不接受的字段 ${key}`);
      }
      const record = { t: new Date(now()).toISOString(), event, ...fields };
      fs.appendFileSync(file, `${JSON.stringify(record)}\n`, 'utf8');
    }
  };
}
