import {
  lessonKey, loadLessons, maxNoteLength, readLesson, saveLesson,
  schoolOf, schools, statuses, subjectOf,
} from './data.js';

const byId = (id) => document.getElementById(id);
const frontendRoot = new URL('./', import.meta.url);
const courseRoot = new URL('course/', frontendRoot);
const lectureSourceBase = new URL('https://justin-hg.github.io/ai-skill-course/learn/');
let activeSchool = 'ai';
const defaultLesson = 'ai-agent/01-communicate/zero-barrier-discovery/';
const phasePreferencesKey = 'academy.records.v1.phase-groups';
const phasePreferences = new Map();
try {
  const saved = JSON.parse(localStorage.getItem(phasePreferencesKey));
  for (const phase of new Set([...schools.values()].flatMap((school) => school.phases))) {
    if (typeof saved?.[phase] === 'boolean') phasePreferences.set(phase, saved[phase]);
  }
} catch {
  // Showing the current phase is the fallback when storage is unavailable.
}
let lectureSnapshot;
const note = byId('note');
const status = byId('status');
const drafts = new Map();
const results = new Map();
let lessons = [];
let activeLesson;
let storageIssue = '';
let routeIssue = '';

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function link(text, href) {
  const node = element('a', text);
  node.href = href;
  return node;
}

function addOptions(select, entries) {
  for (const [value, label] of entries) select.add(new Option(label, value));
}

function refreshNotice() {
  const notice = byId('notice');
  notice.textContent = [routeIssue, storageIssue].filter(Boolean).join(' ');
  notice.hidden = !notice.textContent;
}

function readStorage() {
  storageIssue = '';
  for (const { slug } of lessons) {
    try {
      results.set(slug, readLesson(slug));
    } catch {
      results.delete(slug);
      storageIssue = '部分学习记录无法读取。受影响的课程会保留原记录，等存储恢复后再保存。';
    }
  }
  refreshNotice();
}

function lessonHref(slug) {
  return new URL(slug, courseRoot);
}

function renderCatalog() {
  const activePhase = byId('phase-filter').value;
  const query = byId('search').value.trim().toLowerCase();
  const module = byId('subject').value;
  const filter = byId('status-filter').value;
  const { phases, subjects } = schools.get(activeSchool);
  const schoolLessons = lessons.filter((lesson) => schoolOf(lesson) === activeSchool);
  const matches = schoolLessons.filter((lesson) =>
    (!activePhase || lesson.phase === activePhase) && (!module || subjectOf(lesson) === module) &&
    (!filter || results.get(lesson.slug)?.status === filter) &&
    (!query || (lesson.title + ' ' + lesson.slug).toLowerCase().includes(query))
  );
  const filtering = Boolean(activePhase || query || module || filter);
  byId('count').textContent = matches.length
    ? (filtering ? matches.length + ' / ' + schoolLessons.length : schoolLessons.length) + ' 门课'
    : '没有匹配的课程。';
  const contents = document.createDocumentFragment();
  for (const phase of phases) {
    const group = matches.filter((lesson) => lesson.phase === phase);
    if (!group.length) continue;
    const list = element('ul', '');
    for (const lesson of group) {
      const item = element('li', '');
      const entry = link('', lessonHref(lesson.slug));
      entry.dataset.lesson = lesson.slug;
      if (activeLesson?.slug === lesson.slug) entry.setAttribute('aria-current', 'true');
      entry.title = lesson.title + ' · ' + subjects.get(subjectOf(lesson));
      const title = element('span', lesson.title);
      title.className = 'catalog-title';
      entry.append(title);
      if (lesson.common) {
        const badge = element('span', '常用');
        badge.className = 'common-course';
        entry.append(badge);
      }
      const progress = results.get(lesson.slug)?.status;
      if (progress !== statuses[0]) entry.append(element('small', progress ?? '记录不可读'));
      item.append(entry);
      list.append(item);
    }
    const section = element('details', '');
    section.className = 'phase-group';
    section.open = filtering || (phasePreferences.get(phase) ?? (phase === activeLesson?.phase));
    const summary = element('summary', phase);
    summary.addEventListener('click', () => {
      if (filtering) return;
      phasePreferences.set(phase, !section.open);
      try {
        localStorage.setItem(phasePreferencesKey, JSON.stringify(Object.fromEntries(phasePreferences)));
      } catch {
        // The current page still remembers the selection.
      }
    });
    section.append(summary, list);
    contents.append(section);
  }
  byId('catalog').replaceChildren(contents);
}

function renderEditor() {
  const saved = results.get(activeLesson.slug);
  const draft = drafts.get(activeLesson.slug);
  note.value = draft?.note ?? saved?.note ?? '';
  status.value = draft?.status ?? saved?.status ?? statuses[0];
  byId('save-message').textContent = draft ? '有未保存的修改。' : '';
}

const lectureTags = new Set([
  'A', 'BLOCKQUOTE', 'BR', 'CODE', 'DETAILS', 'DIV', 'EM', 'FIGCAPTION', 'FIGURE',
  'H2', 'H3', 'H4', 'H5', 'H6', 'HR', 'LI', 'OL', 'P', 'PRE', 'SPAN',
  'STRONG', 'SUMMARY', 'TABLE', 'TBODY', 'TD', 'TH', 'THEAD', 'TR', 'UL',
]);

function demoPanel(frame) {
  const panel = element('div', '');
  panel.className = 'demo-panel';
  const stage = element('div', '');
  stage.className = 'demo-stage';
  const fullscreen = element('button', '⛶');
  fullscreen.type = 'button';
  const setFullLabel = (label) => {
    fullscreen.setAttribute('aria-label', label);
    fullscreen.title = label;
  };
  setFullLabel('全屏看');
  const compact = () => {
    stage.classList.remove('demo-enlarged');
    setFullLabel('全屏看');
  };
  fullscreen.addEventListener('click', async () => {
    if (stage.classList.contains('demo-enlarged')) {
      compact();
      return;
    }
    if (document.fullscreenElement === stage) {
      await document.exitFullscreen();
      return;
    }
    try {
      await stage.requestFullscreen();
    } catch {
      stage.classList.add('demo-enlarged');
      setFullLabel('退出全屏');
    }
  });
  stage.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && stage.classList.contains('demo-enlarged')) compact();
  });
  stage.addEventListener('fullscreenchange', () => {
    setFullLabel(document.fullscreenElement === stage ? '退出全屏' : '全屏看');
  });
  const controls = element('div', '');
  controls.className = 'demo-controls';
  const replay = element('button', '↻');
  replay.type = 'button';
  replay.setAttribute('aria-label', '重播');
  replay.title = '重播';
  replay.addEventListener('click', () => { frame.src = frame.src; });
  controls.append(fullscreen, replay);
  stage.append(frame, controls);
  const footer = element('div', '');
  footer.className = 'demo-footer';
  panel.append(stage, footer);
  return panel;
}

function copyControl(text, preview) {
  const button = element('button', '复制');
  button.type = 'button';
  button.setAttribute('aria-label', '一键复制口令');
  const icon = element('span', '');
  icon.className = 'copy-icon';
  icon.setAttribute('aria-hidden', 'true');
  button.prepend(icon);
  const message = element('span', '');
  message.className = 'copy-feedback';
  message.setAttribute('role', 'status');
  button.addEventListener('click', async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(text);
      message.textContent = '已复制';
    } catch {
      const disclosure = preview.closest('details');
      if (disclosure) disclosure.open = true;
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(preview);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      message.textContent = '请按 Ctrl+C 复制选中的口令';
    }
  });
  const actions = element('div', '');
  actions.className = 'copy-actions';
  actions.append(message, button);
  return actions;
}

function promptRow(title, text, preview) {
  const row = element('div', '');
  row.className = 'prompt-card';
  const details = element('details', '');
  details.open = true;
  details.append(element('summary', title), preview);
  row.append(details, copyControl(text, preview));
  return row;
}

function separateListExplanations(list) {
  for (const item of list.children) {
    const content = item.firstElementChild?.matches('p') ? item.firstElementChild : item;
    const label = content.firstElementChild;
    if (!label?.matches('strong')) continue;

    const english = label.firstChild;
    const chinese = english?.nodeName === 'CODE' &&
      english.nextSibling?.textContent.match(/^\s*（(.+)）\s*$/)?.[1];
    if (chinese) label.replaceChildren(chinese + '（', english, '）');

    const explanation = label.nextSibling;
    if (explanation?.nodeType === Node.TEXT_NODE) {
      explanation.textContent = explanation.textContent.replace(/^\s*[：:]\s*/, '');
    }
    label.after(element('br', ''));
  }
}

function takeGlossary(fragment) {
  const heading = [...fragment.querySelectorAll('h2, h3')].find((item) =>
    /^(?:只记.*词|.*核心词白话拆解|专业术语)/.test(item.textContent.trim()));
  const wrapper = heading?.parentElement;
  const terms = wrapper?.nextElementSibling;
  if (!terms?.matches('ul, ol')) return null;

  const section = element('section', '');
  section.className = 'lecture-glossary';
  heading.textContent = '专业术语';
  const list = element('ol', '');
  list.append(...terms.children);
  separateListExplanations(list);
  section.append(wrapper, list);
  terms.remove();
  return section;
}

function takePrompts(fragment, examples = []) {
  const heading = [...fragment.querySelectorAll('h2')].find((item) => /本课.*口令|实战口令/.test(item.textContent));
  if (!heading && !examples.length) return null;

  const section = element('section', '');
  section.className = 'prompt-cards';
  const sectionTitle = element('h2', '实战口令');
  if (heading) sectionTitle.id = heading.id;
  section.append(sectionTitle);
  for (const { title, text } of examples) {
    section.append(promptRow(title, text, element('p', text)));
  }
  if (!heading) return section;

  const wrapper = heading.parentElement;
  const parts = [];
  for (let next = wrapper.nextElementSibling; next &&
       !next.matches('details, h2, h3') && !next.querySelector('h2, h3'); next = next.nextElementSibling) {
    parts.push(next);
  }

  const blocks = parts.flatMap((part) => part.matches('pre') ? [part] : [...part.querySelectorAll('pre')]);
  for (const [index, block] of blocks.entries()) {
    const lines = [...block.querySelectorAll('.code-line')];
    const text = lines.length ? lines.map((line) => line.textContent).join('\n') : block.textContent;
    if (!text.trim()) continue;
    const title = blocks.length > 1 ? '口令 ' + (index + 1) : examples.length ? '两步合并口令' : '口令正文';
    const row = promptRow(title, text, block.cloneNode(true));
    if (parts.includes(block)) parts[parts.indexOf(block)] = row;
    block.replaceWith(row);
  }
  wrapper.remove();
  section.append(...parts);
  return section;
}

function layoutLecture(fragment, lesson) {
  const intro = [];
  if (lesson.takeaway) {
    for (const paragraph of [...fragment.children]) {
      if (!paragraph.matches('p')) break;
      intro.push(paragraph);
      paragraph.remove();
    }
  }

  const demo = fragment.querySelector('.demo-panel');
  const glossary = takeGlossary(fragment);
  const prompts = takePrompts(fragment, lesson.promptCards);
  const advanced = [...fragment.children].filter((node) => node.matches('details'));
  advanced.forEach((node) => node.remove());

  const layout = document.createDocumentFragment();
  if (lesson.takeaway) {
    const takeaway = element('p', lesson.takeaway);
    takeaway.className = 'lecture-takeaway';
    layout.append(takeaway);
  }
  if (demo) layout.append(demo.closest('figure') ?? demo);
  if (glossary) layout.append(glossary);
  for (const list of [...fragment.children].filter((child) => child.matches('ol, ul'))) {
    separateListExplanations(list);
  }
  layout.append(fragment);
  if (prompts) layout.append(prompts);
  layout.append(...advanced);
  if (intro.length) {
    const background = element('details', '');
    background.className = 'lecture-background';
    background.append(element('summary', '原讲义导读'), ...intro);
    layout.append(background);
  }
  return layout;
}

function lectureFragment(html, lesson) {
  const source = document.createElement('template');
  // Discard the published theme’s inline styles before parsing under the local CSP.
  source.innerHTML = html.replace(/<[^>]+>/g, (tag) => tag.replace(/\sstyle\s*=\s*(?:"[^"]*"|'[^']*')/gi, ''));
  for (const extra of source.content.querySelectorAll('.sl-anchor-link, .sr-only, .copy, .widget-fs-btn')) extra.remove();
  for (const node of source.content.querySelectorAll('*')) {
    if (!lectureTags.has(node.tagName)) {
      node.remove();
      continue;
    }
    const demo = node.dataset.lectureDemo;
    if (node.tagName === 'DIV' && demo && /^[a-z0-9-]+$/.test(demo)) {
      const frame = document.createElement('iframe');
      frame.src = new URL('./demos/' + demo + '.html', import.meta.url);
      frame.title = node.getAttribute('aria-label') || '课堂演示';
      frame.loading = 'lazy';
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.className = 'lecture-demo';
      node.replaceWith(demoPanel(frame));
      continue;
    }
    const url = node.getAttribute('href');
    const id = node.id;
    const codeLine = node.classList.contains('ec-line');
    for (const { name } of [...node.attributes]) node.removeAttribute(name);
    if (id) node.id = 'lecture-' + id;
    if (codeLine) node.className = 'code-line';
    if (node.tagName !== 'A' || !url) continue;
    if (url.startsWith('#')) {
      node.setAttribute('href', '#lecture-' + url.slice(1));
      continue;
    }
    try {
      const target = new URL(url, new URL(lesson.slug, lectureSourceBase));
      if (!['https:', 'http:'].includes(target.protocol)) continue;
      if (target.origin === lectureSourceBase.origin && target.pathname.startsWith(lectureSourceBase.pathname)) {
        const slug = target.pathname.slice(lectureSourceBase.pathname.length).replace(/\/?$/, '/');
        if (lessons.some((entry) => entry.slug === slug)) {
          node.href = lessonHref(slug);
          if (target.hash) node.hash = 'lecture-' + target.hash.slice(1);
        } else {
          node.replaceWith(...node.childNodes);
        }
      } else {
        node.href = target;
        node.target = '_blank';
        node.rel = 'noopener noreferrer';
      }
    } catch {
      // A malformed source link stays as readable text.
    }
  }
  return layoutLecture(source.content, lesson);
}

async function renderLecture(lesson) {
  const section = byId('lecture');
  section.textContent = '正在打开讲义…';
  try {
    lectureSnapshot ??= fetch(new URL('./course-content.json', import.meta.url))
      .then((response) => {
        if (!response.ok) throw new Error('讲义资料暂不可用');
        return response.json();
      }).catch((error) => {
        lectureSnapshot = undefined;
        throw error;
      });
    const snapshot = await lectureSnapshot;
    if (activeLesson !== lesson) return;
    if (!Object.hasOwn(snapshot, lesson.slug) || typeof snapshot[lesson.slug] !== 'string') {
      throw new Error('未找到本课讲义');
    }
    section.replaceChildren(lectureFragment(snapshot[lesson.slug], lesson));
    if (location.hash.startsWith('#lecture-')) {
      const id = decodeURIComponent(location.hash.slice(1));
      document.getElementById(id)?.scrollIntoView();
    }
  } catch {
    if (activeLesson === lesson) section.textContent = '讲义暂时无法读取，请刷新页面重试。';
  }
}

function openLesson(lesson, focus = false) {
  activeLesson = lesson;
  byId('empty').hidden = Boolean(lesson);
  byId('record').hidden = !lesson;
  if (!lesson) return;
  setSchool(schoolOf(lesson));
  document.title = lesson.title + ' · ' + schools.get(activeSchool).title;
  byId('lesson-title').textContent = lesson.title;
  byId('notes-panel').open = ['#notes', '#notes-panel'].includes(location.hash);
  renderLecture(lesson);
  renderEditor();
  if (focus) byId('lesson-title').focus();
}

function openRoute() {
  const query = new URLSearchParams(location.search);
  const pathSlug = location.pathname.startsWith(courseRoot.pathname)
    ? location.pathname.slice(courseRoot.pathname.length).replace(/index\.html$/, '').replace(/\/?$/, '/')
    : '';
  const slug = pathSlug || query.get('lesson');
  const requested = Boolean(pathSlug) || query.has('lesson');
  const routeSlug = slug ? slug.replace(/\/?$/, '/') : defaultLesson;
  const found = lessons.find((item) => item.slug === routeSlug);
  const lesson = found ?? (!requested ? lessons[0] : undefined);
  byId('empty').textContent = '请从课程目录选择一门课。';
  routeIssue = requested && !lesson ? '未找到这个课程或关卡。' : '';
  refreshNotice();
  if (lesson !== activeLesson) openLesson(lesson);
  renderCatalog();
}

function captureDraft() {
  const slug = activeLesson.slug;
  const saved = results.get(slug);
  if (saved?.note === note.value && saved.status === status.value) {
    drafts.delete(slug);
    byId('save-message').textContent = '';
    return;
  }
  const current = drafts.get(slug);
  drafts.set(slug, { note: note.value, status: status.value, base: current?.base ?? saved });
  byId('save-message').textContent = '有未保存的修改。';
}

function setSchool(id) {
  const toggle = byId('school-toggle');
  if (id === activeSchool && toggle.dataset.school === id) return;
  activeSchool = id;
  const school = schools.get(id);
  toggle.dataset.school = id;
  toggle.textContent = school.title;
  for (const option of byId('schools').querySelectorAll('button')) {
    option.setAttribute('aria-pressed', String(option.dataset.school === id));
  }
  const phaseFilter = byId('phase-filter');
  const subjectFilter = byId('subject');
  phaseFilter.replaceChildren();
  subjectFilter.replaceChildren();
  addOptions(phaseFilter, [['', '全部阶段'], ...school.phases.map((phase) => [phase, phase])]);
  addOptions(subjectFilter, [['', '全部课程线'], ...school.subjects]);
}

function initSchoolPicker() {
  const toggle = byId('school-toggle');
  const menu = byId('schools');
  const setOpen = (open) => {
    menu.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  };
  for (const [id, school] of schools) {
    const option = element('button', school.title);
    option.type = 'button';
    option.dataset.school = id;
    option.addEventListener('click', () => {
      setOpen(false);
      toggle.focus();
      if (activeSchool === id) return;
      const lesson = lessons.find((entry) => schoolOf(entry) === id);
      if (!lesson) return;
      byId('search').value = '';
      byId('status-filter').value = '';
      history.pushState(null, '', lessonHref(lesson.slug));
      openRoute();
      window.scrollTo(0, 0);
    });
    menu.append(option);
  }
  setSchool(activeSchool);
  toggle.addEventListener('click', () => setOpen(menu.hidden));
  document.addEventListener('click', (event) => {
    if (!toggle.parentElement.parentElement.contains(event.target)) setOpen(false);
  });
  toggle.closest('.school-picker').addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || menu.hidden) return;
    setOpen(false);
    toggle.focus();
  });
}

function initReadingLayout() {
  const layout = byId('reading-layout');
  const sidebar = byId('course-sidebar');
  const toggle = byId('catalog-toggle');
  const separator = byId('catalog-resize');
  const prefKey = 'academy.records.v1.reading-layout';
  let preferences = { collapsed: false, width: 28 };
  const narrow = matchMedia('(max-width: 760px)');
  let mobileExpanded = false;
  let dragPointer;
  try {
    const saved = JSON.parse(localStorage.getItem(prefKey));
    if (saved && typeof saved.collapsed === 'boolean' && Number.isFinite(saved.width)) preferences = saved;
  } catch {
    // Sidebar controls also work when local preferences cannot be loaded.
  }
  const savePreferences = () => {
    try { localStorage.setItem(prefKey, JSON.stringify(preferences)); } catch { /* Optional preference. */ }
  };
  const render = () => {
    const collapsed = narrow.matches ? !mobileExpanded : preferences.collapsed;
    sidebar.hidden = collapsed;
    separator.hidden = collapsed;
    layout.classList.toggle('catalog-collapsed', collapsed);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    const label = collapsed ? '展开目录' : '收起目录';
    toggle.setAttribute('aria-label', label);
    toggle.title = label + '（[）';
    layout.style.setProperty('--catalog-width', preferences.width + '%');
    separator.setAttribute('aria-valuenow', String(preferences.width));
  };
  const resize = (width) => {
    preferences.width = Math.max(16, Math.min(60, Math.round(width)));
    render();
  };
  const toggleSidebar = () => {
    if (narrow.matches) mobileExpanded = !mobileExpanded;
    else {
      preferences.collapsed = !preferences.collapsed;
      savePreferences();
    }
    render();
  };
  toggle.addEventListener('click', toggleSidebar);
  narrow.addEventListener('change', render);
  document.addEventListener('keydown', (event) => {
    if (event.key !== '[' || event.altKey || event.ctrlKey || event.metaKey ||
        event.target.closest?.('input, select, textarea, [contenteditable]')) return;
    event.preventDefault();
    toggleSidebar();
    toggle.focus();
  });
  separator.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    dragPointer = event.pointerId;
    layout.classList.add('resizing');
    separator.focus();
  });
  window.addEventListener('pointermove', (event) => {
    if (event.pointerId !== dragPointer) return;
    const bounds = layout.getBoundingClientRect();
    resize(100 * (event.clientX - bounds.left) / bounds.width);
  });
  const endDrag = (event) => {
    if (event.pointerId !== dragPointer) return;
    dragPointer = undefined;
    layout.classList.remove('resizing');
    savePreferences();
  };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  separator.addEventListener('keydown', (event) => {
    const widths = {
      ArrowLeft: preferences.width - 2, ArrowRight: preferences.width + 2, Home: 16, End: 60,
    };
    if (!Object.hasOwn(widths, event.key)) return;
    event.preventDefault();
    resize(widths[event.key]);
    savePreferences();
  });
  resize(preferences.width);
}

async function init() {
  initReadingLayout();
  try {
    lessons = await loadLessons();
  } catch {
    byId('count').textContent = '无法读取课程清单，请刷新重试。';
    return;
  }
  initSchoolPicker();
  addOptions(byId('status-filter'), [['', '全部状态'], ...statuses.map((value) => [value, value])]);
  addOptions(status, statuses.map((value) => [value, value]));
  note.maxLength = maxNoteLength;

  byId('catalog').addEventListener('click', (event) => {
    const entry = event.target.closest('a[data-lesson]');
    if (!entry || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    history.pushState(null, '', entry.href);
    routeIssue = '';
    refreshNotice();
    if (matchMedia('(max-width: 760px)').matches) byId('catalog-toggle').click();
    openLesson(lessons.find(({ slug }) => slug === entry.dataset.lesson), true);
    renderCatalog();
  });
  const showFilterResults = () => {
    if (byId('course-sidebar').hidden) byId('catalog-toggle').click();
    renderCatalog();
  };
  byId('search').addEventListener('input', showFilterResults);
  for (const id of ['phase-filter', 'subject', 'status-filter']) {
    byId(id).addEventListener('change', showFilterResults);
  }
  const filters = byId('catalog-filters');
  const filterSummary = filters.querySelector('summary');
  document.addEventListener('click', (event) => {
    if (filters.open && !filters.contains(event.target)) filters.open = false;
  });
  filters.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      filters.open = false;
      filterSummary.focus();
    }
  });
  byId('notes').addEventListener('input', captureDraft);
  byId('notes').addEventListener('submit', (event) => {
    event.preventDefault();
    const { slug } = activeLesson;
    const message = byId('save-message');
    if (note.value.length > maxNoteLength) {
      message.textContent = '笔记过长，请缩短后再保存。';
      return;
    }
    try {
      const latest = readLesson(slug);
      const draft = drafts.get(slug);
      if (draft && (latest.note !== draft.base?.note || latest.status !== draft.base?.status)) {
        drafts.set(slug, { ...draft, base: latest });
        message.textContent = '另一窗口更新了这门课。草稿仍在此页，再点一次保存可覆盖。';
        return;
      }
      const record = { note: note.value, status: status.value };
      saveLesson(slug, record);
      results.set(slug, record);
      drafts.delete(slug);
      message.textContent = '已保存到当前浏览器。';
      renderCatalog();
    } catch {
      message.textContent = '保存失败，草稿仍在此页。请检查浏览器存储后再试。';
    }
  });
  window.addEventListener('storage', (event) => {
    if (event.key === null || event.key.startsWith('academy.records.v1.lesson:')) {
      readStorage();
      if (activeLesson && (event.key === null || event.key === lessonKey(activeLesson.slug))) renderEditor();
      renderCatalog();
    }
  });
  window.addEventListener('popstate', openRoute);
  readStorage();
  openRoute();
}

init();
