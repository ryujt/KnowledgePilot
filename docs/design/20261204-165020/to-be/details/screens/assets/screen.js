const scenes = [...document.querySelectorAll('[data-scene]')];
const preview = document.querySelector('#preview');
let lastScene;

function showScene() {
  const id = location.hash.slice(1);
  const selected = scenes.find(scene => scene.id === id) || scenes[0];
  scenes.forEach(scene => { scene.hidden = scene !== selected; });
  if (selected.id === 'archived' && ['delete-current', 'delete'].includes(lastScene)) {
    const title = lastScene === 'delete-current' ? '출장비 정산 지침.md' : '구 출장 안내.md';
    document.querySelectorAll('[data-archived-name]').forEach(node => { node.textContent = title; });
  }
  preview.value = selected.id;
  lastScene = selected.id;
}

preview.addEventListener('change', () => { location.hash = preview.value; });
window.addEventListener('hashchange', showScene);
showScene();

const composer = document.querySelector('#composer');
if (composer) {
  const message = document.querySelector('#input');
  const upload = document.querySelector('#upload');
  const attachmentName = document.querySelector('#attachment-name');
  upload.addEventListener('change', () => { attachmentName.textContent = upload.files[0]?.name || ''; });
  composer.addEventListener('submit', event => {
    event.preventDefault();
    const name = upload.files[0]?.name;
    const text = message.value.trim();
    if (!name && !text) {
      message.setCustomValidity('파일을 첨부하거나 메시지를 입력하세요.');
      message.reportValidity();
      message.setCustomValidity('');
      return;
    }
    if (name) {
      document.querySelectorAll('[data-file-name]').forEach(node => { node.textContent = name; });
      location.hash = 'received';
    } else if (/수정|바꿔|고쳐/.test(text)) {
      location.hash = 'clarify';
    } else {
      location.hash = /출장|정산/.test(text) ? 'answer' : 'no-evidence';
    }
    composer.reset();
    attachmentName.textContent = '';
  });
}

const policy = document.querySelector('#retention-form');
if (policy) {
  const fields = policy.elements;
  const bounds = policy.querySelector('fieldset');
  function syncPolicy() {
    bounds.disabled = !fields.pressure.checked;
    fields.target.setCustomValidity(!bounds.disabled && +fields.target.value <= +fields.low.value ? '종료 기준은 시작 기준보다 커야 합니다.' : '');
    fields.minimum.setCustomValidity(!bounds.disabled && +fields.minimum.value > +fields.days.value ? '보호 일수는 보관 일수 이하여야 합니다.' : '');
  }
  syncPolicy();
  policy.addEventListener('input', syncPolicy);
  policy.addEventListener('submit', event => {
    event.preventDefault();
    const pressureNote = fields.pressure.checked
      ? '여유 공간 ' + fields.low.value + '% 미만에서 회수해 ' + fields.target.value + '%까지 확보합니다. 최소 보호 기간은 ' + fields.minimum.value + '일입니다.'
      : '공간 부족 시 조기 회수는 꺼져 있습니다.';
    document.getElementById('saved-policy').textContent = '보관 기간은 ' + fields.days.value + '일입니다. ' + pressureNote;
    location.hash = 'saved';
  });
}

const usageWindow = document.querySelector('#usage-window');
if (usageWindow) {
  const examples = {'30': [18, 12], '90': [42, 31]};
  usageWindow.addEventListener('change', () => {
    const cells = document.querySelectorAll('#overview tbody td:nth-child(2)');
    cells.forEach((cell, index) => { cell.textContent = examples[usageWindow.value][index]; });
  });
}
