const names = {
  I116953780: '同济大学', I117965899: '夏威夷大学马诺阿分校', I129604602: '悉尼大学',
  I157725225: '伊利诺伊大学厄巴纳-香槟分校', I168719708: '香港城市大学', I194450716: '吉林大学',
  I205783295: '康奈尔大学', I21193070: '北京交通大学', I241749: '剑桥大学', I33213144: '佛罗里达大学',
  I35440088: '苏黎世联邦理工学院', I4210167254: '新加坡–麻省理工学院研究与技术联盟',
  I4400573310: '浙大城市学院', I4405261073: '康奈尔科技学院', I4405263171: '香港城市大学（东莞）',
  I45928872: '阿里巴巴集团', I47508984: '帝国理工学院', I63966007: '麻省理工学院',
  I76130692: '浙江大学', I78577930: '哥伦比亚大学', I82880672: '北京航空航天大学',
  I95457486: '加州大学伯克利分校', I9927081: '阿尔托大学'
};

const owner = 'Qishen Zhou';
const byCount = (a, b) => b.papers.length - a.papers.length;
const doi = p => (p.doi || '').trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '');
const byId = id => document.getElementById(id);

// Keep problems and methods separate. Old OpenAlex links still work.
const directions = [
  ['estimation', 'Traffic State Estimation', '交通状态估计',
    /traffic (?:flow |state )?(?:estimation|inference)|queue profile (?:identification|estimation)/],
  ['prediction', 'Traffic Forecasting', '交通状态预测',
    /traffic (?:flow |state |speed )?(?:predict|forecast)/],
  ['intersections', 'Traffic Control', '交通管控',
    /signalized intersection|traffic signal control|intersection (?:control|operations)/],
  ['autonomy', 'Automated Driving', '自动驾驶',
    /(?:automated|autonomous) vehicles?|(?:automated|autonomous) driving|mixed autonomy/],
  ['low-carbon', 'Low-Carbon Transport', '低碳交通',
    /eco driving|traffic (?:carbon )?emissions?|low carbon transport|transport(?:ation)? (?:carbon )?emissions?/],
  ['logistics', 'Logistics Optimization', '物流优化',
    /logistics optimi[sz]ation|vehicle routing|(?:meal|last mile|on demand) delivery/, 'Operations Research', '运筹学']
];

const methods = [
  ['method-graph', 'Graph Representation Learning', '图表示学习',
    /\bgraph (?:representation learning|neural networks?|auto ?encoders?|encoder decoder|convolutional networks?)\b/],
  ['method-attention', 'Attention Mechanisms', '注意力机制',
    /\b(?:attention (?:mechanisms?|modules?|transformers?|layers?)|(?:self|multi head|multi query|sparse|cross) attention)\b/],
  ['method-llm', 'Large Language Models', '大语言模型',
    /\b(?:large language models?|llms?)\b/],
  ['method-agents', 'Multi-Agent Systems', '多智能体系统',
    /\b(?:multi|dual) ?agent\b/],
  ['method-probabilistic', 'Probabilistic Modeling', '概率建模',
    /\b(?:probabilistic (?:models?|modelling|modeling|frameworks?)|gaussian process(?:es)?|kalman filter(?:s|ing)?|bayesian inference)\b/,
    'Statistics', '统计学'],
  ['method-shockwaves', 'Traffic Flow Theory', '交通流理论',
    /\bshock ?wave (?:theory|propagation|models?|modelling|modeling)\b/,
    'Transportation Engineering', '交通运输工程']
];

const words = text => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ');

// Abstracts can identify a method absent from the title. Restrict matches
// to sentences describing the authors' approach to reduce background hits.
function methodEvidence(paper) {
  const sentences = (paper.abstract_en || '').split(/[.!?]\s+/).map(words);
  const approach = sentences.filter(s =>
    /\b(?:we (?:\w+ )?(?:propose|introduce|develop|use|adopt|apply|combine|leverage)|(?:this (?:paper|study)|our (?:model|method|framework)) (?:proposes|introduces|presents|uses|adopts)|(?:is|are|was|were) (?:introduced|integrated|applied|used|proposed))\b/.test(s));
  return [words(paper.keywords || ''), ...approach].join('|');
}

export function summarizeTopics(papers, topics, kind = 'problems') {
  const technical = kind === 'methods';
  const evidence = new Map();
  for (const topic of topics) {
    const terms = [topic.en, ...topic.keywords].map(words).join('|');
    for (const id of topic.dois) {
      if (!evidence.has(id)) evidence.set(id, []);
      evidence.get(id).push({ terms, share: topic.share });
    }
  }
  const unique = new Map(papers.map(p => [doi(p) || p.title_en, p]));
  const entries = [...unique].map(([key, p]) => ({
    paper: p, tags: evidence.get(key) || [], title: words(p.title_en || ''),
    extra: technical ? methodEvidence(p) : ''
  }));
  const result = [];
  for (const [id, en, zh, pattern, field, fieldZh] of technical ? methods : directions) {
    const members = [];
    let strength = 0;
    for (const { paper: p, tags: terms, title, extra } of entries) {
      const tags = terms.filter(t => pattern.test(t.terms));
      const mixedTraffic = id === 'autonomy' && title.includes('mixed traffic') &&
        pattern.test(words(p.abstract_en || ''));
      if (!tags.length && !pattern.test(title) && !mixedTraffic && !pattern.test(extra)) continue;
      members.push(p);
      // Use the strongest matched term only to break ties in publication count.
      strength = Math.max(strength, ...tags.map(t => t.share));
    }
    if (members.length >= 2) {
      const area = { en: field || (technical ? 'Computer Science' : 'Transportation Engineering'),
        zh: fieldZh || (technical ? '计算机科学' : '交通运输工程') };
      result.push({ id, en, zh, area, papers: members, strength });
    }
  }
  result.sort((a, b) => byCount(a, b) || b.strength - a.strength);
  for (const group of result) group.share = 100 * group.papers.length / result[0].papers.length;
  return result;
}

async function fingerprint(papers, requested) {
  const response = await fetch('data/fingerprint.json');
  if (!response.ok) throw Error('Could not load research fingerprint');
  const { topics } = await response.json();
  if (requested === undefined) return [
    ...summarizeTopics(papers, topics),
    ...summarizeTopics(papers, topics, 'methods')
  ];
  const groups = summarizeTopics(papers, topics, requested.startsWith('method-') ? 'methods' : 'problems');
  const summary = groups.find(g => g.id === requested);
  if (summary) return summary;
  const old = topics.find(t => t.id === requested);
  if (old) return { ...old, papers: papers.filter(p => old.dois.includes(doi(p))) };
}

function yearLabel({ start, end }, lang) {
  const years = start === end ? String(start) : start + '–' + end;
  return lang === 'zh' ? years + ' 年' : years;
}

export function groupsFor(papers, data, view, range) {
  const groups = new Map();
  function add(id, paper, people) {
    const org = data.institutions[id];
    if (!groups.has(id)) groups.set(id, {
      id, en: org?.name || id, zh: id === owner ? '周启申' : names[id] || org?.name || id, org, papers: [], people: new Set()
    });
    const group = groups.get(id);
    group.papers.push(paper);
    people?.forEach(person => group.people.add(person));
  }
  for (const p of papers) {
    if (range && !(Number(p.year) >= range.start && Number(p.year) <= range.end)) continue;
    if (view === 'author') {
      const authors = p.author.replace(/[{}]/g, '').split(/\s+and\s+/i)
        .map(name => name.split(/,\s*/).reverse().join(' ').trim());
      for (const author of new Set(authors)) {
        if (author) add(/^qishen zhou$/i.test(author) ? owner : author, p);
      }
    } else {
      for (const [id, people] of Object.entries(data.works[doi(p)] || {})) {
        if (data.institutions[id]) add(id, p, people);
      }
    }
  }
  return [...groups.values()].sort((a,b) => Number(b.id === owner) - Number(a.id === owner) || byCount(a,b));
}

async function affiliations() {
  const response = await fetch('data/collaborations.json');
  if (!response.ok) throw Error('Could not load collaboration data');
  return response.json();
}

function publicationRange(params) {
  // Older links supplied only the last year of a five-year window.
  const end = Number(params.get('end'));
  const start = Number(params.get('start')) || end - 4;
  return end && start <= end ? { start, end } : null;
}

export async function filterPapers(papers, params) {
  const range = publicationRange(params);
  if (params.has('topic')) return fingerprint(papers, params.get('topic'));
  const view = params.has('institution') ? 'institution' : 'author';
  if (!params.has(view)) return;
  const data = view === 'author' ? { institutions: {} } : await affiliations();
  const group = groupsFor(papers, data, view, range).find(g => g.id === params.get(view));
  if (group && range) {
    for (const lang of ['zh', 'en']) group[lang] += ' · ' + yearLabel(range, lang);
  }
  return group;
}

function link(view, id, range, label) {
  const a = document.createElement('a');
  const query = new URLSearchParams({ [view]: id });
  if (range) {
    query.set('start', range.start);
    query.set('end', range.end);
  }
  a.href = 'research.html?' + query;
  a.textContent = label;
  return a;
}

function renderTopics(ranked, lang) {
  if (!ranked) return;
  const zh = lang === 'zh';
  byId('fingerprint').hidden = !ranked.length;
  const grid = byId('topic-grid');
  grid.replaceChildren();
  for (const topic of ranked) {
    const count = topic.papers.length;
    const a = link('topic', topic.id, null, topic[lang]);
    const area = document.createElement('small');
    area.textContent = topic.area[lang];
    a.append(area);
    a.style.setProperty('--share', topic.share + '%');
    a.title = topic[lang] + ' · ' + paperCount(count, zh);
    a.setAttribute('aria-label', a.title);
    grid.append(a);
  }
}

function paperCount(n, zh) {
  return zh ? n + ' 篇论文' : n + (n === 1 ? ' paper' : ' papers');
}

function renderScholar(data, lang) {
  const zh = lang === 'zh';
  const section = byId('scholar-stats');
  const profile = byId('scholar-profile');
  profile.href = 'https://scholar.google.com/citations?' + new URLSearchParams({
    user: data.profile, hl: zh ? 'zh-CN' : 'en'
  });
  profile.title = zh
    ? '谷歌学术 · 截至 ' + new Date(data.asOf).toLocaleDateString('zh-CN', { dateStyle: 'long', timeZone: 'UTC' })
    : 'Google Scholar · As of ' + data.asOf;
  section.setAttribute('aria-label', profile.title);
  const list = section.querySelector('dl');
  list.replaceChildren();
  for (const [name, value] of [[zh ? '总被引次数' : 'Citations', data.citations],
      [zh ? 'h 指数' : 'h-index', data.hIndex], [zh ? 'i10 指数' : 'i10-index', data.i10Index]]) {
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = name;
    dd.textContent = value;
    list.append(dt, dd);
  }
  const chart = section.querySelector('.scholar-years');
  chart.setAttribute('aria-label', zh ? '历年被引次数' : 'Citations per year');
  const years = Object.keys(data.byYear);
  chart.hidden = !years.length;
  chart.firstElementChild.textContent = years[0] || '';
  chart.lastElementChild.textContent = years.length > 1 ? years.at(-1) : '';
  const bars = chart.querySelector('.scholar-bars');
  bars.replaceChildren();
  const max = Math.max(1, ...Object.values(data.byYear));
  for (const [year, count] of Object.entries(data.byYear)) {
    const bar = document.createElement('button');
    bar.type = 'button';
    bar.style.setProperty('--height', 100 * count / max + '%');
    bar.setAttribute('aria-label', zh ? year + ' 年被引 ' + count + ' 次' :
      count + (count === 1 ? ' citation in ' : ' citations in ') + year);
    bar.onclick = () => bar.focus({ preventScroll: true });
    bar.onkeydown = event => { if (event.key === 'Escape') bar.blur(); };
    bars.append(bar);
  }
  section.hidden = false;
}

function svg(parent, tag, attrs, text) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  if (text) el.textContent = text;
  parent.append(el);
  return el;
}

// Mercator projection matching the local Natural Earth coastline.
function project({ lon, lat }) {
  return {
    x: (lon + 180) * 1120 / 360,
    y: (2.9 - Math.asinh(Math.tan(lat * Math.PI / 180))) * 1120 / (2 * Math.PI)
  };
}

function drawMap(groups, lang, open) {
  const host = byId('collab-chart');
  host.replaceChildren();
  const home = 'I194450716';
  const jilin = groups.find(g => g.id === home);
  const locations = [];
  for (const group of groups) {
    if (group.id === home) continue;
    const { x, y } = project(group.org);
    const near = locations.find(p => Math.hypot(p.x - x, p.y - y) < 32);
    if (near) near.groups.push(group);
    else locations.push({ x, y, groups: [group] });
  }
  function marker({ x, y }, items, pin) {
    const btn = document.createElement('button');
    btn.className = pin ? 'campus-pin' : 'map-dot';
    btn.type = 'button';
    btn.style.left = x / 1120 * 100 + '%';
    btn.style.top = y / 738 * 100 + '%';
    const count = new Set(items.flatMap(g => g.papers)).size;
    btn.style.setProperty('--diameter', (27 + Math.sqrt(count) * 3) / 1120 * 100 + '%');
    const title = items.map(g => g[lang]).join(' · ') || (lang === 'zh' ? '吉林大学' : 'Jilin University');
    btn.setAttribute('aria-label', title);
    btn.title = title;
    btn.onclick = () => open('institution', items);
    host.append(btn);
  }
  for (const point of locations) marker(point, point.groups, false);
  marker(project(jilin?.org || { lat: 43.88, lon: 125.32278 }), jilin ? [jilin] : [], true);
}

// Each edge represents shared papers. Keep the profile at the centre in both layouts.
function networkLayout(groups, lang, width, height, layout) {
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.font = '14px ' + getComputedStyle(byId('author-chart')).fontFamily;
  const nodes = groups.map((group, i) => {
    const angle = i * 2.4;
    return {
      group, r: 10, half: Math.ceil(ctx.measureText(group[lang]).width / 2) + 5,
      x: width * (.5 + .34 * Math.cos(angle)), y: height * (.5 + .35 * Math.sin(angle)),
      vx: 0, vy: 0
    };
  });
  const center = nodes.find(n => n.group.id === owner);
  if (center) Object.assign(center, { x: width / 2, y: height / 2 - 10 });
  const edges = [];
  nodes.forEach((a, i) => {
    for (const b of nodes.slice(0, i)) {
      const n = a.group.papers.filter(p => b.group.papers.includes(p)).length;
      if (n) edges.push({ a, b, n });
    }
  });
  if (layout === 'circle') {
    const ring = nodes.filter(n => n !== center);
    // Leave room for every radial label, including the widest names near the poles.
    let radius = Infinity;
    ring.forEach((n, i) => {
      const angle = (i + .5) * 2 * Math.PI / ring.length - Math.PI / 2;
      n.angle = angle;
      const edge = Math.min((width / 2 - 10) / Math.abs(Math.cos(angle)),
        (height / 2 - 10) / Math.abs(Math.sin(angle)));
      radius = Math.min(radius, edge - 2 * n.half - 17);
    });
    for (const n of ring) {
      n.x = width / 2 + radius * Math.cos(n.angle);
      n.y = height / 2 + radius * Math.sin(n.angle);
      n.rotation = n.angle * 180 / Math.PI;
    }
    return { nodes, edges };
  }

  function force(a, b, strength) {
    const dx = (a.x - b.x) * strength, dy = (a.y - b.y) * strength;
    a.vx += dx;
    a.vy += dy;
    b.vx -= dx;
    b.vy -= dy;
  }
  const pairs = nodes.flatMap((a,i) => nodes.slice(0,i).map(b => [a,b]));
  for (let step = 0; step < 230; step++) {
    for (const [a,b] of pairs) {
      const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      force(a, b, 72 / (d * d));
    }
    for (const { a, b, n } of edges) {
      force(a, b, (a === center || b === center ? -.003 : -.011) * Math.sqrt(n));
    }
    for (const node of nodes) {
      if (node === center) continue;
      node.vx = .65 * (node.vx + (width / 2 - node.x) * .012 * height / width);
      node.vy = .65 * (node.vy + (height / 2 - node.y) * .012 * width / height);
      node.x += node.vx;
      node.y += node.vy;
    }
  }
  // Fit the clusters before separating nearby labels, retaining the central author.
  for (const [axis, span, margin] of [['x', width, 72], ['y', height, 43]]) {
    const origin = span / 2;
    const extent = Math.max(1, ...nodes.map(n => Math.abs(n[axis] - origin)));
    for (const n of nodes) n[axis] = origin + (n[axis] - origin) * (origin - margin) / extent;
  }
  // Relax overlapping icon/name boxes after the spring layout has settled.
  for (let pass = 0; pass < 180; pass++) {
    for (const [a,b] of pairs) {
      const dx = a.x - b.x, dy = a.y - b.y;
      const overlapX = a.half + b.half + 6 - Math.abs(dx);
      const overlapY = 54 - Math.abs(dy);
      if (overlapX <= 0 || overlapY <= 0) continue;
      const horizontal = overlapX < overlapY * 1.5;
      const axis = horizontal ? 'x' : 'y';
      const delta = horizontal ? overlapX * Math.sign(dx || 1) : overlapY * Math.sign(dy || 1);
      if (a !== center) a[axis] += delta * .51;
      if (b !== center) b[axis] -= delta * .51;
    }
    for (const node of nodes) {
      node.x = Math.max(node.half, Math.min(width - node.half, node.x));
      node.y = Math.max(17, Math.min(height - 35, node.y));
    }
  }
  // A dense cluster can get trapped between the owner and the viewport edge.
  // Move the less frequent author to the nearest free slot in that case.
  const placed = [];
  for (const n of nodes) {
    const free = (x, y) => x >= n.half && x <= width - n.half && y >= 17 && y <= height - 35 &&
      placed.every(p => Math.abs(p.x - x) >= n.half + p.half || Math.abs(p.y - y) >= 45);
    if (!free(n.x, n.y)) {
      let best = Infinity;
      const origin = { x: n.x, y: n.y };
      for (let y = 17; y <= height - 35; y += 7) {
        for (let x = n.half; x <= width - n.half; x += 7) {
          const distance = (x-origin.x)**2 + (y-origin.y)**2;
          if (distance < best && free(x, y)) {
            best = distance;
            n.x = x;
            n.y = y;
          }
        }
      }
    }
    placed.push(n);
  }
  return { nodes, edges };
}

// Animate around the label-safe layout. Each link resists a change in its
// resting vector, so pulling a node carries its co-authors along with it.
function networkMotion(nodes, edges, profile, width, height, paint) {
  let frame = 0, previous = 0, elapsed = 0, held;
  const step = 1 / 120;
  for (const node of nodes) {
    node.vx = node.vy = node.degree = 0;
  }
  for (const edge of edges) {
    edge.weight = Math.sqrt(edge.n);
    edge.a.degree += edge.weight;
    edge.b.degree += edge.weight;
  }

  function advance() {
    for (const node of nodes) {
      node.fx = node.fy = 0;
    }
    for (const { a, b, weight } of edges) {
      const dx = ((b.x - b.start.x) - (a.x - a.start.x)) * weight;
      const dy = ((b.y - b.start.y) - (a.y - a.start.y)) * weight;
      a.fx += dx;
      a.fy += dy;
      b.fx -= dx;
      b.fy -= dy;
    }
    let moving = false;
    for (const node of nodes) {
      if (node === held) continue;
      const spring = node === profile ? 0 : 65 / Math.sqrt(node.degree || 1);
      let ax = (node.start.x - node.x) * 80 + node.fx * spring;
      let ay = (node.start.y - node.y) * 80 + node.fy * spring;
      // Make space around the pointer, including for unconnected authors.
      if (held && node !== profile) {
        const dx = node.x - held.x, dy = node.y - held.y;
        const d = Math.max(1, Math.hypot(dx, dy));
        const push = Math.max(0, 70 - d) * 240 / d;
        ax += dx * push;
        ay += dy * push;
      }
      node.vx += (ax - 13 * node.vx) * step;
      node.vy += (ay - 13 * node.vy) * step;
      node.x = Math.max(node.r, Math.min(width - node.r, node.x + node.vx * step));
      node.y = Math.max(node.r, Math.min(height - node.r, node.y + node.vy * step));
      if (Math.abs(node.vx) + Math.abs(node.vy) > .5 ||
          (!held && Math.hypot(node.x - node.start.x, node.y - node.start.y) > .12)) moving = true;
    }
    return moving;
  }

  function tick(now) {
    frame = 0;
    elapsed += Math.min(.05, (now - previous) / 1000);
    previous = now;
    let moving = true;
    while (elapsed >= step) {
      moving = advance();
      elapsed -= step;
    }
    if (moving) frame = requestAnimationFrame(tick);
    else if (!held) reset();
    paint();
  }
  function wake() {
    if (frame) return;
    previous = performance.now();
    frame = requestAnimationFrame(tick);
  }
  function reset() {
    cancelAnimationFrame(frame);
    frame = elapsed = 0;
    held = null;
    for (const n of nodes) Object.assign(n, n.start, { vx: 0, vy: 0 });
  }
  return {
    enter() {
      nodes.forEach((n, i) => {
        if (n === profile) return;
        const angle = i * 2.4;
        const radius = .32 + .14 * Math.sin(angle);
        n.x = width / 2 + (n.x - width / 2) * radius + 34 * Math.cos(angle);
        n.y = height / 2 + (n.y - height / 2) * radius + 34 * Math.sin(angle);
      });
      wake();
    },
    hold(node) {
      held = node;
      node.vx = node.vy = 0;
      wake();
    },
    release() {
      if (!held) return;
      held = null;
      wake();
    },
    reset
  };
}

function drawNetwork(host, groups, lang, select, layout, enter) {
  const zh = lang === 'zh';
  const circle = layout === 'circle';
  const width = Math.max(circle ? 690 : 510, host.clientWidth);
  const minHeight = Math.ceil(groups.length * 8400 / width);
  const height = Math.max(circle ? 690 : 510, minHeight, Math.round(host.clientHeight * width / host.clientWidth));
  const root = svg(host, 'svg', { viewBox: '0 0 ' + width + ' ' + height, 'aria-hidden': true });
  const layer = svg(root, 'g', {});
  const { nodes, edges } = networkLayout(groups, lang, width, height, layout);
  const tip = document.createElement('div');
  tip.className = 'graph-tip';
  tip.hidden = true;
  host.append(tip);
  let selected, drag, scale = 1, tx = 0, ty = 0;
  const profile = nodes.find(n => n.group.id === owner);
  const lines = svg(layer, 'g', {});
  for (const e of edges) {
    e.line = svg(lines, 'line', {
      class: e.a === profile || e.b === profile ? 'direct' : '',
      'stroke-width': Math.min(6, 1 + .7 * (e.n - 1))
    });
  }
  const dots = svg(layer, 'g', {});
  const labels = svg(layer, 'g', {});
  for (const n of nodes) {
    n.start = { x: n.x, y: n.y };
    n.el = svg(dots, 'g', { class: 'person' + (n === profile ? ' owner' : '') });
    // Solid silhouettes mark repeat collaborations. The outline marks a single paper.
    svg(n.el, 'rect', { x: -13, y: -12, width: 26, height: 26, fill: 'transparent' });
    svg(n.el, 'path', {
      class: n.group.papers.length > 1 ? 'silhouette solid' : 'silhouette',
      d: 'M-9 8V6Q-9 5 -4 3L-2 2V1Q-4 -1 -4 -5Q-4 -9 0 -9Q4 -9 4 -5Q4 -1 2 1V2L4 3Q9 5 9 6V8Z'
    });
    n.label = svg(labels, 'text', { class: n === profile ? 'owner-name' : '' }, n.group[lang]);
    for (const el of [n.el, n.label]) {
      el.onpointerdown = e => start(e, n);
      el.onpointerenter = e => {
        if (drag || entering || e.pointerType === 'touch') return;
        tip.textContent = n.group[lang] + ' · ' + paperCount(n.group.papers.length, zh);
        tip.hidden = false;
        const bounds = host.getBoundingClientRect();
        const icon = n.el.getBoundingClientRect();
        const x = icon.left - bounds.left + icon.width / 2;
        tip.style.left = Math.max(0, Math.min(host.clientWidth - tip.offsetWidth, x - tip.offsetWidth / 2)) + 'px';
        tip.style.top = Math.max(2, icon.top - bounds.top - tip.offsetHeight - 6) + 'px';
        highlight(n);
      };
      el.onpointerleave = () => {
        tip.hidden = true;
        if (!drag) highlight(selected);
      };
    }
  }

  const motion = !circle && !matchMedia('(prefers-reduced-motion: reduce)').matches
    ? networkMotion(nodes, edges, profile, width, height, paint) : null;
  let entering;
  if (motion && enter) {
    motion.enter();
    entering = labels.animate([{ opacity: 0 }, { opacity: 1 }], { delay: 130, duration: 300, fill: 'backwards' });
    entering.onfinish = () => { entering = null; };
  }

  function highlight(current) {
    if (!current) return;
    for (const n of nodes) {
      n.el.classList.toggle('active', n === current);
      const related = n.group.papers.some(p => current.group.papers.includes(p));
      n.el.classList.toggle('dim', !related);
      n.label.classList.toggle('dim', !related);
    }
    for (const { a, b, line } of edges) {
      line.classList.toggle('active', current !== profile && (a === current || b === current));
      line.classList.toggle('dim', current !== profile && a !== current && b !== current);
    }
  }

  function paint() {
    for (const { a, b, line } of edges) {
      line.setAttribute('x1', a.x);
      line.setAttribute('x2', b.x);
      line.setAttribute('y1', a.y);
      line.setAttribute('y2', b.y);
    }
    const size = 1 / Math.pow(scale, .65);
    for (const { x, y, el, label, half, rotation } of nodes) {
      el.setAttribute('transform', 'translate(' + x + ',' + y + ') scale(' + size + ')');
      if (circle && rotation !== undefined) {
        const flip = rotation > 90;
        const angle = flip ? rotation + 180 : rotation;
        const offset = flip ? -15 : 15;
        label.style.textAnchor = flip ? 'end' : 'start';
        label.setAttribute('transform', 'translate(' + x + ',' + y + ') rotate(' + angle +
          ') scale(' + size + ') translate(' + offset + ',4)');
      } else {
        const cx = Math.max(half * size, Math.min(width - half * size, x));
        const cy = y + (y + 31 * size < height ? 24 : -17) * size;
        label.setAttribute('transform', 'translate(' + cx + ',' + cy + ') scale(' + size + ')');
      }
    }
  }

  function transform() {
    tx = Math.min(0, Math.max(width * (1-scale), tx));
    ty = Math.min(0, Math.max(height * (1-scale), ty));
    layer.setAttribute('transform', 'translate(' + tx + ',' + ty + ') scale(' + scale + ')');
  }
  function zoom(factor, x = width/2, y = height/2) {
    const next = Math.max(1, Math.min(4, scale * factor));
    tx = x - (x-tx)*next/scale;
    ty = y - (y-ty)*next/scale;
    scale = next;
    tip.hidden = true;
    transform();
    paint();
  }
  function point(e) {
    return new DOMPoint(e.clientX, e.clientY).matrixTransform(root.getScreenCTM().inverse());
  }
  function start(e, node) {
    if (!e.isPrimary || e.button !== 0) return;
    e.stopPropagation();
    root.setPointerCapture(e.pointerId);
    tip.hidden = true;
    drag = { node, from: point(e), x: node?.x ?? tx, y: node?.y ?? ty };
    if (node) {
      motion?.hold(node);
      highlight(node);
    }
  }
  root.onpointerdown = e => start(e);
  root.onpointermove = e => {
    if (!drag || !e.isPrimary) return;
    const p = point(e);
    const { node, from, x, y } = drag;
    const dx = p.x-from.x, dy = p.y-from.y;
    if (!drag.moved && Math.hypot(dx,dy) < 3) return;
    drag.moved = true;
    if (node) {
      node.x = Math.max(node.r, Math.min(width-node.r, x+dx/scale));
      node.y = Math.max(node.r, Math.min(height-node.r, y+dy/scale));
      motion?.hold(node);
      paint();
    } else {
      tx = x+dx;
      ty = y+dy;
      transform();
    }
  };
  root.onpointerup = root.onpointercancel = root.onlostpointercapture = e => {
    if (!drag || !e.isPrimary) return;
    motion?.release();
    if (e.type !== 'pointerup') highlight(selected);
    else if (drag.node) select(drag.node.group.id);
    else if (!drag.moved && profile) select(profile.group.id);
    drag = null;
  };
  root.addEventListener('wheel', e => {
    e.preventDefault();
    const { x, y } = point(e);
    zoom(Math.exp(-e.deltaY * .002), x, y);
  }, { passive: false });
  const controls = byId('graph-tools').querySelector('.graph-controls');
  for (const [icon, title, factor] of [['+', zh ? '放大' : 'Zoom in', 1.4], ['−', zh ? '缩小' : 'Zoom out', 1/1.4], ['↺', zh ? '重置布局' : 'Reset layout', 0]]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = icon;
    button.title = title;
    button.setAttribute('aria-label', title);
    button.onclick = () => {
      if (!factor) {
        motion?.reset();
        for (const n of nodes) Object.assign(n, n.start);
        if (profile) select(profile.group.id);
      }
      zoom(factor);
    };
    controls.append(button);
  }

  return {
    choose(id) {
      selected = nodes.find(n => n.group.id === id);
      highlight(selected);
      paint();
    },
    dispose() {
      motion?.reset();
      entering?.cancel();
    }
  };
}

export function createOverview(papers) {
  const year = new Date().getFullYear();
  const dialog = byId('network-dialog');
  const recent = { start: year - 4, end: year };
  const period = byId('period');
  const summary = period.querySelector('summary');
  const from = byId('start-year'), to = byId('end-year');
  const years = papers.map(p => Number(p.year)).filter(y => Number.isInteger(y) && y >= 1000 && y <= 9999);
  const first = Math.min(recent.start, ...years), last = Math.max(recent.end, ...years);
  for (let y = first; y <= last; y++) {
    from.add(new Option(y, y));
    to.add(new Option(y, y));
  }
  const chart = byId('author-chart');
  const detail = byId('collab-detail');
  const buttons = dialog.querySelectorAll('[data-view]');
  let lang, data = { works: {}, institutions: {} };
  let view, range, nearby, scholar, fingerprints;
  let layout = 'force', network;
  const graphTools = byId('graph-tools');
  const expand = byId('expand-graph');
  const layouts = graphTools.querySelectorAll('[data-layout]');
  fetch('data/scholar.json').then(response => {
    if (!response.ok) throw Error('Could not load Scholar metrics');
    return response.json();
  }).then(snapshot => {
    scholar = snapshot;
    renderScholar(scholar, lang);
  }).catch(console.warn);

  function open(type, local = [], selection, years = recent) {
    view = type;
    nearby = local;
    range = years;
    layout = 'force';
    dialog.showModal();
    byId('network-title').tabIndex = -1;
    byId('network-title').focus({ preventScroll: true });
    draw(selection);
  }

  function draw(selection, enter = true) {
    network?.dispose();
    network = null;
    const zh = lang === 'zh';
    const map = view === 'institution';
    byId('network-title').textContent = map ? (zh ? '合作机构' : 'Collaborating institutions') :
      (zh ? '论文合著网络' : 'Co-author network');
    byId('close-network').setAttribute('aria-label', zh ? '关闭' : 'Close');
    buttons.forEach(btn => btn.setAttribute('aria-pressed', btn.dataset.view === view));
    const all = zh ? '全部年份' : 'All years';
    summary.textContent = range ? yearLabel(range, lang) : all;
    summary.setAttribute('aria-label', (zh ? '论文发表年份，' : 'Publication years ') + summary.textContent);
    byId('all-years').textContent = all;
    byId('recent-years').textContent = zh ? '近五年' : 'Last five years';
    from.previousElementSibling.textContent = zh ? '起始年份' : 'Start year';
    to.previousElementSibling.textContent = zh ? '截止年份' : 'End year';
    byId('apply-years').textContent = zh ? '确定' : 'Apply';
    dialog.classList.toggle('show-people', !map);
    graphTools.hidden = map;
    const expanded = dialog.classList.contains('expanded');
    expand.setAttribute('aria-pressed', expanded);
    expand.title = expanded ? (zh ? '退出全屏' : 'Exit full screen') : (zh ? '全屏' : 'Full screen');
    expand.setAttribute('aria-label', expand.title);
    layouts.forEach(btn => {
      const force = btn.dataset.layout === 'force';
      btn.setAttribute('aria-pressed', btn.dataset.layout === layout);
      btn.querySelector('span').textContent = zh ? (force ? '力导向布局' : '环形布局') : (force ? 'Force' : 'Circle');
    });
    graphTools.querySelector('.graph-controls').replaceChildren();
    chart.replaceChildren();
    detail.replaceChildren();
    const groups = groupsFor(papers, data, view, range);
    if (!groups.length) {
      detail.textContent = zh ? '所选年份内暂无合作记录。' : 'No results for this period';
      return;
    }
    const select = document.createElement('select');
    select.setAttribute('aria-label', zh ? (map ? '选择合作机构' : '选择作者') : byId('network-title').textContent);
    const nearbyIds = nearby.map(g => g.id);
    if (map) groups.sort((a,b) => Number(nearbyIds.includes(b.id)) - Number(nearbyIds.includes(a.id)));
    for (const g of groups) {
      const label = zh ? g.zh + '（' + g.papers.length + ' 篇）' : g.en + ' (' + g.papers.length + ')';
      select.add(new Option(label, g.id));
    }
    const info = document.createElement('div');
    detail.classList.toggle('author-detail', !map);
    detail.append(select, info);
    if (map) {
      network = geographic(chart, groups, lang, choose);
      select.hidden = true;
    } else network = drawNetwork(chart, groups, lang, choose, layout, enter);
    function choose(id) {
      const group = groups.find(g => g.id === id);
      select.value = id;
      network?.choose(id);
      const label = (zh ? '查看 ' : 'View ') + paperCount(group.papers.length, zh) + ' →';
      info.replaceChildren(link(view, id, range, label));
      if (map) {
        const name = document.createElement('strong');
        name.textContent = group[lang];
        const people = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = zh ? '合作者（' + group.people.size + ' 人）' : group.people.size + ' co-authors';
        people.append(summary, [...group.people].join(zh ? '、' : ', '));
        info.prepend(name);
        info.append(people);
      }
    }
    select.onchange = () => choose(select.value);
    choose(groups.some(g => g.id === selection) ? selection : groups[0].id);
  }
  const redraw = (enter = false) => draw(detail.querySelector('select')?.value, enter);
  layouts.forEach(btn => btn.onclick = () => {
    if (layout !== btn.dataset.layout) {
      layout = btn.dataset.layout;
      redraw(true);
    }
  });
  function toggleExpanded() {
    dialog.classList.toggle('expanded');
    redraw();
  }
  expand.onclick = toggleExpanded;
  dialog.oncancel = e => {
    if (period.open) {
      e.preventDefault();
      period.open = false;
      summary.focus();
    } else if (dialog.classList.contains('expanded')) {
      e.preventDefault();
      toggleExpanded();
    }
  };
  dialog.onclose = () => {
    period.open = false;
    network?.dispose();
    network = null;
    dialog.classList.remove('expanded');
  };
  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (dialog.open && view === 'author') redraw();
    }, 120);
  });
  byId('explore-network').onclick = () => open('author');
  byId('close-network').onclick = () => dialog.close();
  dialog.onclick = e => {
    if (e.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) dialog.close();
  };
  summary.onclick = () => {
    if (period.open) return;
    from.value = range?.start ?? first;
    to.value = range?.end ?? last;
  };
  dialog.addEventListener('pointerdown', e => {
    if (!period.contains(e.target)) period.open = false;
  });
  // Keep both endpoints inclusive and allow a single publication year.
  from.onchange = () => { if (+from.value > +to.value) to.value = from.value; };
  to.onchange = () => { if (+to.value < +from.value) from.value = to.value; };
  function applyYears(next) {
    range = next;
    period.open = false;
    summary.focus();
    redraw();
  }
  period.querySelector('form').onsubmit = e => {
    e.preventDefault();
    applyYears({ start: Number(from.value), end: Number(to.value) });
  };
  byId('all-years').onclick = () => applyYears(null);
  byId('recent-years').onclick = () => applyYears(recent);
  buttons.forEach(btn => {
    btn.onclick = () => { view = btn.dataset.view; nearby = []; dialog.classList.remove('expanded'); draw(); };
  });
  function renderMap() {
    const groups = groupsFor(papers, data, 'institution', recent);
    byId('collab-chart').hidden = !groups.length;
    if (groups.length) drawMap(groups, lang, open);
    byId('collaborations').hidden = !papers.length;
  }
  const topicGrid = byId('topic-grid');
  const topicToggle = byId('toggle-topics');
  let topicsExpanded = false;
  function updateTopicRows() {
    const limit = 2 * Number(getComputedStyle(topicGrid).getPropertyValue('--columns'));
    topicToggle.hidden = topicGrid.childElementCount <= limit;
    topicToggle.setAttribute('aria-expanded', String(topicsExpanded));
    topicToggle.textContent = lang === 'zh' ? (topicsExpanded ? '收起' : '展开全部')
      : (topicsExpanded ? 'Show less' : 'Show all');
    Array.from(topicGrid.children).forEach((card, i) => {
      card.hidden = !topicsExpanded && i >= limit;
    });
  }
  topicToggle.onclick = () => {
    topicsExpanded = !topicsExpanded;
    updateTopicRows();
    if (!topicsExpanded && byId('fingerprint').getBoundingClientRect().top < 0) {
      byId('fingerprint').scrollIntoView();
    }
  };
  window.addEventListener('resize', updateTopicRows);
  const topicsReady = fingerprint(papers).then(next => {
    fingerprints = next;
    renderTopics(fingerprints, lang);
    updateTopicRows();
  }).catch(console.warn);
  const mapReady = affiliations().then(next => {
    data = next;
    renderMap();
    if (dialog.open && view === 'institution') draw();
    function openMapLink() {
      if (dialog.open || location.hash !== '#map') return;
      const params = new URLSearchParams(location.search);
      const id = params.get('institution');
      byId('collaborations').scrollIntoView();
      open('institution', [], id, id ? publicationRange(params) : recent);
    }
    window.addEventListener('hashchange', openMapLink);
    openMapLink();
  }).catch(console.warn);
  Promise.all([topicsReady, mapReady]).then(() => {
    if (['#problems', '#methods', '#fingerprint', '#collaborations'].includes(location.hash)) {
      byId(location.hash === '#collaborations' ? 'collaborations' : 'fingerprint').scrollIntoView();
    }
  }).catch(console.warn);
  return language => {
    lang = language;
    if (scholar) renderScholar(scholar, lang);
    renderTopics(fingerprints, lang);
    updateTopicRows();
    renderMap();
  };
}

function geographic(host, groups, lang, choose) {
  const zh = lang==='zh';
  const cities = { Hangzhou:'杭州', Changchun:'长春', Beijing:'北京', Shanghai:'上海', Dongguan:'东莞', 'Hong Kong':'香港', Zurich:'苏黎世', London:'伦敦', Singapore:'新加坡', Sydney:'悉尼', Cambridge:'剑桥', 'New York':'纽约', Urbana:'厄巴纳', Espoo:'埃斯波', Honolulu:'檀香山', Berkeley:'伯克利', Gainesville:'盖恩斯维尔', Ithaca:'伊萨卡' };
  const city = g => {
    if (!zh) return g.org.city;
    // Cambridge, Massachusetts and Cambridge, England have the same city label.
    if (g.id === 'I63966007') return '剑桥（美国）';
    if (g.id === 'I241749') return '剑桥（英国）';
    return cities[g.org.city] || g.org.city;
  };
  const make=(parent,tag,cls,txt)=>{
    const el=document.createElement(tag);
    el.className=cls;
    if(txt)el.textContent=txt;
    parent.append(el);
    return el;
  };
  const wrap=make(host,'div','geo');
  const map=make(wrap,'div','ocean');
  const land=make(map,'div','land');
  const lines=svg(map,'svg',{'aria-hidden':true});
  const points=make(map,'div','places');
  const keys=make(map,'div','map-keys');
  const key=make(map,'span','line-key');
  const sidebar=make(wrap,'div','org-list');
  const search=make(sidebar,'input','place-search');
  search.type='search';
  search.placeholder=zh?'搜索机构或城市':'Search institutions or cities';
  search.setAttribute('aria-label',search.placeholder);
  const list=make(sidebar,'div','rows');
  const sorted=[...groups].sort((a,b)=>byCount(a,b)||a.en.localeCompare(b.en));
  const items=new Map();
  for (const g of sorted) {
    const row=make(list,'button','row');
    row.style.setProperty('--frac',g.papers.length/sorted[0].papers.length);
    const label=make(row,'span','org-name',g[lang]);
    label.title=g[lang];
    make(row,'span','num',String(g.papers.length));
    row.onclick=()=>choose(g.id);
    items.set(g,row);
  }
  const none=make(list,'p','empty',zh?'未找到相关机构':'No matching institutions');
  none.hidden=true;
  search.oninput=()=>{
    const q=search.value.trim().toLowerCase();
    for (const [g,el] of items) el.hidden=![g.en,g.zh,city(g),g.org.city].join(' ').toLowerCase().includes(q);
    none.hidden=Array.from(items.values()).every(el=>el.hidden);
  };
  let current,scale=1,dx=0,dy=0,drag,popup;
  function close(){popup?.remove();popup=null;}
  function redraw(animate=false) {
    close();
    const w=map.clientWidth,h=map.clientHeight;
    if(!w||!current)return;
    const ratio=w/1120*scale;
    const world=1120*ratio;
    const shift=(w-world)/2+dx;
    const top=h/2-425*ratio+dy;
    land.style.cssText='mask-size:'+world+'px '+738*ratio+'px;mask-position:'+(shift+650*ratio)+'px '+top+'px';
    function locate(g) {
      const p=project(g.org);
      return {x:shift+((p.x+650)%1120)*ratio,y:top+p.y*ratio};
    }
    const from=locate(current);
    lines.replaceChildren();points.replaceChildren();
    const clusters=[];
    const common=g=>g.papers.filter(p=>current.papers.includes(p)).length;
    const related=sorted.filter(o=>o!==current).sort((a,b)=>common(b)-common(a));
    for(const g of [current,...related]) {
      const {x,y}=locate(g);
      const c=clusters.find(p=>Math.hypot(p.x-x,p.y-y)<(w<500?19:16));
      if(c)c.orgs.push(g);
      else clusters.push({x,y,orgs:[g]});
    }
    const taken=clusters.map(({x,y})=>[x-10,y-10,x+10,y+10]);
    const active=[];
    for(const c of clusters) {
      const {x,y,orgs}=c;
      const self=orgs.includes(current);
      const papers=new Set(orgs.flatMap(g=>g.papers));
      const shared=current.papers.filter(p=>papers.has(p)).length;
      if(shared&&!self) {
        const bend=Math.min(h*.35,Math.hypot(x-from.x,y-from.y)*.35);
        const path=svg(lines,'path',{d:'M'+from.x+' '+from.y+' Q'+((x+from.x)/2+(y-from.y)*.09)+' '+((from.y+y)/2-bend)+' '+x+' '+y,
          'stroke-width':1.15+Math.sqrt(shared)*.55,fill:'none',stroke:'#087ce1',opacity:Math.min(.92,.45+shared*.13),pathLength:1});
        if(animate)path.classList.add('tracing');
      }
      if(x<0||x>w||y<0||y>h)continue;
      const pin=make(points,'button','spot '+(self?'home':shared?'linked':'other'));
      pin.style.cssText='left:'+x+'px;top:'+y+'px;--size:'+(7+2.5*Math.sqrt(papers.size))+'px';
      const text=orgs.map(g=>g[lang]+' · '+paperCount(g.papers.length,zh)).join('\n');
      pin.title=text;
      pin.setAttribute('aria-label',text);
      pin.onclick=()=>{
        close();
        if(orgs.length===1)return select(orgs[0]);
        popup=make(map,'div','place-menu');
        for(const g of orgs)make(popup,'button','',g[lang]+' · '+g.papers.length+(zh?' 篇':'')).onclick=()=>select(g);
        popup.style.left=Math.min(w-popup.offsetWidth-5,Math.max(5,x+10))+'px';
        popup.style.top=Math.min(h-popup.offsetHeight-5,Math.max(5,y))+'px';
      };
      if(shared)active.push({x,y,self,orgs,shared});
    }
    for(const {x,y,self,orgs} of active.sort((a,b)=>b.shared-a.shared)){
      if(w<500 && !self && active.length>6 && Math.abs(x-from.x)<60)continue;
      const others=new Set(orgs.filter(g=>common(g)).map(city)).size-1;
      const tag=make(points,'span',self?'geo-label selected':'geo-label',city(orgs[0])+(others>0?' +'+others:''));
      const a=tag.offsetWidth,b=tag.offsetHeight;
      let found=false;
      for(const [l,t] of [[x+13,y-b/2],[x-a-13,y-b/2],[x-a/2,y+12],[x-a/2,y-b-12]]){
        if(l<3||t<3||l+a>w-4||t+b>h-3||taken.some(([x0,y0,x1,y1])=>l<x1&&l+a>x0&&t<y1&&t+b>y0))continue;
        tag.style.left=l+'px';tag.style.top=t+'px';taken.push([l-3,t-4,l+a+3,t+b+4]);found=true;break;
      }
      if(!found)tag.remove();
    }
    key.textContent=zh?'与'+current.zh+'合作发表论文的机构':'Shared papers with '+current.en;
  }
  function select(g) {
    search.value='';search.oninput();choose(g.id);
    const row=items.get(g);
    list.scrollTop=row.offsetTop-list.clientHeight/2;
  }
  function zoom(next,x=map.clientWidth/2,y=map.clientHeight/2){
    next=Math.min(9,Math.max(1,next));
    dx=(dx-x+map.clientWidth/2)*next/scale+x-map.clientWidth/2;
    dy=(dy-y+map.clientHeight/2)*next/scale+y-map.clientHeight/2;
    scale=next;
    if(scale===1)dx=dy=0;
    redraw();
  }
  for(const [txt,title,f] of [['+',zh?'放大':'Zoom in',1.55],['−',zh?'缩小':'Zoom out',1/1.55],['↺',zh?'重置地图':'Reset',0]]){
    const btn=make(keys,'button','',txt);
    btn.title=title;btn.setAttribute('aria-label',title);btn.onclick=()=>zoom(f*scale);
  }
  map.addEventListener('wheel',e=>{
    if(e.target.closest('.place-menu'))return;
    e.preventDefault();
    const box=map.getBoundingClientRect();
    zoom(scale*Math.exp(-e.deltaY*.002),e.clientX-box.left,e.clientY-box.top);
  },{passive:false});
  map.onpointerdown=e=>{
    if(e.target.closest('button,.place-menu'))return;
    close();
    drag={x:e.clientX-dx,y:e.clientY-dy};
    map.setPointerCapture(e.pointerId);
  };
  map.onpointermove=e=>{
    if(!drag)return;
    const mx=map.clientWidth*(scale-.8)/2,my=map.clientHeight*(scale-.8)/2;
    dx=Math.max(-mx,Math.min(mx,e.clientX-drag.x));
    dy=Math.max(-my,Math.min(my,e.clientY-drag.y));redraw();
  };
  map.onlostpointercapture=map.onpointercancel=map.onpointerup=()=>{drag=null;};
  let first=true;
  const observer=new ResizeObserver(()=>{if(!first)redraw();first=false;});
  observer.observe(map);
  return {
    choose(id){
      current=groups.find(g=>g.id===id);
      for(const [g,row] of items)row.setAttribute('aria-pressed',g===current);
      if(document.activeElement?.closest('.rows')){dx=dy=0;scale=1;}
      const item=items.get(current);
      if(item.offsetTop<list.scrollTop || item.offsetTop+item.offsetHeight>list.scrollTop+list.clientHeight)
        list.scrollTop=item.offsetTop-list.clientHeight/2;
      redraw(true);
    },
    dispose(){observer.disconnect();}
  };
}
