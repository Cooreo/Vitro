'use strict';
const output = document.querySelector('output');
settings.onChange(({ theme, engine }) => {
  for (const radio of document.querySelectorAll('input')) radio.checked = radio.value === theme;
  document.querySelector('select').value = engine;
});
document.addEventListener('change', async ({ target }) => {
  const ok = await settings.set(target.name, target.value);
  output.textContent = ok ? 'Saved' : 'Could not save settings';
});
