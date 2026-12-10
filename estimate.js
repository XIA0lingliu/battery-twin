(() => {
  'use strict';

  // 静态估算演示。CALCE 提供实测 OCV–SOC 曲线的参考方法及数据：https://calce.umd.edu/data
  // 以下是未标定的静置单体示意点（V、%），实际曲线随电芯、温度和充放电历史变化。
  const ocv = {
    LFP: [[2.8, 0], [3.13, 5], [3.22, 10], [3.27, 20], [3.30, 40],
      [3.32, 60], [3.34, 80], [3.38, 90], [3.43, 97], [3.60, 100]],
    NMC: [[3.0, 0], [3.30, 5], [3.45, 10], [3.56, 20], [3.67, 40],
      [3.77, 60], [3.91, 80], [4.04, 90], [4.15, 97], [4.20, 100]],
  };

  const chemistries = Object.freeze({
    LFP: Object.freeze({ label: '磷酸铁锂 LFP', voltage: Object.freeze([2.8, 3.6]), defaultVoltage: 3.30 }),
    NMC: Object.freeze({ label: '三元锂 NMC', voltage: Object.freeze([3.0, 4.2]), defaultVoltage: 3.70 }),
  });
  const limits = Object.freeze({
    ratedAh: Object.freeze([0.1, 100000]),
    cycles: Object.freeze([0, 100000]),
    temperature: Object.freeze([-10, 60]),
    threshold: Object.freeze([50, 95]),
  });
  const defaults = Object.freeze({
    chemistry: 'LFP', ratedAh: 280, voltage: chemistries.LFP.defaultVoltage,
    cycles: 0, temperature: 25, threshold: 80,
  });

  // Wang et al. (2011) 为使用幂律衰减及温度因子的参考：https://doi.org/10.1016/j.jpowsour.2010.11.134
  // 25 °C 到 80% 的等效循环数和幂指数均为演示设定。实际寿命随化学体系和工况变化。
  // 温度按恒定工况处理：25 °C 以上每升高 20 °C，等效循环加速倍增。低温老化机制未建模。
  const cyclesAt80 = { LFP: 3000, NMC: 1200 };
  const fadeExponent = 0.7;

  function checkNumber(name, value, [min, max]) {
    if (!Number.isFinite(value)) throw new TypeError(`${name} 必须是有限数值`);
    if (value < min || value > max) throw new RangeError(`${name} 必须在 ${min} 至 ${max} 之间`);
  }

  function cycleSeries(start, end, point, capacityAt) {
    const step = Math.max(1, Math.ceil((end - start) / 60));
    const points = new Set([start, end, point]);
    for (let cycle = Math.floor(start) + step; cycle < end; cycle += step) points.add(cycle);
    const x = [...points].sort((a, b) => a - b);
    return { x, y: x.map(capacityAt), point };
  }

  function estimate(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) throw new TypeError('参数必须是对象');
    const { chemistry, ratedAh, voltage, cycles, temperature, threshold } = params;
    if (typeof chemistry !== 'string') throw new TypeError('chemistry 必须是字符串');
    if (!Object.hasOwn(chemistries, chemistry)) throw new RangeError('chemistry 必须是 LFP 或 NMC');
    checkNumber('ratedAh', ratedAh, limits.ratedAh);
    checkNumber('voltage', voltage, chemistries[chemistry].voltage);
    checkNumber('cycles', cycles, limits.cycles);
    checkNumber('temperature', temperature, limits.temperature);
    checkNumber('threshold', threshold, limits.threshold);

    const socPoints = ocv[chemistry].slice();
    const upper = socPoints.findIndex(([v]) => v >= voltage);
    const [highV, highSoc] = socPoints[upper];
    let soc = highSoc;
    if (highV !== voltage) {
      const [lowV, lowSoc] = socPoints[upper - 1];
      soc = lowSoc + (highSoc - lowSoc) * (voltage - lowV) / (highV - lowV);
      socPoints.splice(upper, 0, [voltage, soc]);
    }

    const acceleration = 2 ** (Math.max(0, temperature - 25) / 20);
    const adjustedCyclesAt80 = cyclesAt80[chemistry] / acceleration;
    const sohAt = cycle => Math.max(0, 100 - 20 * (cycle / adjustedCyclesAt80) ** fadeExponent);
    const capacityAt = cycle => ratedAh * (sohAt(cycle) / 100);
    const soh = sohAt(cycles);
    const thresholdAh = ratedAh * (threshold / 100);
    const crossing = adjustedCyclesAt80 * ((100 - threshold) / 20) ** (1 / fadeExponent);
    let retirementCycle = Math.ceil(crossing);
    // 反解和正算的浮点舍入可能让整数交点相差一圈，以正算容量衰减曲线为准。
    if (sohAt(retirementCycle - 1) <= threshold) retirementCycle -= 1;
    else if (sohAt(retirementCycle) > threshold) retirementCycle += 1;
    const retired = soh <= threshold;
    const completedCycles = Math.floor(cycles);
    const remaining = retired ? 0 : retirementCycle - completedCycles;
    const state = retired ? 'warning' : soh <= threshold + 10 ? 'watch' : 'normal';

    return {
      soc, soh, nextAh: capacityAt(completedCycles + 1), remaining, retired, retirementCycle, thresholdAh, state, capacityAt,
      series: {
        soc: { x: socPoints.map(([v]) => v), y: socPoints.map(([, value]) => value), point: voltage },
        cap: cycleSeries(0, Math.max(completedCycles + 1, Math.floor(retirementCycle / 4)), cycles, capacityAt),
        life: retired
          ? cycleSeries(Math.max(0, cycles - 12), cycles, cycles, capacityAt)
          : cycleSeries(cycles, retirementCycle, cycles, capacityAt),
      },
    };
  }

  window.BatteryEstimator = Object.freeze({ chemistries, limits, defaults, estimate });
})();
