(() => {
  'use strict';

  function sample(id, legacyName, chemistry, ratedAh, voltage, cycles, temperature = 25) {
    return {
      id, legacyName, name: chemistry + ' ' + ratedAh + 'Ah 电芯',
      params: { chemistry, ratedAh, voltage, cycles, temperature, threshold: 80 },
    };
  }

  const clusters = [
    { id: 'cluster-1', name: '1号储能电池簇（台架验证）', packs: [
      { id: 'pack-1', name: '1号电池包（A组）', cells: [
        { id: 'B0005', name: 'NASA 试验电芯 (B0005)' },
        sample('bench-a-2', '2号示例电芯', 'LFP', 2, 3.32, 150),
        sample('bench-a-3', '3号示例电芯', 'LFP', 2, 3.34, 210),
      ] },
      { id: 'pack-2', name: '2号电池包（B组）', cells: [
        { id: 'CS2_38', name: 'CALCE 试验电芯 (CS2_38)' },
        sample('bench-b-2', '2号示例电芯', 'NMC', 1.1, 3.77, 60),
        sample('bench-b-3', '3号示例电芯', 'NMC', 1.1, 3.82, 120),
      ] },
    ] },
    { id: 'cluster-2', name: '2号储能电池簇（磷酸铁锂）', packs: [
      { id: 'pack-1', name: '1号电池包（A组）', cells: [
        sample('preset-3', '1号磷酸铁锂电芯', 'LFP', 280, 3.34, 280),
        sample('lfp-a-2', '2号磷酸铁锂电芯', 'LFP', 280, 3.33, 330),
        sample('lfp-a-3', '3号磷酸铁锂电芯', 'LFP', 280, 3.35, 380),
      ] },
      { id: 'pack-2', name: '2号电池包（B组）', cells: [
        sample('preset-5', '1号磷酸铁锂电芯', 'LFP', 200, 3.27, 1400, 29),
        sample('lfp-b-2', '2号磷酸铁锂电芯', 'LFP', 200, 3.29, 1250, 28),
        sample('lfp-b-3', '3号磷酸铁锂电芯', 'LFP', 200, 3.30, 1050, 28),
      ] },
    ] },
    { id: 'cluster-3', name: '3号储能电池簇（三元锂）', packs: [
      { id: 'pack-1', name: '1号电池包（A组）', cells: [
        sample('preset-4', '1号三元锂电芯', 'NMC', 100, 3.90, 500, 32),
        sample('nmc-a-2', '2号三元锂电芯', 'NMC', 100, 3.87, 400, 30),
        sample('nmc-a-3', '3号三元锂电芯', 'NMC', 100, 3.88, 370, 29),
      ] },
      { id: 'pack-2', name: '2号电池包（B组）', cells: [
        sample('preset-6', '1号三元锂电芯', 'NMC', 90, 3.54, 1450, 36),
        sample('nmc-b-2', '2号三元锂电芯', 'NMC', 90, 3.62, 780, 32),
        sample('nmc-b-3', '3号三元锂电芯', 'NMC', 90, 3.66, 750, 30),
      ] },
    ] },
  ];

  const clusterArt = { 'cluster-1': 'bench', 'cluster-2': 'lfp', 'cluster-3': 'nmc' };
  const severity = { normal: 0, watch: 1, warning: 2 };

  function cellCode(cluster, pack, sequence) {
    return 'C' + cluster.id.slice('cluster-'.length) + '-P' + pack.id.slice('pack-'.length) +
      '-' + String(sequence).padStart(2, '0');
  }

  function aggregate(children) {
    const average = field => {
      const values = children.map(child => child[field]).filter(Number.isFinite);
      return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    };
    const remaining = children.map(child => child.retired ? 0 : child.remaining).filter(Number.isFinite);
    const state = children.reduce((worst, child) => severity[child.state] > severity[worst] ? child.state : worst, 'normal');
    const warningCount = children.reduce((sum, child) => sum + (child.warningCount ?? Number(child.state === 'warning')), 0);
    return {
      soc: average('soc'), soh: average('soh'), remaining: remaining.length ? Math.min(...remaining) : null,
      state, warningCount, retired: children.some(child => child.retired),
      cellCount: children.reduce((sum, child) => sum + (child.cellCount ?? 1), 0),
    };
  }

  function extremes(entries) {
    const result = { soc: null, soh: null, temperature: null };
    for (const entry of entries) {
      if (Number.isFinite(entry?.soc) && (result.soc === null || entry.soc < result.soc.soc)) {
        result.soc = entry;
      }
      if (Number.isFinite(entry?.soh) && (result.soh === null || entry.soh < result.soh.soh)) {
        result.soh = entry;
      }
      if (Number.isFinite(entry?.temperature) && (result.temperature === null || entry.temperature > result.temperature.temperature)) {
        result.temperature = entry;
      }
    }
    return result;
  }

  function diagnose({ state, soc, soh, threshold, temperature, retired, remaining }) {
    const findings = [];
    const advice = [];

    if (Number.isFinite(soh) && Number.isFinite(threshold) && soh <= threshold) {
      findings.push('健康度已到或低于退役阈值');
      advice.push('建议复核健康度与阈值设置，并安排检查');
    } else if (retired || remaining === 0) {
      findings.push('预计可用寿命已用尽');
      advice.push('建议复核寿命估算，并安排检查');
    } else if (state === 'watch') {
      findings.push('健康度已下降，容量偏低');
      advice.push('建议关注后续充放电的容量变化');
    }

    if (Number.isFinite(soc) && soc < 20) {
      findings.push('电量偏低');
      advice.push('建议复核电量估算，关注电量变化');
    }
    if (Number.isFinite(temperature) && temperature > 33) {
      findings.push('平均工作温度偏高');
      advice.push('建议复核静态参数中填写的平均工作温度，关注温度变化');
    }

    const stateReason = state === 'warning' ? '状态预警' : state === 'watch' ? '状态需关注' : '暂无异常提示';
    const reason = findings.length ? findings.join('，且') : stateReason;
    if (!advice.length) {
      advice.push(state === 'warning' || state === 'watch'
        ? '建议复核状态判定所用的数据和参数'
        : '建议继续关注电量和健康度变化');
    }
    return { reason, advice: `${advice.join('。')}。` };
  }

  window.BatteryHierarchy = { clusters, clusterArt, cellCode, aggregate, extremes, diagnose };
})();
