export const PARSE_STEPS = [
  '读取回归输出',
  '识别统计软件与模型类型',
  '提取回归系数与统计信息',
  '校验数据及显著性标记',
  '生成标准学术三线表',
];

function yieldForPaint() {
  if (document.hidden) return Promise.resolve();
  return new Promise((resolve) => {
    let paintTask;
    const finish = () => {
      cancelAnimationFrame(frame);
      clearTimeout(paintTask);
      clearTimeout(fallback);
      resolve();
    };
    const frame = requestAnimationFrame(() => { paintTask = setTimeout(finish, 0); });
    const fallback = setTimeout(finish, 100);
  });
}

export async function runParseFlow(phases, hooks = {}) {
  const onStep = hooks.onStep || (() => {});
  const startedAt = performance.now();
  const results = [];
  for (let i = 0; i < phases.length; i += 1) {
    onStep(i, 'running');
    await yieldForPaint();
    try {
      results.push(await phases[i].run());
      onStep(i, 'done');
    } catch (error) {
      onStep(i, 'failed');
      return { ok: false, error, failedStepIndex: i, results, elapsedMs: performance.now() - startedAt };
    }
  }
  return { ok: true, results, elapsedMs: performance.now() - startedAt };
}

export function buildParseSummary({ terms, statistics, warnings, elapsedMs }) {
  return `解析完成 · ${terms} 个系数项 · ${statistics} 项统计信息 · ${warnings} 个提醒 · ${(elapsedMs / 1000).toFixed(2)}s`;
}
