const fs = require('fs');
const file = require('path').join(__dirname, '..', 'index.html');
let html = fs.readFileSync(file, 'utf8');
function replaceExact(oldText, newText) {
  if (!html.includes(oldText)) throw new Error('Missing replacement target: ' + oldText.slice(0, 90));
  html = html.replace(oldText, newText);
}
function replaceBetween(startMarker, endMarker, replacement) {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error('Missing range: ' + startMarker);
  html = html.slice(0, start) + replacement + html.slice(end);
}

replaceBetween('  const MAP_NODE_LIMIT = 360;', '  const MAX_VOCAB_WORDS = 10000;', '');
replaceBetween("    mapScope: document.getElementById('mapScope'),", "    learningPath: document.getElementById('learningPath'),", "    learningPath: document.getElementById('learningPath'),\n");
replaceBetween("    mapPathComplete: document.getElementById('mapPathComplete'),", "    kbSearch: document.getElementById('kbSearch'),", '');
replaceExact(`    map: {
      loaded: false,
      loading: null,
      records: [],
      qaRows: [],
      nodes: [],
      edges: [],
      branchEdges: [],
      branchNodes: [],
      positions: {},
      expandedSections: {},
      customEdges: [],
      dismissedEdges: [],
      selectedId: '',
      view: 'map',
      pathCourseId: '',
      learningPaths: {},
      pathProgress: {},
      scale: 0.72,
      panX: 60,
      panY: 40,
      drag: null,
      saveTimer: 0
    },`, `    map: {
      loaded: false,
      loading: null,
      records: [],
      nodes: [],
      view: 'path',
      pathCourseId: '',
      learningPaths: {},
      pathProgress: {},
      saveTimer: 0
    },`);
replaceBetween('  function knowledgeNodeMaterial(node) {', '  async function copyChatText(text, button) {', '');

replaceBetween('  function sanitizeKnowledgeMapState(raw) {', '  async function loadKnowledgeMapState() {', `  function sanitizeKnowledgeMapState(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const learningPaths = {};
    if (source.learningPaths && typeof source.learningPaths === 'object') {
      Object.keys(source.learningPaths).slice(0, 12).forEach(function (courseId) {
        if (!courseId || courseId === '__proto__' || courseId === 'constructor' || courseId === 'prototype') return;
        const path = source.learningPaths[courseId];
        if (!path || !Array.isArray(path.stages)) return;
        const stages = path.stages.slice(0, 24).map(function (stage, stageIndex) {
          return {
            title: cleanText(stage.title || ('阶段 ' + (stageIndex + 1)), 80),
            goal: cleanText(stage.goal || '', 180),
            points: Array.isArray(stage.points) ? stage.points.filter(function (id) {
              return typeof id === 'string' && id.indexOf('p:') === 0 && id.length <= 300;
            }).slice(0, 280) : []
          };
        }).filter(function (stage) { return stage.points.length; });
        const prerequisites = Array.isArray(path.prerequisites) ? path.prerequisites.filter(function (edge) {
          return edge && typeof edge.source === 'string' && typeof edge.target === 'string' &&
            edge.source.indexOf('p:') === 0 && edge.target.indexOf('p:') === 0 &&
            edge.source !== edge.target && edge.source.length <= 300 && edge.target.length <= 300;
        }).slice(0, 100).map(function (edge) { return { source: edge.source, target: edge.target }; }) : [];
        learningPaths[courseId] = { stages: stages, prerequisites: prerequisites, source: path.source === 'ai' ? 'ai' : 'local', updatedAt: Number(path.updatedAt) || 0 };
      });
    }
    const pathProgress = {};
    if (source.pathProgress && typeof source.pathProgress === 'object') {
      Object.keys(source.pathProgress).slice(0, 1000).forEach(function (id) {
        if (id.indexOf('p:') !== 0 || id.length > 300) return;
        const status = source.pathProgress[id];
        if (['pending', 'learning', 'review', 'done'].indexOf(status) >= 0) pathProgress[id] = status;
      });
    }
    return { learningPaths: learningPaths, pathProgress: pathProgress };
  }

`);
replaceExact(`        state.map.positions = saved.positions;
        state.map.expandedSections = saved.expandedSections;
        state.map.customEdges = saved.customEdges;
        state.map.dismissedEdges = saved.dismissedEdges;
`, '');
replaceExact(`    return sanitizeKnowledgeMapState({
      positions: state.map.positions,
      expandedSections: state.map.expandedSections,
      customEdges: state.map.customEdges,
      dismissedEdges: state.map.dismissedEdges,
      learningPaths: state.map.learningPaths,
      pathProgress: state.map.pathProgress
    });`, `    return sanitizeKnowledgeMapState({
      learningPaths: state.map.learningPaths,
      pathProgress: state.map.pathProgress
    });`);
replaceExact("    try { state.map.qaRows = (await getQaRecords(MAX_QA_RECORDS)).rows; } catch (error) { state.map.qaRows = []; }\n", '');

replaceBetween('  function buildKnowledgeMapNodes(records) {', '  function mapPointTokens(node) {', `  function buildKnowledgeMapNodes(records) {
    const nodes = [];
    let totalPoints = 0;
    records.slice(0, 12).forEach(function (record) {
      const data = record.result || record.data;
      if (!data || !Array.isArray(data.modules)) return;
      const deckId = mapDeckId(record);
      nodes.push({ id: 'c:' + deckId, kind: 'course', title: data.title || '未命名课件', deckId: deckId, record: record });
      data.modules.slice(0, 30).forEach(function (module, moduleIndex) {
        const sections = Array.isArray(module.sections) ? module.sections : [];
        sections.slice(0, 30).forEach(function (section, sectionIndex) {
          const points = Array.isArray(section.points) ? section.points : [];
          points.slice(0, 30).forEach(function (point, pointIndex) {
            if (totalPoints >= 280) return;
            nodes.push({
              id: mapNodeId(deckId, moduleIndex, sectionIndex, pointIndex),
              kind: 'point',
              title: point.text || ('知识点 ' + (pointIndex + 1)),
              deckId: deckId,
              record: record,
              moduleIndex: moduleIndex,
              sectionIndex: sectionIndex,
              pointIndex: pointIndex,
              point: point,
              section: section,
              module: module
            });
            totalPoints += 1;
          });
        });
      });
    });
    return nodes;
  }

`);
replaceBetween('  function mapPointTokens(node) {', '  function countNodeQuestions(node) {', '');
replaceBetween('  function setKnowledgeMapView(view) {', '  function renderLearningPath() {', '');

replaceBetween('  function renderLearningPath() {', '  function learningPathStatus(id) {', `  function renderLearningPath() {
    const courses = state.map.nodes.filter(function (node) { return node.kind === 'course'; });
    const selected = courses.find(function (node) { return node.deckId === state.map.pathCourseId; }) ||
      courses.find(function (node) { return node.deckId === mapDeckId(state.current || {}); }) || courses[0];
    el.pathCourse.replaceChildren();
    courses.forEach(function (node) {
      const option = document.createElement('option');
      option.value = node.deckId;
      option.textContent = (node.record.result || node.record.data).title;
      el.pathCourse.appendChild(option);
    });
    el.pathCourse.disabled = !courses.length;
    el.pathAiOrganize.disabled = !selected;
    el.pathLocalOrder.disabled = !selected;
    el.pathStages.replaceChildren();
    if (!selected) {
      state.map.pathCourseId = '';
      el.pathCourseTitle.textContent = '还没有可学习的课程';
      el.pathProgressText.textContent = '0 / 0 已完成';
      el.pathProgressBar.style.width = '0%';
      el.pathProgressBar.parentElement.setAttribute('aria-valuenow', '0');
      el.pathStatus.textContent = '请先打开或生成一份课件。';
      el.pathStages.appendChild(Object.assign(document.createElement('div'), { className: 'path-empty', textContent: '课件准备好后，这里会自动生成由基础到进阶的学习阶段。' }));
      return;
    }
    state.map.pathCourseId = selected.deckId;
    el.pathCourse.value = selected.deckId;
    const path = ensureLocalLearningPath(selected.deckId);
    const courseTitle = (selected.record.result || selected.record.data).title;
    el.pathCourseTitle.textContent = courseTitle;
    el.mapMeta.textContent = '《' + courseTitle + '》· 先理解、再练习，按掌握状态持续推进';
    el.pathStatus.textContent = path.source === 'ai'
      ? 'AI 已按先修关系整理顺序。建议从第一阶段开始，学完一个知识点就做对应练习。'
      : '当前按课件原有顺序编排。配置 AI 后可让模型重新梳理先修关系与阶段顺序。';
    const nodeById = new Map(learningPathPoints(selected.deckId).map(function (node) { return [node.id, node]; }));
    const allIds = path.stages.reduce(function (list, stage) { return list.concat(stage.points); }, []);
    const done = allIds.filter(function (id) { return learningPathStatus(id) === 'done'; }).length;
    const percent = allIds.length ? Math.round(done / allIds.length * 100) : 0;
    el.pathProgressText.textContent = done + ' / ' + allIds.length + ' 已完成';
    el.pathProgressBar.style.width = percent + '%';
    el.pathProgressBar.parentElement.setAttribute('aria-valuenow', String(percent));
    const prereqByPoint = new Map();
    path.prerequisites.forEach(function (edge) {
      if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) return;
      if (!prereqByPoint.has(edge.target)) prereqByPoint.set(edge.target, []);
      prereqByPoint.get(edge.target).push(edge.source);
    });
    let order = 0;
    path.stages.forEach(function (stage, stageIndex) {
      const section = document.createElement('section');
      section.className = 'path-stage';
      const number = document.createElement('span');
      number.className = 'path-stage-number';
      number.textContent = String(stageIndex + 1).padStart(2, '0');
      number.setAttribute('aria-label', '阶段 ' + (stageIndex + 1));
      const body = document.createElement('div');
      body.className = 'path-stage-body';
      const head = document.createElement('div');
      head.className = 'path-stage-head';
      const title = document.createElement('h4');
      title.textContent = stage.title;
      head.appendChild(title);
      if (stage.goal) {
        const goal = document.createElement('p');
        goal.textContent = stage.goal + ' · ' + stage.points.length + ' 个知识点';
        head.appendChild(goal);
      }
      body.appendChild(head);
      const points = document.createElement('div');
      points.className = 'path-points';
      stage.points.forEach(function (id) {
        const node = nodeById.get(id);
        if (!node) return;
        order += 1;
        const status = learningPathStatus(id);
        const card = document.createElement('article');
        card.className = 'path-point is-' + status;
        card.dataset.pointId = id;
        const top = document.createElement('div');
        top.className = 'path-point-top';
        const orderEl = document.createElement('span');
        orderEl.className = 'path-point-order';
        orderEl.textContent = '知识点 ' + String(order).padStart(2, '0');
        const state = document.createElement('span');
        state.className = 'path-point-status';
        state.textContent = PATH_STATUS_LABEL[status];
        top.append(orderEl, state);
        const pointTitle = document.createElement('button');
        pointTitle.type = 'button';
        pointTitle.className = 'path-point-title';
        pointTitle.textContent = node.title;
        pointTitle.addEventListener('click', function () { openLearningPathPoint(node, 'knowledge'); });
        const meta = document.createElement('div');
        meta.className = 'path-point-meta';
        meta.textContent = (node.module.title || ('模块 ' + (node.moduleIndex + 1))) + ' · ' + (node.section.title || ('小节 ' + (node.sectionIndex + 1)));
        card.append(top, pointTitle, meta);
        const sources = prereqByPoint.get(id) || [];
        if (sources.length) {
          const prereq = document.createElement('div');
          prereq.className = 'path-point-prereq';
          const label = document.createElement('b');
          label.textContent = '先修：';
          prereq.append(label, document.createTextNode(sources.slice(0, 3).map(function (sourceId) { return (nodeById.get(sourceId) || {}).title || '前置知识'; }).join('；')));
          card.appendChild(prereq);
        }
        const questions = countNodeQuestions(node);
        const actions = document.createElement('div');
        actions.className = 'path-point-actions';
        const learn = document.createElement('button');
        learn.type = 'button';
        learn.textContent = status === 'done' ? '回顾知识' : '去学习';
        learn.addEventListener('click', function () { openLearningPathPoint(node, 'knowledge'); });
        const practice = document.createElement('button');
        practice.type = 'button';
        practice.className = 'path-primary';
        practice.textContent = questions ? '去做题 · ' + questions : '查看知识';
        practice.disabled = !questions;
        practice.addEventListener('click', function () { openLearningPathPoint(node, 'quiz'); });
        const complete = document.createElement('button');
        complete.type = 'button';
        complete.className = 'path-complete';
        complete.textContent = status === 'done' ? '已完成' : '标记完成';
        complete.disabled = status === 'done';
        complete.addEventListener('click', function () {
          state.map.pathProgress[id] = 'done';
          scheduleKnowledgeMapSave();
          renderLearningPath();
          el.pathStatus.textContent = '已将「' + node.title + '」标为已完成。';
        });
        actions.append(learn, practice, complete);
        card.appendChild(actions);
        points.appendChild(card);
      });
      body.appendChild(points);
      section.append(number, body);
      el.pathStages.appendChild(section);
    });
  }

`);

replaceExact("    el.pathAiOrganize.textContent = '整理中…';", "    el.pathAiOrganize.querySelector('span').textContent = 'AI 规划中…';");
replaceExact("      el.pathAiOrganize.textContent = 'AI 整理学习顺序';", "      el.pathAiOrganize.querySelector('span').textContent = 'AI 规划学习路径';");

replaceBetween('  function locateKnowledgeMapNode() {', '  function renderSourceView() {', `  async function showLearningPath(shouldScroll) {
    if (!confirmLeaveActiveExam() || !state.quiz) return;
    state.quiz.view = 'path';
    hideNonModuleViews();
    el.knowledgeMap.hidden = false;
    if (state.quiz.mapNavButton) {
      state.quiz.mapNavButton.classList.add('is-active');
      state.quiz.mapNavButton.setAttribute('aria-current', 'true');
    }
    el.railMap.classList.add('is-active');
    el.railMap.setAttribute('aria-current', 'true');
    el.pathStatus.textContent = '正在读取课件与学习进度…';
    await loadKnowledgeMapRecords(true);
    state.map.nodes = buildKnowledgeMapNodes(state.map.records);
    renderLearningPath();
    updateScore();
    if (shouldScroll) {
      el.knowledgeMap.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
      focusStudyTarget(el.knowledgeMap.querySelector('h3'));
    }
  }

  function setupLearningPath() {
    el.pathCourse.addEventListener('change', function () {
      state.map.pathCourseId = el.pathCourse.value;
      renderLearningPath();
    });
    el.pathAiOrganize.addEventListener('click', requestLearningPath);
    el.pathLocalOrder.addEventListener('click', function () {
      const deckId = state.map.pathCourseId;
      if (!deckId) return;
      delete state.map.learningPaths[deckId];
      ensureLocalLearningPath(deckId);
      scheduleKnowledgeMapSave();
      renderLearningPath();
      el.pathStatus.textContent = '已恢复课件顺序，之前的学习进度会保留。';
    });
  }

`);

html = html.replaceAll('showKnowledgeMap', 'showLearningPath');
html = html.replaceAll('setupKnowledgeMap', 'setupLearningPath');
replaceExact(`        state.map.positions = importedMap.positions;
        state.map.expandedSections = importedMap.expandedSections;
        state.map.customEdges = importedMap.customEdges;
        state.map.dismissedEdges = importedMap.dismissedEdges;
`, '');
replaceExact("catch (error) { mapImportWarning = ' 备份主体已恢复，但知识地图布局未能写入。'; }", "catch (error) { mapImportWarning = ' 备份主体已恢复，但学习路径未能写入。'; }");
replaceExact('包含知识点、题目、课件历史、复习进度、AI 对话、知识地图、单词本及旧版兼容数据；', '包含知识点、题目、课件历史、复习进度、AI 对话、学习路径、单词本及旧版兼容数据；');
fs.writeFileSync(file, html);
console.log('Removed knowledge-map UI logic and preserved learning paths');
