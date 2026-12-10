(() => {
  'use strict';

  function sample(id, legacyName, chemistry, ratedAh, voltage, cycles, temperature = 25) {
    return {
      id, legacyName, name: chemistry + ' ' + ratedAh + 'Ah 电芯',
      params: { chemistry, ratedAh, voltage, cycles, temperature, threshold: 80 },
    };
  }

  const clusters = [
    { id: 'cluster-1', name: '1号电池簇（台架基准）', packs: [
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
    { id: 'cluster-2', name: '2号电池簇（HUST LFP）', datasetId: 'hust', packs: [
      { id: 'pack-3', name: 'HUST 代表轨迹包', cells: [
        { id: 'hust-reference', name: 'HUST 代表电芯', reportTrace: 'hust' },
      ] },
      { id: 'pack-1', name: '历史配置（A组）', cells: [
        sample('preset-3', '1号磷酸铁锂电芯', 'LFP', 280, 3.34, 280),
        sample('lfp-a-2', '2号磷酸铁锂电芯', 'LFP', 280, 3.33, 330),
        sample('lfp-a-3', '3号磷酸铁锂电芯', 'LFP', 280, 3.35, 380),
      ] },
      { id: 'pack-2', name: '历史配置（B组）', cells: [
        sample('preset-5', '1号磷酸铁锂电芯', 'LFP', 200, 3.27, 1400, 29),
        sample('lfp-b-2', '2号磷酸铁锂电芯', 'LFP', 200, 3.29, 1250, 28),
        sample('lfp-b-3', '3号磷酸铁锂电芯', 'LFP', 200, 3.30, 1050, 28),
      ] },
    ] },
    { id: 'cluster-3', name: '3号电池簇（SNL LFP）', datasetId: 'snl', packs: [
      { id: 'pack-3', name: 'SNL 代表轨迹包', cells: [
        { id: 'snl-reference', name: 'SNL 代表电芯', reportTrace: 'snl' },
      ] },
      { id: 'pack-1', name: '历史配置（A组）', cells: [
        sample('preset-4', '1号三元锂电芯', 'NMC', 100, 3.90, 500, 32),
        sample('nmc-a-2', '2号三元锂电芯', 'NMC', 100, 3.87, 400, 30),
        sample('nmc-a-3', '3号三元锂电芯', 'NMC', 100, 3.88, 370, 29),
      ] },
      { id: 'pack-2', name: '历史配置（B组）', cells: [
        sample('preset-6', '1号三元锂电芯', 'NMC', 90, 3.54, 1450, 36),
        sample('nmc-b-2', '2号三元锂电芯', 'NMC', 90, 3.62, 780, 32),
        sample('nmc-b-3', '3号三元锂电芯', 'NMC', 90, 3.66, 750, 30),
      ] },
    ] },
    { id: 'cluster-4', name: '4号电池簇（UConn LFP）', datasetId: 'uconn', packs: [
      { id: 'pack-2', name: 'UConn 代表轨迹包', cells: [
        { id: 'uconn-reference', name: 'UConn 代表电芯', reportTrace: 'uconn' },
      ] },
    ] },
    { id: 'cluster-5', name: '5号电池簇（352串大簇）', reportId: 'cluster-5', reportState: 'watch', packs: [
      { id: 'pack-1', name: '1号运行子簇（BESS-A Cluster-1）', reportKey: 'cluster-4',
        legacyRoute: { clusterId: 'cluster-4', packId: 'pack-1' }, cells: [
          { id: 'bess-a-4-example', name: 'Volt1 归档电芯', reportCell: 'cluster-4' },
        ] },
      { id: 'pack-2', name: '6号关注子簇（BESS-A Cluster-6）', reportKey: 'cluster-5',
        legacyRoute: { clusterId: 'cluster-5', packId: 'pack-1' }, cells: [
          { id: 'bess-a-5-example', name: 'Volt1 归档电芯', reportCell: 'cluster-5' },
      ] },
    ] },
  ];

  const clusterArt = { 'cluster-1': 'bench', 'cluster-2': 'lfp', 'cluster-3': 'nmc',
    'cluster-4': 'lfp', 'cluster-5': 'lfp' };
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
    let minRemaining = null;
    let weakest = null;
    for (const child of children) {
      const remaining = child.retired ? 0 : child.remaining;
      if (Number.isFinite(remaining) && (minRemaining === null || remaining < minRemaining)) {
        minRemaining = remaining;
        weakest = child;
      }
    }
    const state = children.reduce((worst, child) => severity[child.state] > severity[worst] ? child.state : worst, 'normal');
    const warningCount = children.reduce((sum, child) => sum + (child.warningCount ?? Number(child.state === 'warning')), 0);
    return {
      soc: average('soc'), soh: average('soh'), remaining: minRemaining, minRemaining, weakest,
      state, warningCount, retired: children.some(child => child.retired),
      cellCount: children.reduce((sum, child) => sum + (child.cellCount ?? 1), 0),
    };
  }

  function aggregateCluster(children) {
    const weightedAverage = field => {
      let total = 0;
      let capacity = 0;
      for (const child of children) {
        const value = field === 'remaining' && child.retired ? 0 : child[field];
        if (Number.isFinite(value) && Number.isFinite(child.rated) && child.rated > 0) {
          total += value * child.rated;
          capacity += child.rated;
        }
      }
      return capacity > 0 ? total / capacity : null;
    };
    const soh = weightedAverage('soh');
    const threshold = weightedAverage('threshold') ?? 80;
    const retired = soh !== null && soh <= threshold;
    const state = retired ? 'warning' : soh !== null && soh <= threshold + 10 ? 'watch' : 'normal';
    return {
      ...aggregate(children),
      soc: weightedAverage('soc'), soh, cycles: weightedAverage('cycles'),
      remaining: weightedAverage('remaining'), state, retired,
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

  window.BatteryHierarchy = { clusters, clusterArt, cellCode, aggregate, aggregateCluster, extremes, diagnose };
})();
