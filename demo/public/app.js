const list = document.getElementById('todo-list');
const form = document.getElementById('add-form');
const input = document.getElementById('new-title');
const errorBox = document.getElementById('error');

function render(todos) {
  list.replaceChildren(...todos.map(t => Object.assign(document.createElement('li'), { textContent: t.title })));
  document.getElementById('todo-count').textContent = String(todos.length);
}

async function load() {
  const res = await fetch('/api/todos');
  render(await res.json());
}

form.addEventListener('submit', async e => {
  e.preventDefault();
  const res = await fetch('/api/todo', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: input.value }),
  });
  if (!res.ok) {
    errorBox.textContent = 'Could not add todo';
    errorBox.hidden = false;
    console.error('Failed to add todo: HTTP ' + res.status);
    return;
  }
  input.value = '';
  await load();
});

load();
