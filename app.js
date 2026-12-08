(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const data = window.BATTERY_DATA;
  const model = window.BatteryEstimator;
  const hierarchy = window.BatteryHierarchy;
  const keys = { units: 'battery-twin-fleet-v1', theme: 'battery-twin-theme' };
  const statusNames = { normal: '状态正常', watch: '容量偏低', warning: '建议维护' };
  const viewNames = { soc: '电量变化', cap: '容量衰减趋势', life: '寿命预测轨迹' };
  const colours = {
    line: '--plot-model', charge: '--plot-charge', limit: '--plot-limit',
    actual: '--plot-actual', baseline: '--plot-baseline',
  };
  const fmt = (n, digits = 0) => Number.isFinite(n) ? n.toLocaleString('zh-CN', {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  }) : '—';
  const series = (name, x, y, color = colours.line, dashed = false) => ({ name, x, y, color, dashed });
  const seq = (n, start = 1) => Array.from({ length: n }, (_, i) => i + start);
  const percentLabel = value => Number.isFinite(value) ? fmt(value, 1) + '%' : '—';
  const rackCode = id => 'RACK-' + id.slice('cluster-'.length).padStart(2, '0');

  function status(message, tone = 'ready') {
    const element = $('runtime-status');
    element.textContent = message;
    element.hidden = !message;
    element.dataset.state = tone;
  }

  function load(key) {
    try { return window.localStorage.getItem(key); } catch { return null; }
  }

  function save(key, value) {
    try {
      window.localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function capacityLabel(snapshot) {
    return Number.isFinite(snapshot.nextAh) ? fmt(snapshot.nextAh, 2) + ' Ah' : '暂无预测';
  }

  function lifeLabel(snapshot) {
    if (snapshot.retired) return '已达建议更换阈值';
    if (Number.isFinite(snapshot.remaining)) return fmt(snapshot.remaining) + ' 次';
    return snapshot.horizon ? '超过 ' + fmt(snapshot.horizon) + ' 次' : '暂无预测';
  }

  function lifeSummary(snapshot) {
    return snapshot.retired ? '已达退役红线' : '剩余 ' + lifeLabel(snapshot);
  }

  function replayUnit(id) {
    const cell = data.cells[id];
    const run = cell.runs.independent;
    const cycle = Number(Object.keys(run.soc)[0]);
    const record = run.soc[cycle];
    const life = run.life.scores.find(row => row.origin === 30 && row.percentage === 80);
    const next = run.cap.model[cycle + 1 - run.cap.start];
    const health = cell.capacity[cycle - 1] / cell.rated * 100;
    const retired = life.status === 'prior';
    return {
      id, type: 'replay',
      cell, run, record, cycle, life,
      sample: Math.floor((record.time.length - 1) / 3),
      nextAh: next, soh: health, retired, remaining: life.model, horizon: life.horizon,
      state: retired || health <= life.percentage ? 'warning' : health <= life.percentage + 10 ? 'watch' : 'normal',
    };
  }

  function snapshot(unit) {
    if (unit.type === 'replay') return { ...unit, soc: unit.record.model[unit.sample], threshold: unit.life.percentage };
    return { ...unit.estimate, threshold: unit.params.threshold, temperature: unit.params.temperature };
  }

  function diagnosisCopy(info, unit) {
    const { reason, advice } = hierarchy.diagnose(info);
    const finding = reason.replace(/健康度已(?:列|到)或低于退役阈值/, '健康度已达到或低于退役阈值')
      .replaceAll('，且', '，');
    if (info.state === 'warning' || finding.includes('温度偏高') || finding.includes('电量偏低')) {
      const followUp = [finding.includes('电量偏低') && '电量', finding.includes('温度偏高') && '工作温度']
        .filter(Boolean);
      const action = unit.type === 'static' ? '先复核估算参数' : '先复核台架记录';
      if (info.state === 'warning') followUp.unshift('健康度');
      const guidance = followUp.length ? '，并持续关注' + followUp.join('、') + '变化' : '';
      return { reason: finding, advice: '建议' + action + guidance + '。' };
    }
    return { reason: finding, advice };
  }

  function batteryArt(kind, charge, variant) {
    const art = element('span', 'battery-art battery-art--' + kind);
    art.setAttribute('aria-hidden', 'true');
    art.style.setProperty('--charge', Math.max(0, Math.min(100, charge ?? 0)) + '%');
    if (variant) art.dataset.variant = variant;
    const body = element('span', 'battery-body');
    body.append(element('span', 'battery-level'), element('span', 'battery-grille'));
    art.append(body);
    return art;
  }

  const ledSegments = 12;

  function updateLeds(bar, charge) {
    if (!bar.childElementCount) {
      bar.append(...Array.from({ length: ledSegments }, () => document.createElement('span')));
    }
    const percent = Number.isFinite(charge) ? Math.min(100, Math.max(0, charge)) : 0;
    const lit = Math.round(percent * ledSegments / 100);
    for (const [index, segment] of Array.from(bar.children).entries()) {
      segment.classList.toggle('is-lit', index < lit);
    }
  }

  function chargeLeds(charge) {
    const bar = element('span', 'charge-led');
    bar.setAttribute('aria-hidden', 'true');
    updateLeds(bar, charge);
    return bar;
  }

  function startClock() {
    const clock = $('system-clock');
    const two = value => String(value).padStart(2, '0');
    let timer;
    function update() {
      const now = new Date();
      const date = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join('-');
      const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join(':');
      clock.dateTime = date + 'T' + time;
      clock.textContent = date + ' ' + time;
    }
    function resume() {
      window.clearInterval(timer);
      update();
      timer = window.setInterval(update, 1000);
    }
    window.addEventListener('pageshow', resume);
    window.addEventListener('pagehide', () => window.clearInterval(timer));
    resume();
  }

  function drawCard(unit, info) {
    const button = element('button', 'fleet-card');
    button.type = 'button';
    button.dataset.battery = unit.id;
    button.dataset.state = info.state;
    const header = element('div', 'fleet-top');
    header.append(element('span', 'fleet-index', '电量'),
      element('span', 'fleet-badge', statusNames[info.state]));
    const body = element('div', 'fleet-main');
    body.append(batteryArt('cell', info.soc), element('strong', 'fleet-charge', fmt(info.soc, 1) + '%'));
    const source = unit.type === 'replay' ? '深度学习模型 · 台架回放' :
      '静态参数估算 · ' + unit.params.chemistry;
    button.append(header, body, chargeLeds(info.soc), element('h3', 'fleet-name', info.label), element('p', 'fleet-source', source),
      element('p', 'fleet-caption', '下次 ' + capacityLabel(info) + ' · ' + lifeSummary(info)));
    return button;
  }

  function drawGroup({ id, name }, info, caption, kind, cells) {
    const button = element('button', 'fleet-card');
    button.type = 'button';
    button.dataset.battery = id;
    button.dataset.state = info.state;
    const header = element('div', 'fleet-top');
    header.append(element('span', 'fleet-index', kind === 'cluster' ? rackCode(id) : '电量'),
      element('span', 'fleet-badge', statusNames[info.state]));
    const body = element('div', 'fleet-main');
    body.append(batteryArt(kind, info.soc, kind === 'cluster' ? hierarchy.clusterArt[id] : undefined),
      element('strong', 'fleet-charge', Number.isFinite(info.soc) ? fmt(info.soc, 1) + '%' : '—'));
    const metrics = element('div', 'fleet-metrics');
    for (const [label, value] of [['健康度', Number.isFinite(info.soh) ? fmt(info.soh, 1) + '%' : '—'],
      ['预计剩余寿命', Number.isFinite(info.remaining) ? fmt(info.remaining) + ' 次' : '暂无预测']]) {
      const entry = element('div', 'fleet-metric');
      entry.append(element('span', '', label), element('strong', '', value));
      metrics.append(entry);
    }
    const warning = info.warningCount ? ' · ' + fmt(info.warningCount) + ' 节需维护' : '';
    button.append(header, body, chargeLeds(info.soc), element('h3', 'fleet-name', name), element('p', 'fleet-source', caption + warning), metrics,
      cellMatrix(cells, kind === 'cluster' ? '簇' : '包'));
    return button;
  }

  function cellMatrix(cells, scope) {
    const matrix = element('span', 'cell-matrix');
    const counts = { normal: 0, watch: 0, warning: 0 };
    for (const { label, soc, state } of cells) {
      counts[state]++;
      const tile = element('span', 'cell-tile');
      tile.dataset.state = state;
      tile.title = label + ' · 电量 ' + fmt(soc, 1) + '% · ' + statusNames[state];
      tile.setAttribute('aria-hidden', 'true');
      matrix.append(tile);
    }
    matrix.setAttribute('role', 'img');
    matrix.setAttribute('aria-label', scope + '内电芯：' + Object.entries(counts)
      .map(([state, count]) => statusNames[state] + ' ' + count + ' 节').join('，'));
    return matrix;
  }

  function chartsFor(unit, view) {
    if (unit.type === 'replay') {
      const { cell, cycle, record, run, life } = unit;
      if (view === 'soc') return {
        title: '电量变化', note: '第 ' + cycle + ' 次放电 · 公开台架结果回放（点击图例可显隐曲线）',
        cursor: record.time[unit.sample],
        chart: { xLabel: '放电时间', xUnit: '分钟', yLabel: '剩余电量', yUnit: '%', xDigits: 2, yDigits: 1,
          yDomain: [0, 100], cursorMarker: '估计电量', series: [
            series('估计电量', record.time, record.model, colours.charge),
            series('实测真值', record.time, record.actual, colours.actual, true),
            series('对照 (' + run.metrics.soc.baseline + ')', record.time, record.baseline, colours.baseline, true),
          ] },
      };
      if (view === 'cap') {
        const cycles = seq(run.cap.model.length, run.cap.start);
        return {
          title: viewNames.cap, note: '横轴为完成放电的次数。含模型预测、实测容量与最佳对照曲线（点击图例可显隐）。',
          cursor: run.cap.model[cycle + 1 - run.cap.start] == null ? null : cycle + 1,
          chart: { xLabel: '循环次数', xUnit: '次', yLabel: '可用容量', yUnit: 'Ah', xDigits: 0, yDigits: 3,
            cursorMarker: '预测容量', series: [
              series('预测容量', cycles, run.cap.model),
              series('实测容量', cycles, run.cap.actual, colours.actual, true),
              series('对照 (' + run.metrics.cap.baseline + ')', cycles, run.cap.baseline, colours.baseline, true),
            ] },
        };
      }
      const limit = Math.min(life.horizon, life.model == null ? life.horizon : life.model + Math.max(12, Math.ceil(life.model * .12)));
      const originRun = run.life.origins[life.origin];
      const forecast = originRun.model.slice(0, limit);
      const y = [cell.capacity[life.origin - 1], ...forecast];
      const x = seq(y.length, life.origin);
      const baseY = [cell.capacity[life.origin - 1], ...originRun.baseline.slice(0, limit)];
      const actualY = cell.capacity.slice(life.origin - 1, life.origin - 1 + x.length);
      const actualX = seq(actualY.length, life.origin);
      return {
        title: viewNames.life,
        note: '从第 ' + life.origin + ' 次开始外推，退役红线为额定容量的 ' + life.percentage + '%（点击图例可显隐曲线）。',
        chart: { xLabel: '循环次数', xUnit: '次', yLabel: '可用容量', yUnit: 'Ah', xDigits: 0, yDigits: 3,
          series: [
            series('预测轨迹', x, y),
            series('实测容量', actualX, actualY, colours.actual, true),
            series('对照 (' + run.metrics.life.baseline + ')', x, baseY, colours.baseline, true),
            redline(x, life.threshold),
          ],
          annotations: retirementNote(unit.retired || life.model == null ? null : life.origin + life.model, life.threshold) },
      };
    }

    const result = unit.estimate;
    const line = result.series[view];
    const chart = { series: [], xLabel: view === 'soc' ? '静置单体电压' : '循环次数', xUnit: view === 'soc' ? 'V' : '次',
      yLabel: view === 'soc' ? '估计电量' : '可用容量', yUnit: view === 'soc' ? '%' : 'Ah',
      xDigits: view === 'soc' ? 3 : 0, yDigits: view === 'soc' ? 1 : 2 };
    const title = view === 'soc' ? '电量与静置电压' : viewNames[view];
    let note = view === 'soc' ? '曲线表示不同静置单体电压对应的估计电量。' :
      '根据已用循环和平均工作温度估算容量变化。';
    const name = view === 'soc' ? '估计电量' : view === 'cap' ? '估算容量' : '预测轨迹';
    chart.series.push(series(name, line.x, line.y, view === 'soc' ? colours.charge : colours.line));
    chart.cursorMarker = name;
    if (view === 'soc') chart.yDomain = [0, 100];
    if (view === 'life') {
      chart.series.push(redline(line.x, result.thresholdAh));
      chart.annotations = retirementNote(result.retired ? null : result.retirementCycle, result.thresholdAh);
      const limit = '退役红线为额定容量的 ' + fmt(unit.params.threshold, unit.params.threshold % 1 ? 1 : 0) + '%。';
      note = (result.retired ? '当前已达红线，图中为最近一段的容量估算。' : '按当前参数向后估算。') + limit;
    }
    return { title, note, chart, cursor: line.point };
  }

  function redline(x, limit, label = '退役容量红线') {
    return series(label, x, x.map(() => limit), colours.limit, true);
  }

  function stationCapacity(devices) {
    const tracks = [];
    let first = -Infinity;
    let last = Infinity;
    for (const unit of devices) {
      const archive = unit.type === 'replay' ? unit.run.cap : null;
      const line = archive ? { x: seq(archive.model.length, archive.start), y: archive.model } : unit.estimate.series.cap;
      const rated = archive ? unit.cell.rated : unit.params.ratedAh;
      if (!Number.isFinite(rated) || rated <= 0 || !line.x.length) return null;
      first = Math.max(first, Math.ceil(line.x[0]));
      last = Math.min(last, Math.floor(line.x.at(-1)));
      tracks.push({ ...line, rated, archive, index: 0 });
    }
    if (!tracks.length || last <= first) return null;

    const averages = [];
    let start = 0;
    let bestStart = 0;
    let bestLength = 0;
    for (let cycle = first; cycle <= last; cycle++) {
      let sum = 0;
      for (const track of tracks) {
        const { x, y, rated, archive } = track;
        let value;
        if (archive) {
          value = y[cycle - archive.start];
        } else {
          while (x[track.index + 1] <= cycle) track.index++;
          const i = track.index;
          if (x[i] === cycle) value = y[i];
          else if (x[i] < cycle && cycle < x[i + 1] && Number.isFinite(y[i]) && Number.isFinite(y[i + 1])) {
            value = y[i] + (y[i + 1] - y[i]) * (cycle - x[i]) / (x[i + 1] - x[i]);
          }
        }
        if (!Number.isFinite(value)) {
          sum = NaN;
          break;
        }
        sum += value / rated * 100;
      }
      averages.push(sum / tracks.length);
      if (!Number.isFinite(sum)) {
        start = averages.length;
      } else if (averages.length - start > bestLength) {
        bestStart = start;
        bestLength = averages.length - start;
      }
    }

    // Keep the longest uninterrupted interval shared by the same cells.
    if (bestLength < 2) return null;
    return { x: seq(bestLength, first + bestStart), y: averages.slice(bestStart, bestStart + bestLength) };
  }

  function retirementNote(cycle, limit) {
    if (!Number.isFinite(cycle)) return [];
    return [{ type: 'point', x: cycle, y: limit, label: '预计第 ' + fmt(cycle) + ' 次到达', color: colours.limit, placement: 'above' }];
  }

  function start() {
    if (data?.schemaVersion !== 1 || typeof model?.estimate !== 'function' || typeof window.BatteryChart !== 'function' ||
        !hierarchy?.clusters || !hierarchy.clusterArt || typeof hierarchy.cellCode !== 'function' ||
        typeof hierarchy.extremes !== 'function' || typeof hierarchy.diagnose !== 'function' ||
        !data.cells?.B0005 || !data.cells?.CS2_38) {
      throw new Error('交付文件缺失或数据版本不兼容。请完整解压后重新打开 index.html。');
    }

    const devices = new Map([['B0005', replayUnit('B0005')], ['CS2_38', replayUnit('CS2_38')]]);
    const clusters = hierarchy.clusters;
    const parents = new Map();
    const legacyNames = new Map();
    const issued = new Map();
    const packKey = (cluster, pack) => cluster.id + '/' + pack.id;
    const validSequence = value => Number.isSafeInteger(value) && value > 0 && value < Number.MAX_SAFE_INTEGER;

    function locateCell(id, cluster, pack, preferred) {
      const key = packKey(cluster, pack);
      const last = issued.get(key) ?? 0;
      const sequence = validSequence(preferred) && preferred > last ? preferred : last + 1;
      issued.set(key, sequence);
      parents.set(id, { cluster, pack, sequence });
    }

    function cellLabel(unit) {
      const { cluster, pack, sequence } = parents.get(unit.id);
      return hierarchy.cellCode(cluster, pack, sequence) + ' · ' + unit.name;
    }

    function staticUnit(id, parameters, added) {
      const name = typeof parameters.name === 'string' ? parameters.name.trim() : '';
      if (!name || name.length > 36) throw new RangeError('请输入 1–36 个字符的电池名称。');
      const params = { name, chemistry: parameters.chemistry };
      for (const field of ['ratedAh', 'voltage', 'cycles', 'temperature', 'threshold']) params[field] = parameters[field];
      return { id, name, type: 'static', added, params, estimate: model.estimate(params) };
    }
    for (const cluster of clusters) {
      for (const pack of cluster.packs) {
        for (const cell of pack.cells) {
          locateCell(cell.id, cluster, pack);
          if (cell.legacyName) legacyNames.set(cell.id, cell.legacyName);
          if (cell.params) devices.set(cell.id, staticUnit(cell.id, { ...cell.params, name: cell.name }, false));
          else devices.get(cell.id).name = cell.name;
        }
      }
    }

    let inventory;
    try {
      inventory = JSON.parse(load(keys.units));
    } catch { /* start with the presets */ }
    const existing = Array.isArray(inventory) ? inventory : Array.isArray(inventory?.units) ? inventory.units : [];
    const sortSequence = item => validSequence(item?.sequence) ? item.sequence : Number.MAX_SAFE_INTEGER;
    existing.sort((left, right) => sortSequence(left) - sortSequence(right));
    for (const saved of existing) {
      const id = saved?.id;
      const preset = devices.get(id);
      const builtin = preset?.type === 'static' && !preset.added;
      if (!builtin && (preset || typeof id !== 'string' || !/^user-[a-z0-9-]+$/.test(id))) continue;
      try {
        const params = saved.params;
        const name = builtin && params?.name === legacyNames.get(id) ? preset.name : params?.name;
        const unit = staticUnit(id, { ...params, name }, !builtin);
        if (!builtin) {
          const cluster = clusters.find(item => item.id === saved.cluster) ?? clusters[unit.params.chemistry === 'NMC' ? 2 : 1];
          const pack = cluster.packs.find(item => item.id === saved.pack) ?? cluster.packs[0];
          locateCell(id, cluster, pack, saved.sequence);
        }
        devices.set(id, unit);
      } catch { /* retain valid devices */ }
    }
    for (const [key, sequence] of issued) {
      const saved = inventory?.issued?.[key];
      if (validSequence(saved) && saved > sequence) issued.set(key, saved);
    }

    const chart = new window.BatteryChart($('main-chart'), $('chart-tooltip'), $('chart-legend'));
    const grid = $('fleet-grid');
    const filters = new Map();
    const filterButtons = [...$('fleet-filter').querySelectorAll('button')];
    const trendButtons = [...$('trend-scope').querySelectorAll('button')];
    const edit = $('edit-form');
    const add = $('add-form');
    const dialog = $('add-dialog');
    const time = $('time-range');
    const timeButton = $('time-play');
    const viewButtons = [...document.querySelectorAll('button[data-view]')];
    let route = { cluster: null, pack: null, id: null, view: 'soc' };
    let trendScope = 'all';
    let stationChart;
    let renderedHash;
    let playback = null;
    let nextId = 0;

    function setTheme(theme) {
      const grid = theme !== 'light';
      document.documentElement.dataset.theme = grid ? 'grid' : 'light';
      $('theme-label').textContent = grid ? '切至浅色' : '切至深蓝';
      $('theme-toggle').setAttribute('aria-pressed', String(grid));
      if (route.id) chart.refresh();
      else if (!route.cluster) stationChart?.refresh();
    }
    setTheme(load(keys.theme));
    $('theme-toggle').addEventListener('click', () => {
      const theme = document.documentElement.dataset.theme === 'grid' ? 'light' : 'grid';
      setTheme(theme);
      save(keys.theme, theme);
    });

    function persist() {
      const units = [...devices.values()].filter(unit => unit.type === 'static').map(unit => {
        const { cluster, pack, sequence } = parents.get(unit.id);
        return { id: unit.id, params: unit.params, cluster: cluster.id, pack: pack.id, sequence };
      });
      if (!save(keys.units, JSON.stringify({ units, issued: Object.fromEntries(issued) }))) {
        status('当前浏览器无法保存录入信息，此次打开期间仍可使用。', 'warning');
      } else {
        status('');
      }
    }

    function filterKey() {
      return [route.cluster?.id, route.pack?.id].join('/');
    }

    function renderAlerts(cells) {
      const list = $('alert-list');
      const alerts = cells
        .filter(info => info.state !== 'normal')
        .sort((a, b) => Number(b.state === 'warning') - Number(a.state === 'warning'));
      if (!alerts.length) {
        list.replaceChildren(element('p', 'alerts-clear', '当前数据下，全站电芯运行状态良好'));
        return;
      }
      list.replaceChildren(...alerts.map(info => {
        const link = element('button', 'alert-link');
        link.type = 'button';
        link.dataset.state = info.state;
        link.title = [info.cluster.name, info.pack.name, info.label].join(' › ');
        const dot = element('span', 'state-dot');
        dot.setAttribute('aria-hidden', 'true');
        const copy = element('span', 'alert-copy');
        const code = hierarchy.cellCode(info.cluster, info.pack, info.sequence);
        copy.append(element('span', 'alert-path', [rackCode(info.cluster.id), info.pack.name.split('（')[0], code].join(' › ')),
          element('span', 'alert-reason', diagnosisCopy(info, info.unit).reason));
        link.append(dot, copy, element('span', 'alert-locate', '定位 →'));
        link.addEventListener('click', () => navigate({ cluster: info.cluster, pack: info.pack, id: info.unit.id }));
        return link;
      }));
    }

    function renderExtremes(cells, showPack) {
      const values = hierarchy.extremes(cells);
      const extreme = (label, field, unit, digits) => {
        const item = values[field];
        const group = element('div', '');
        group.append(element('dt', '', label));
        const reading = element('dd', '');
        reading.append(element('strong', '', item ? fmt(item[field], digits) + unit : '暂无记录'));
        if (item) reading.append(element('span', '', showPack ? item.pack.name + ' › ' + item.label : item.label));
        group.append(reading);
        return group;
      };
      $('fleet-extremes').replaceChildren(extreme('最低电量', 'soc', '%', 1), extreme('最低健康度', 'soh', '%', 1),
        extreme('最高温度（已录入均温）', 'temperature', ' °C', 1));
    }

    function renderStation(groups, cells, soc, soh) {
      $('station-gauge').style.setProperty('--gauge', (Number.isFinite(soc) ? Math.min(100, Math.max(0, soc)) : 0) + '%');
      updateLeds($('station-health-led'), soh);

      $('thermal-grid').replaceChildren(...groups.map(({ item, packs }) => {
        const group = element('div', 'thermal-group');
        const tiles = element('div', 'thermal-cells');
        for (const { cluster, pack, sequence, unit, temperature } of packs.flatMap(entry => entry.cells)) {
          const missing = !Number.isFinite(temperature);
          const reading = missing ? '无数据' : fmt(temperature, 1) + ' °C';
          const tile = element('button', 'thermal-cell', reading);
          tile.type = 'button';
          tile.title = hierarchy.cellCode(cluster, pack, sequence) + ' · 平均工作温度 ' + reading;
          tile.setAttribute('aria-label', tile.title);
          if (missing) tile.dataset.missing = 'true';
          else {
            const heat = Math.min(1, Math.max(0, (temperature - 20) / 20));
            tile.style.setProperty('--heat-color', 'hsl(' + (195 - 185 * heat) + ' 85% 55%)');
          }
          tile.addEventListener('click', () => navigate({ cluster, pack, id: unit.id }));
          tiles.append(tile);
        }
        group.append(element('span', 'thermal-rack', rackCode(item.id)), tiles);
        return group;
      }));

      const ranked = cells.filter(info => Number.isFinite(info.soh)).sort((a, b) => a.soh - b.soh);
      $('station-top-body').replaceChildren(...ranked.slice(0, 5).map(info => {
        const row = element('tr', '');
        const state = element('td', '', statusNames[info.state]);
        row.dataset.state = info.state;
        state.dataset.state = info.state;
        row.append(element('td', '', hierarchy.cellCode(info.cluster, info.pack, info.sequence)),
          element('td', '', percentLabel(info.soh)), element('td', '', percentLabel(info.soc)),
          state);
        return row;
      }));

      const ranges = ['<80%', '80–<85%', '85–<90%', '90–95%', '>95%'];
      const counts = ranges.map(() => 0);
      for (const { soh } of ranked) {
        counts[soh < 80 ? 0 : soh < 85 ? 1 : soh < 90 ? 2 : soh <= 95 ? 3 : 4]++;
      }
      const maximum = Math.max(1, ...counts);
      $('health-distribution').replaceChildren(...ranges.map((range, index) => {
        const bin = element('div', 'health-bin');
        bin.style.setProperty('--bar-height', counts[index] / maximum * 100 + '%');
        bin.append(element('span', 'health-bar'), element('span', 'health-count', fmt(counts[index])),
          element('span', 'health-range', range));
        return bin;
      }));
    }

    function renderStationTrend() {
      stationChart ??= new window.BatteryChart($('station-chart'), $('station-chart-tooltip'), $('station-chart-legend'));
      for (const button of trendButtons) button.setAttribute('aria-pressed', String(button.dataset.trendScope === trendScope));
      const pool = trendScope === 'replay'
        ? [...devices.values()].filter(unit => unit.type === 'replay')
        : [...devices.values()];
      const trend = stationCapacity(pool);
      const basis = trendScope === 'replay'
        ? '仅台架实测回放电芯（CNN-LSTM 模型）额定容量占比均值'
        : '各电芯容量除以自身额定容量后等权平均';
      const lineName = trendScope === 'replay' ? '台架电芯平均容量' : '全站平均容量';
      if (!trend) {
        stationChart.setData(null);
        $('station-trend-note').textContent = '暂无可绘制的共同有效循环区间（至少需要连续两次循环） · ' +
          basis + ' · 纳入 0 节电芯';
        return;
      }
      const { x, y } = trend;
      stationChart.setData({ presentation: true, xLabel: '循环次数', xUnit: '次', yLabel: '额定容量占比', yUnit: '%',
        xDigits: 0, yDigits: 1, series: [series(lineName, x, y), redline(x, 80, '80% 退役红线')] });
      $('station-trend-note').textContent = '共同区间 第 ' + fmt(x[0]) + '–' + fmt(x.at(-1)) + ' 次循环 · ' +
        basis + ' · 纳入 ' + fmt(pool.length) + ' 节电芯';
    }

    function renderFleet() {
      const counts = { normal: 0, watch: 0, warning: 0 };
      const { cluster, pack } = route;
      const title = pack?.name ?? cluster?.name ?? '电池簇总览';
      const level = pack ? '电芯' : cluster ? '电池包' : '簇';
      const entries = new Map();
      for (const unit of devices.values()) {
        const parent = parents.get(unit.id);
        if (!entries.has(parent.pack)) entries.set(parent.pack, []);
        entries.get(parent.pack).push({ ...snapshot(unit), ...parent, label: cellLabel(unit), unit });
      }
      const groups = (cluster ? [cluster] : clusters).map(item => {
        const packs = item.packs.filter(entry => !pack || entry === pack).map(entry => {
          const cells = entries.get(entry) ?? [];
          return { entry, cells, info: hierarchy.aggregate(cells) };
        });
        return { item, packs, info: hierarchy.aggregate(packs.map(entry => entry.info)) };
      });
      const selected = groups[0];
      let cards;
      if (pack) {
        cards = selected.packs[0].cells.map(info => drawCard(info.unit, info));
      } else if (cluster) {
        cards = selected.packs.map(({ entry, info, cells }) => drawGroup(entry, info, '含 ' + fmt(info.cellCount) + ' 节电芯', 'pack', cells));
      } else {
        cards = groups.map(({ item, packs, info }) => drawGroup(item, info,
          '含 ' + fmt(packs.length) + ' 个电池包 · ' + fmt(info.cellCount) + ' 节电芯', 'cluster',
          packs.flatMap(entry => entry.cells)));
      }
      $('fleet-title').textContent = title;
      $('fleet-total-label').textContent = level + '总数';
      $('add-battery').hidden = !pack;
      $('fleet-alerts').hidden = Boolean(cluster);
      $('fleet-shortfall').hidden = !cluster;
      if (cluster) renderExtremes(selected.packs.flatMap(entry => entry.cells), !pack);
      else {
        const cells = groups.flatMap(({ packs }) => packs.flatMap(({ cells }) => cells));
        const { soc, soh, cellCount } = hierarchy.aggregate(cells);
        $('station-soc').textContent = percentLabel(soc);
        $('station-soh').textContent = percentLabel(soh);
        $('station-cells').textContent = fmt(cellCount) + ' 节';
        renderStation(groups, cells, soc, soh);
        renderAlerts(cells);
      }
      const filter = filters.get(filterKey()) ?? 'all';
      for (const button of filterButtons) button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
      for (const card of cards) counts[card.dataset.state]++;
      const visible = filter === 'all' ? cards : cards.filter(card => card.dataset.state !== 'normal');
      grid.replaceChildren(...(visible.length ? visible : [element('p', 'fleet-empty',
        filter === 'abnormal' ? '当前范围内没有异常' + level : '当前范围内暂无' + level)]));
      $('fleet-filter-status').textContent = '显示 ' + visible.length + ' / ' + cards.length + ' ' + level;
      $('fleet-total').textContent = fmt(cards.length);
      for (const key of Object.keys(counts)) $('fleet-' + key).textContent = fmt(counts[key]);
    }

    function renderDiagnosis(info, unit) {
      const { reason, advice } = diagnosisCopy(info, unit);
      $('cell-diagnosis').dataset.state = info.state;
      if ($('diagnosis-reason').textContent !== reason) $('diagnosis-reason').textContent = reason;
      if ($('diagnosis-advice').textContent !== advice) $('diagnosis-advice').textContent = advice;
    }

    function updateCharge(unit) {
      const info = snapshot(unit);
      renderDiagnosis(info, unit);
      $('result-soc').textContent = fmt(info.soc, 1) + '%';
      $('result-soc-note').textContent = unit.type === 'replay' ? '归档放电进度' :
        '按 ' + fmt(unit.params.voltage, 3) + ' V 静置单体电压估算';
      const bar = $('result-soc-bar');
      bar.closest('button').dataset.state = info.state;
      updateLeds(bar, info.soc);
      if (unit.type === 'replay' && route.view === 'soc') {
        const minute = unit.record.time[unit.sample];
        const label = '放电 ' + fmt(minute, 1) + ' 分钟';
        $('time-label').textContent = label;
        time.setAttribute('aria-valuetext', label);
        time.value = unit.sample;
        chart.setCursor(minute);
      }
    }

    function renderDetail(unit, refill) {
      const info = snapshot(unit);
      const staticMode = unit.type === 'static';
      const state = $('battery-state');
      const label = cellLabel(unit);
      $('battery-title').textContent = label;
      document.querySelector('#breadcrumbs [aria-current="page"]').textContent = label;
      state.dataset.state = info.state;
      state.textContent = statusNames[info.state];
      $('battery-source').textContent = staticMode ? '静态参数估算' : '深度学习模型';
      $('battery-context').textContent = staticMode ?
        model.chemistries[unit.params.chemistry].label + ' · 额定 ' + fmt(unit.params.ratedAh, 1) + ' Ah · 健康度估算 ' + fmt(info.soh, 1) + '%' :
        unit.cell.label + ' · 台架回放 · 额定 ' + fmt(unit.cell.rated, 1) + ' Ah';
      $('result-cap').textContent = capacityLabel(info);
      $('result-cap-note').textContent = staticMode ? '预计下一次充满后可放出的电量' :
        '归档中的第 ' + (unit.cycle + 1) + ' 次放电预测';
      const lifeResult = $('result-life');
      lifeResult.textContent = lifeLabel(info);
      lifeResult.dataset.format = !info.retired && Number.isFinite(info.remaining) ? 'number' : 'text';
      $('result-life-note').textContent = info.retired ? '容量已到所设退役红线' :
        (staticMode ? '从当前已用循环数起算' : '从第 ' + unit.life.origin + ' 次循环起算');
      lifeResult.closest('button').dataset.state = info.retired ? 'warning' : 'normal';
      for (const button of viewButtons) button.setAttribute('aria-pressed', String(button.dataset.view === route.view));
      $('battery-config').hidden = !staticMode;
      $('delete-battery').hidden = !staticMode || !unit.added;
      if (staticMode && refill) fillForm(edit, unit.params);
      $('time-controls').hidden = staticMode || route.view !== 'soc';
      if (!$('time-controls').hidden) {
        time.min = 0;
        time.max = unit.record.time.length - 1;
        time.disabled = timeButton.disabled = unit.record.time.length < 2;
      }

      const graph = chartsFor(unit, route.view);
      $('chart-title').textContent = graph.title;
      $('chart-context').textContent = graph.note;
      chart.setData({ presentation: true, ...graph.chart });
      if (Number.isFinite(graph.cursor)) chart.setCursor(graph.cursor);
      updateCharge(unit);
    }

    function stop() {
      if (playback !== null) window.clearInterval(playback);
      playback = null;
      timeButton.setAttribute('aria-pressed', 'false');
      $('time-play-label').textContent = '播放';
    }

    function readRoute() {
      const hash = new URLSearchParams(location.hash.slice(1));
      const id = hash.get('cell') || hash.get('battery');
      const view = hash.get('view');
      const parent = parents.get(id);
      const cluster = clusters.find(item => item.id === hash.get('cluster')) ?? (!hash.has('cluster') ? parent?.cluster : null);
      const pack = cluster?.packs.find(item => item.id === hash.get('pack')) ?? (!hash.has('pack') && parent?.cluster === cluster ? parent?.pack : null);
      return { cluster, pack, id: pack && parent?.pack === pack ? id : null, view: Object.hasOwn(viewNames, view) ? view : 'soc' };
    }

    function trail() {
      const { cluster, pack, id } = route;
      const nodes = [{ name: '电池簇总览', target: {} }];
      if (cluster) nodes.push({ name: cluster.name, target: { cluster } });
      if (pack) nodes.push({ name: pack.name, target: { cluster, pack } });
      if (id) nodes.push({ name: cellLabel(devices.get(id)) });
      return nodes;
    }

    function renderNavigation() {
      const nodes = trail();
      $('hierarchy-nav').hidden = nodes.length === 1;
      $('hierarchy-back').hidden = nodes.length === 1;
      $('hierarchy-back').textContent = '← 返回' + (route.id ? '电芯列表' : route.pack ? '电池包列表' : '电池簇总览');
      $('breadcrumbs').replaceChildren(...nodes.flatMap(({ name, target }, index) => {
        const separator = element('span', 'breadcrumb-separator', '/');
        separator.setAttribute('aria-hidden', 'true');
        if (index === nodes.length - 1) {
          const current = element('span', 'breadcrumb-current', name);
          current.setAttribute('aria-current', 'page');
          return index ? [separator, current] : [current];
        }
        const button = element('button', 'breadcrumb-link', name);
        button.type = 'button';
        button.addEventListener('click', () => navigate(target));
        return index ? [separator, button] : [button];
      }));
    }

    function showRoute() {
      if (location.hash === renderedHash) return;
      renderedHash = location.hash;
      const previous = route.id;
      route = readRoute();
      stop();
      renderNavigation();
      const stationMode = !route.cluster && !route.id;
      const fleetPage = $('fleet-page');
      fleetPage.hidden = Boolean(route.id);
      fleetPage.classList.toggle('station-mode', stationMode);
      $('detail-page').hidden = !route.id;
      $('station-summary').hidden = !stationMode;
      $('fleet-insights').hidden = !stationMode;
      $('station-trend').hidden = !stationMode;
      if (!stationMode) stationChart?.setData(null);
      if (route.id) renderDetail(devices.get(route.id), previous !== route.id);
      else {
        chart.setData(null);
        renderFleet();
        if (stationMode) renderStationTrend();
      }
    }

    function navigate({ cluster, pack, id, view = 'soc' } = {}, replace = false) {
      const params = new URLSearchParams();
      if (cluster) params.set('cluster', cluster.id);
      if (pack) params.set('pack', pack.id);
      if (id) { params.set('cell', id); params.set('view', view); }
      const fragment = cluster ? '#' + params : location.href.split('#')[0];
      if (location.hash === (cluster ? fragment : '')) return;
      history[replace ? 'replaceState' : 'pushState'](null, '', fragment);
      const old = route;
      showRoute();
      if (old.cluster !== route.cluster || old.pack !== route.pack || old.id !== route.id) {
        window.scrollTo(0, 0);
        const previous = old.id ?? old.pack?.id ?? old.cluster?.id;
        const card = !route.id && [...grid.querySelectorAll('button[data-battery]')].find(button => button.dataset.battery === previous);
        (card || (!route.id && !route.cluster ? $('fleet-title') : $('hierarchy-back'))).focus({ preventScroll: true });
      }
    }

    function ranges(form) {
      for (const [field, [min, max]] of Object.entries(model.limits)) {
        const input = form.elements[field];
        input.min = min;
        input.max = max;
      }
    }

    function voltageRange(form, reset = false) {
      const spec = model.chemistries[form.elements.chemistry.value];
      const number = form.elements.voltage;
      const slider = form.querySelector('[data-voltage-range]');
      for (const input of [number, slider]) [input.min, input.max] = spec.voltage;
      if (reset) number.value = spec.defaultVoltage;
      if (Number.isFinite(number.valueAsNumber)) slider.value = number.value;
    }

    function fillForm(form, params) {
      for (const [key, value] of Object.entries(params)) form.elements[key].value = value;
      voltageRange(form);
      form.querySelector('[data-form-error]').textContent = '';
    }

    function formValues(form) {
      const params = { name: form.elements.name.value, chemistry: form.elements.chemistry.value };
      for (const key of ['ratedAh', 'voltage', 'cycles', 'temperature', 'threshold']) params[key] = form.elements[key].valueAsNumber;
      return params;
    }

    for (const form of [edit, add]) {
      form.querySelector('[data-fields]').append($('battery-fields').content.cloneNode(true));
      ranges(form);
      form.addEventListener('input', event => {
        if (event.target.matches('[data-voltage-range]')) form.elements.voltage.value = event.target.value;
        if (event.target.name === 'chemistry') voltageRange(form, true);
        if (event.target.name === 'voltage') voltageRange(form);
        const feedback = form.querySelector('[data-form-error]');
        feedback.textContent = '';
        if (form !== edit) return;
        const unit = devices.get(route.id);
        if (unit?.type !== 'static') return;
        try {
          const updated = staticUnit(unit.id, formValues(form), unit.added);
          devices.set(unit.id, updated);
          renderDetail(updated, false);
          persist();
        } catch (error) {
          feedback.textContent = error.message;
        }
      });
    }
    edit.addEventListener('submit', event => event.preventDefault());
    $('add-battery').addEventListener('click', () => {
      if (!route.pack || route.id) return;
      const chemistry = route.cluster.id === 'cluster-3' ? 'NMC' : 'LFP';
      fillForm(add, { ...model.defaults, chemistry, voltage: model.chemistries[chemistry].defaultVoltage, name: '' });
      dialog.showModal();
      add.elements.name.focus();
    });
    $('close-add').addEventListener('click', () => dialog.close());
    add.addEventListener('submit', event => {
      event.preventDefault();
      const feedback = add.querySelector('[data-form-error]');
      if (!route.pack || route.id) return;
      try {
        const id = 'user-' + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + (++nextId).toString(36));
        devices.set(id, staticUnit(id, formValues(add), true));
        locateCell(id, route.cluster, route.pack);
        persist();
        filters.delete(filterKey());
        renderFleet();
        dialog.close();
        [...grid.querySelectorAll('button[data-battery]')].find(button => button.dataset.battery === id)?.focus();
      } catch (error) {
        feedback.textContent = error.message;
      }
    });
    $('delete-battery').addEventListener('click', () => {
      const current = devices.get(route.id);
      if (!current?.added || !window.confirm('删除「' + cellLabel(current) + '」？此操作会移除在本浏览器中的记录。')) return;
      devices.delete(current.id);
      parents.delete(current.id);
      persist();
      navigate({ cluster: route.cluster, pack: route.pack }, true);
    });

    $('fleet-filter').addEventListener('click', event => {
      const button = event.target.closest('button[data-filter]');
      if (!button || button.getAttribute('aria-pressed') === 'true') return;
      filters.set(filterKey(), button.dataset.filter);
      renderFleet();
    });
    $('trend-scope').addEventListener('click', event => {
      const button = event.target.closest('button[data-trend-scope]');
      if (!button || button.getAttribute('aria-pressed') === 'true') return;
      trendScope = button.dataset.trendScope;
      renderStationTrend();
    });
    grid.addEventListener('click', event => {
      const button = event.target.closest('button[data-battery]');
      if (!button) return;
      const id = button.dataset.battery;
      if (route.pack) navigate({ ...route, id });
      else if (route.cluster) navigate({ cluster: route.cluster, pack: route.cluster.packs.find(item => item.id === id) });
      else navigate({ cluster: clusters.find(item => item.id === id) });
    });
    $('back-to-fleet')?.addEventListener('click', () => navigate());
    $('hierarchy-back').addEventListener('click', () => navigate(trail().at(-2)?.target));
    for (const button of viewButtons) button.addEventListener('click', () => navigate({ ...route, view: button.dataset.view }));
    time.addEventListener('input', () => {
      stop();
      const current = devices.get(route.id);
      if (current?.type !== 'replay') return;
      current.sample = time.valueAsNumber;
      updateCharge(current);
    });
    timeButton.addEventListener('click', () => {
      if (playback !== null) { stop(); return; }
      const current = devices.get(route.id);
      if (current?.type !== 'replay' || route.view !== 'soc') return;
      const last = current.record.time.length - 1;
      if (current.sample >= last) {
        current.sample = 0;
        updateCharge(current);
      }
      timeButton.setAttribute('aria-pressed', 'true');
      $('time-play-label').textContent = '暂停';
      playback = window.setInterval(() => {
        current.sample = Math.min(last, current.sample + 1);
        updateCharge(current);
        if (current.sample === last) stop();
      }, 140);
    });

    window.addEventListener('hashchange', () => { if (location.hash !== '#main-content') showRoute(); });
    window.addEventListener('popstate', showRoute);
    window.addEventListener('pagehide', stop);
    document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
    $('dashboard').hidden = false;
    showRoute();
    status('');
  }

  startClock();
  try { start(); } catch (error) {
    $('dashboard').hidden = true;
    status(error.message, 'error');
  }
})();
