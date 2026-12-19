const $ = (selector) => document.querySelector(selector);
const labels = {present: 'Присутствует', absent: 'Отсутствует', late: 'Опоздал', excused: 'Уважительная'};
const STORAGE_KEY = 'otmetka-journal-v1';
const emptyState = () => ({discipline:'Моя дисциплина', groups:[], students:[], lessons:[], attendance:[]});
let state = null, groupId = null, lessonId = null, modalAction = null, queue = Promise.resolve();
const esc = (v) => String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const formatDate = (d, options = {day:'numeric', month:'long', year:'numeric'}) => new Date(`${d}T12:00:00`).toLocaleDateString('ru-RU', options);
const groupStudents = () => state.students.filter(s => s.group_id === groupId);
const groupLessons = () => state.lessons.filter(l => l.group_id === groupId).sort((a,b) => b.lesson_date.localeCompare(a.lesson_date) || b.id - a.id);
const currentLesson = () => state.lessons.find(l => l.id === lessonId);

function validState(s) {
  const validText = (x, required = true) => typeof x === 'string' && x.length <= 120 && (!required || !!x.trim());
  const id = x => Number.isSafeInteger(x) && x > 0;
  if (!s || typeof s !== 'object' || !validText(s.discipline) || !['groups','students','lessons','attendance'].every(k => Array.isArray(s[k]))) return false;
  const uniqueIds = items => items.every(x => x && id(x.id)) && new Set(items.map(x => x.id)).size === items.length;
  if (![s.groups,s.students,s.lessons].every(uniqueIds)) return false;
  if (!s.groups.every(g => validText(g.name)) || new Set(s.groups.map(g => g.name.trim().toLocaleLowerCase())).size !== s.groups.length) return false;
  if (!s.students.every(x => id(x.group_id) && s.groups.some(g => g.id === x.group_id) && validText(x.name))) return false;
  if (new Set(s.students.map(x => JSON.stringify([x.group_id,x.name]))).size !== s.students.length) return false;
  if (!s.lessons.every(x => id(x.group_id) && s.groups.some(g => g.id === x.group_id) && typeof x.lesson_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.lesson_date) && !Number.isNaN(Date.parse(x.lesson_date)) && new Date(x.lesson_date).toISOString().slice(0,10) === x.lesson_date && validText(x.topic, false))) return false;
  if (!s.attendance.every(a => a && Object.hasOwn(labels,a.status) && s.lessons.some(l => l.id === a.lesson_id && s.students.some(st => st.id === a.student_id && st.group_id === l.group_id)))) return false;
  return new Set(s.attendance.map(a => `${a.lesson_id}:${a.student_id}`)).size === s.attendance.length;
}
function persist(value) {
  try {localStorage.setItem(STORAGE_KEY, JSON.stringify(value));} catch {throw new Error('Не удалось сохранить данные в браузере. Проверьте доступность и свободное место хранилища.');}
}
function readState() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return emptyState();
  const value = JSON.parse(raw);
  if (!validState(value)) throw new Error('Сохранённые данные повреждены. Импортируйте резервную копию.');
  return value;
}
function change(path, data) {
  const next = structuredClone(state);
  const clean = (x, label, required = true) => {if (typeof x !== 'string' || (required && !x.trim()) || x.trim().length > 120) throw new Error(`Проверьте поле «${label}» (до 120 символов).`); return x.trim();};
  const nextId = items => Math.max(0, ...items.map(x => x.id)) + 1;
  const groupExists = id => next.groups.some(g => g.id === id);
  if (path === '/api/discipline') next.discipline = clean(data.name, 'название дисциплины');
  else if (path === '/api/groups') {
    const name = clean(data.name, 'название группы');
    if (next.groups.some(g => g.name.toLocaleLowerCase() === name.toLocaleLowerCase())) throw new Error('Такая группа уже существует.');
    next.groups.push({id:nextId(next.groups), name});
  } else if (path === '/api/students') {
    if (!groupExists(data.group_id) || !Array.isArray(data.names) || !data.names.length || data.names.length > 200) throw new Error('Добавьте от 1 до 200 студентов в существующую группу.');
    for (const raw of data.names) {const name = clean(raw, 'имя студента'); if (next.students.some(s => s.group_id === data.group_id && s.name === name)) throw new Error(`Студент «${name}» уже есть в группе.`); next.students.push({id:nextId(next.students), group_id:data.group_id, name});}
  } else if (path === '/api/lessons') {
    if (!groupExists(data.group_id)) throw new Error('Группа не найдена.');
    next.lessons.push({id:nextId(next.lessons), group_id:data.group_id, lesson_date:data.date, topic:clean(data.topic, 'тема', false)});
  } else if (path === '/api/attendance') {
    const lesson = next.lessons.find(l => l.id === data.lesson_id), student = next.students.find(s => s.id === data.student_id);
    if (!lesson || !student || lesson.group_id !== student.group_id || (data.status !== null && !Object.hasOwn(labels, data.status))) throw new Error('Не удалось изменить отметку.');
    next.attendance = next.attendance.filter(a => a.lesson_id !== data.lesson_id || a.student_id !== data.student_id);
    if (data.status) next.attendance.push({lesson_id:data.lesson_id, student_id:data.student_id, status:data.status});
  } else if (path === '/api/attendance/present-all') {
    const lesson = next.lessons.find(l => l.id === data.lesson_id); if (!lesson) throw new Error('Занятие не найдено.');
    next.attendance = next.attendance.filter(a => a.lesson_id !== data.lesson_id);
    next.students.filter(s => s.group_id === lesson.group_id).forEach(s => next.attendance.push({lesson_id:lesson.id, student_id:s.id, status:'present'}));
  } else if (path === '/api/students/delete') {
    next.students = next.students.filter(s => s.id !== data.id); next.attendance = next.attendance.filter(a => a.student_id !== data.id);
  } else if (path === '/api/lessons/delete') {
    next.lessons = next.lessons.filter(l => l.id !== data.id); next.attendance = next.attendance.filter(a => a.lesson_id !== data.id);
  } else if (path === '/api/groups/delete') {
    const studentIds = new Set(next.students.filter(s => s.group_id === data.id).map(s => s.id));
    const lessonIds = new Set(next.lessons.filter(l => l.group_id === data.id).map(l => l.id));
    next.groups = next.groups.filter(g => g.id !== data.id); next.students = next.students.filter(s => s.group_id !== data.id); next.lessons = next.lessons.filter(l => l.group_id !== data.id); next.attendance = next.attendance.filter(a => !studentIds.has(a.student_id) && !lessonIds.has(a.lesson_id));
  }
  if (!validState(next)) throw new Error('Проверьте введённые данные.');
  persist(next); return next;
}
function toast(message) {
  const el = $('#toast'); el.textContent = message; el.classList.add('visible');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.remove('visible'), 3500);
}
function update(path, data, after) {
  const task = queue.then(() => { state = change(path, data); if (after) after(); render(); });
  queue = task.catch(() => {});
  return task;
}
function selectValid() {
  if (!state.groups.some(g => g.id === groupId)) groupId = state.groups[0]?.id ?? null;
  if (!groupLessons().some(l => l.id === lessonId)) lessonId = groupLessons()[0]?.id ?? null;
}
function render() {
  selectValid();
  $('#discipline').textContent = state.discipline;
  $('#group-select').innerHTML = state.groups.length ? state.groups.map(g => `<option value="${g.id}" ${g.id === groupId ? 'selected' : ''}>${esc(g.name)}</option>`).join('') : '<option>Нет групп</option>';
  $('#group-select').disabled = !state.groups.length;
  const lessons = groupLessons();
  $('#lesson-select').innerHTML = lessons.length ? lessons.map(l => `<option value="${l.id}" ${l.id === lessonId ? 'selected' : ''}>${esc(formatDate(l.lesson_date))}${l.topic ? ` · ${esc(l.topic)}` : ''}</option>`).join('') : '<option>Нет занятий</option>';
  $('#lesson-select').disabled = !lessons.length;
  const students = groupStudents();
  const marks = new Map(state.attendance.filter(a => a.lesson_id === lessonId).map(a => [a.student_id, a.status]));
  const counts = Object.fromEntries(Object.keys(labels).map(k => [k, students.filter(s => marks.get(s.id) === k).length]));
  $('#stats').innerHTML = [ ['Присутствуют', counts.present, '✓', 'green'], ['Отсутствуют', counts.absent, '×', 'red'], ['Опоздали', counts.late, '◷', 'yellow'], ['Уважительная причина', counts.excused, '↗', 'blue'] ].map(([label, count, icon, color]) => `<div class="stat"><div class="stat-label">${label}<span class="stat-icon ${color}">${icon}</span></div><strong class="stat-value">${count}</strong><span class="stat-note">${lessonId ? 'на выбранном занятии' : 'выберите занятие'}</span></div>`).join('');
  $('#student-count').textContent = students.length;
  $('#roster-subtitle').textContent = !groupId ? 'Выберите группу, чтобы начать.' : !lessonId ? 'Создайте занятие, чтобы отметить посещаемость.' : `Отмечено ${students.filter(s => marks.has(s.id)).length} из ${students.length} · ${formatDate(currentLesson().lesson_date)}`;
  $('#student-list').innerHTML = students.map(s => {
    const initials = s.name.trim().split(/\s+/).slice(0,2).map(x => x[0]).join('').toUpperCase();
    return `<tr><td><div class="student-name"><span class="avatar">${esc(initials)}</span><span>${esc(s.name)}</span></div></td><td><div class="status-options">${Object.entries(labels).map(([key,label]) => `<button class="status ${key} ${marks.get(s.id) === key ? 'selected' : ''}" data-student="${s.id}" data-status="${key}" aria-pressed="${marks.get(s.id) === key}" ${!lessonId ? 'disabled' : ''}>${label}</button>`).join('')}</div></td><td><button class="icon-button row-delete" data-delete-student="${s.id}" title="Удалить студента" aria-label="Удалить студента ${esc(s.name)}">×</button></td></tr>`;
  }).join('');
  const empty = $('#empty'); empty.hidden = students.length > 0;
  empty.innerHTML = !groupId ? '<strong>Начните с создания группы</strong>Добавьте группу, а затем студентов и первое занятие.' : '<strong>В группе пока нет студентов</strong>Добавьте список студентов, чтобы начать вести журнал.';
  $('#add-lesson').disabled = !groupId; $('#add-students').disabled = !groupId;
  $('#mark-all').disabled = !lessonId || !students.length; $('#delete-lesson').disabled = !lessonId; $('#delete-group').disabled = !groupId;
}
function showModal(title, description, fields, action, submit = 'Сохранить') {
  $('#modal-title').textContent = title; $('#modal-description').textContent = description;
  $('#modal-fields').innerHTML = fields; $('#form-error').textContent = ''; $('#submit-modal').textContent = submit;
  modalAction = action; $('#modal').showModal();
  setTimeout(() => $('#modal-fields input, #modal-fields textarea, #modal-fields select')?.focus(), 0);
}
$('#today').textContent = formatDate(today(), {day:'numeric', month:'long', year:'numeric'});
$('#group-select').addEventListener('change', e => {groupId = Number(e.target.value); lessonId = null; render();});
$('#lesson-select').addEventListener('change', e => {lessonId = Number(e.target.value); render();});
$('#add-group').onclick = () => showModal('Новая группа', 'Создайте группу, чтобы добавить студентов и занятия.', '<label>Название группы<input name="name" placeholder="Например, ИС-101" maxlength="120" required></label>', async data => {
  const before = new Set(state.groups.map(g => g.id));
  await update('/api/groups', {name:data.get('name')}, () => {groupId = state.groups.find(g => !before.has(g.id))?.id; lessonId = null;});
});
$('#edit-discipline').onclick = () => showModal('Название дисциплины', 'Это название будет отображаться в вашем журнале.', `<label>Дисциплина<input name="name" value="${esc(state.discipline)}" maxlength="120" required></label>`, data => update('/api/discipline', {name:data.get('name')}));
$('#add-students').onclick = () => showModal('Добавить студентов', 'Введите имена студентов, каждое с новой строки.', '<label>Список студентов<textarea name="names" placeholder="Иванов Иван&#10;Петрова Анна&#10;Сидоров Максим" required></textarea></label>', data => update('/api/students', {group_id:groupId, names:data.get('names').split(/\r?\n/).map(x => x.trim()).filter(Boolean)}), 'Добавить');
$('#add-lesson').onclick = () => showModal('Новое занятие', 'Создайте занятие для выбранной группы.', `<label>Дата<input type="date" name="date" value="${today()}" required></label><label>Тема <span style="color:#a7b0a7;font-weight:400">— необязательно</span><input name="topic" maxlength="120" placeholder="Например, введение в дисциплину"></label>`, async data => {
  const before = new Set(state.lessons.map(l => l.id));
  await update('/api/lessons', {group_id:groupId, date:data.get('date'), topic:data.get('topic')}, () => {lessonId = state.lessons.find(l => !before.has(l.id))?.id;});
}, 'Создать занятие');
$('#modal-form').onsubmit = async e => {e.preventDefault(); const submit = $('#submit-modal'); submit.disabled = true; $('#form-error').textContent = ''; try {await modalAction(new FormData(e.target)); $('#modal').close();} catch (error) {$('#form-error').textContent = error.message;} finally {submit.disabled = false;}};
$('#close-modal').onclick = $('#cancel-modal').onclick = () => $('#modal').close();
$('#modal').addEventListener('click', e => {if (e.target === $('#modal')) $('#modal').close();});
$('#student-list').addEventListener('click', e => {
  const status = e.target.closest('[data-status]');
  if (status) {const student = Number(status.dataset.student), value = status.dataset.status, lesson = lessonId;
    const old = state.attendance.find(a => a.lesson_id === lesson && a.student_id === student)?.status;
    update('/api/attendance', {lesson_id:lesson, student_id:student, status:old === value ? null : value}).catch(error => toast(error.message));}
  const del = e.target.closest('[data-delete-student]');
  if (del) {const id = Number(del.dataset.deleteStudent), student = state.students.find(s => s.id === id); if (confirm(`Удалить студента «${student.name}» и все его отметки?`)) update('/api/students/delete', {id}).catch(error => toast(error.message));}
});
$('#mark-all').onclick = () => {if (confirm('Отметить всех студентов присутствующими? Существующие отметки этого занятия будут заменены.')) update('/api/attendance/present-all', {lesson_id:lessonId}).catch(error => toast(error.message));};
$('#delete-lesson').onclick = () => {if (confirm('Удалить занятие и все его отметки?')) update('/api/lessons/delete', {id:lessonId}).catch(error => toast(error.message));};
$('#delete-group').onclick = () => {if (confirm('Удалить группу, всех её студентов, занятия и отметки?')) update('/api/groups/delete', {id:groupId}).catch(error => toast(error.message));};
$('#export-data').onclick = () => {const blob = new Blob([JSON.stringify({format:'otmetka-v1', exported_at:new Date().toISOString(), data:state}, null, 2)], {type:'application/json'}); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `otmetka-${today()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);};
$('#import-data').onclick = () => $('#import-file').click();
$('#import-file').onchange = async e => {const file = e.target.files[0]; if (!file) return; try {if (file.size > 5_000_000) throw new Error('Файл слишком большой (максимум 5 МБ).'); const backup = JSON.parse(await file.text()); if (backup.format !== 'otmetka-v1' || !validState(backup.data)) throw new Error('Файл не является корректной копией журнала.'); if (confirm('Заменить текущий журнал данными из файла? Сначала экспортируйте текущие данные, если они вам нужны.')) {persist(backup.data); state = backup.data; groupId = lessonId = null; document.querySelectorAll('button').forEach(button => button.disabled = false); render(); toast('Журнал восстановлен из файла.');}} catch (error) {toast(error instanceof SyntaxError ? 'Не удалось прочитать файл.' : error.message);} finally {e.target.value = '';}};
window.addEventListener('storage', e => {if (e.key === STORAGE_KEY) {try {state = readState(); render();} catch (error) {toast(error.message);}}});
try {state = readState(); render();} catch (error) {state = emptyState(); render(); toast('Не удалось прочитать данные. Восстановите журнал из резервной копии.'); document.querySelectorAll('.app-shell button:not(#import-data):not(#logout)').forEach(button => button.disabled = true);}
