import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

export function callCli(argv, input, timeout = 15000) {
  const proc = spawnSync('lceda-pro', argv, { input, timeout, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (proc.error) throw new Error(`${proc.error.message}；若已发出操作，先回读，不自动重试。`);
  let response;
  try { response = JSON.parse(proc.stdout.trim()); }
  catch { throw new Error(`CLI 返回无效：${(proc.stderr || proc.stdout).slice(0,500)}`); }
  if (proc.status !== 0 || response?.ok !== true) {
    throw new Error(`CLI 失败：${JSON.stringify(response?.error ?? response).slice(0,1000)}；超时后操作可能仍在执行，不自动重试。`);
  }
  return response.value;
}

export function native(args, call = callCli) {
  const sessions = call(['session','list']);
  if (!Array.isArray(sessions)) throw new Error('无法识别 CLI 会话列表');
  const windows = sessions.filter(s => s.status === 'alive' && s.sessionId != null)
    .map(s => ({ ...s, windowId: String(s.sessionId), connected: true }));
  const activeWindowId = windows.length === 1 ? windows[0].windowId : null;
  if (args.listWindows) return { windows, activeWindowId, count: windows.length };
  if (!windows.length) throw new Error('没有可用的桌面会话，请在嘉立创EDA中打开测试工程。');
  const id = args.window ?? activeWindowId;
  if (!id || !windows.some(w => w.windowId === id)) throw new Error('请用 --list-windows 核对工程，再用 --window 指定有效的会话 ID。');
  if (!args.file) throw new Error('缺少脚本文件或标准输入 -');
  const ms = args.timeout * 1000;
  if (!Number.isInteger(ms) || ms < 1 || ms > 86400000) throw new Error('无效超时秒数');
  const body = fs.readFileSync(args.file === '-' ? 0 : args.file,'utf8');
  const code = `return await (async function (eda) {\n${body}\n})(eda);`;
  const result = call(['invoke','--session',id,'--timeout',String(ms),'--code-file','-'],code,ms+5000);
  return {success:true,windowId:id,result:result ?? null};
}
