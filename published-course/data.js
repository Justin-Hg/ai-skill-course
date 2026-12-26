export const phases = ['问清问题', '商定方案', '交代执行', '验收反馈'];
const audiovisualPhases = ['分镜运镜与摄影光影', '角色表演与口型细节', '四轨分轨与人声混音', '跨镜拼缝与成片收口'];
export const schools = new Map([
  ['ai', { title: 'AI 技能学堂', phases, subjects: new Map([
    ['playbook', 'AI 工程标准工作流'], ['ai-agent', 'AI 协作与工程方法'], ['github-guide', 'Git 与 GitHub 工程'],
  ]) }],
  ['anime', { title: '视听语言学堂', phases: audiovisualPhases, subjects: new Map([['anime', '视听语言']]) }],
]);
export const subjectOf = (lesson) => lesson.slug.split('/')[0];
export const schoolOf = (lesson) => [...schools].find(([, school]) => school.subjects.has(subjectOf(lesson)))?.[0];
export const statuses = ['未记录', '学习中', '已掌握'];
export const maxNoteLength = 16000;
const lessonPrefix = 'academy.records.v1.lesson:';
const slugPattern = /^(?:[a-z0-9-]+\/){2,3}$/;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasKeys(value, keys) {
  return isObject(value) && Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key));
}

async function loadJson(filename) {
  const response = await fetch(new URL(filename, import.meta.url));
  if (!response.ok) throw new Error('资料读取失败');
  return response.json();
}

export async function loadLessons() {
  const lessons = await loadJson('./lessons.json');
  if (!Array.isArray(lessons) || lessons.some((lesson) =>
    !slugPattern.test(lesson.slug) || typeof lesson.title !== 'string' ||
    !schools.get(schoolOf(lesson))?.phases.includes(lesson.phase)
  ) || new Set(lessons.map(({ slug }) => slug)).size !== lessons.length) {
    throw new Error('课程清单无效');
  }
  return lessons;
}

export function lessonKey(slug) {
  return lessonPrefix + slug;
}

export function readLesson(slug) {
  const raw = localStorage.getItem(lessonKey(slug));
  if (raw === null) return { status: statuses[0], note: '' };
  const record = JSON.parse(raw);
  if (!hasKeys(record, ['status', 'note']) || !statuses.includes(record.status) ||
      typeof record.note !== 'string' || record.note.length > maxNoteLength) {
    throw new Error('课程记录无效');
  }
  return record;
}

export function saveLesson(slug, record) {
  localStorage.setItem(lessonKey(slug), JSON.stringify(record));
}
