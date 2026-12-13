'use strict';
const $ = (selector) => document.querySelector(selector);
const steps = [...document.querySelectorAll('article')];
const next = $('#next');
const source = $('#browser');
const summary = $('#summary');
const confirmButton = $('#confirm');
const error = $('output');
let step = 0;
function show(index) {
  step = index;
  steps.forEach((panel, i) => {
    panel.hidden = index !== i;
  });
  document.querySelectorAll('i').forEach((bar, i) => bar.classList.toggle('done', i <= index));
  $('#back').hidden = index === 0;
  next.textContent = index === steps.length - 1 ? 'Start browsing →' : 'Continue →';
  steps[index].querySelector('h1').focus({ preventScroll: true });
  window.scrollTo(0, 0);
}
show(0);
settings.onChange((values) => {
  for (const radio of document.querySelectorAll('[type=radio]'))
    radio.checked = radio.value === values[radio.name];
});
async function save(key, value) {
  const saved = await settings.set(key, value);
  error.textContent = saved
    ? ''
    : 'Could not save your preferences. Check disk space and try again.';
  return saved;
}
for (const radio of document.querySelectorAll('[type=radio]')) {
  radio.onchange = () => save(radio.name, radio.value);
}
async function finish() {
  if (await save('setupComplete', true)) location.replace('vitro://newtab/');
}
$('#skip').onclick = finish;
$('#back').onclick = () => show(step - 1);
next.onclick = () => (step === steps.length - 1 ? finish() : show(step + 1));

const guides = {
  Chrome: 'Find Profile Path at chrome://version.',
  Helium: 'Find Profile Path at helium://version or chrome://version.',
  Opera: 'Find the Profile path at opera://about.',
  Firefox: 'Find the Root Directory at about:profiles.',
};
function selection() {
  return [...document.querySelectorAll('#source input:checked')].map((box) => box.value);
}
function reset() {
  $('#guide').textContent =
    `${guides[source.value]} Close ${source.value}, then select that folder. Preview up to 5,000 entries per category.`;
  summary.textContent = '';
  confirmButton.hidden = true;
  $('#browse').disabled = !selection().length;
}
$('#source').onchange = reset;
reset();
function report(data, verb) {
  const lines = [];
  let count = 0;
  for (const [key, row] of Object.entries(data)) {
    const name = key === 'history' ? 'History' : 'Bookmarks';
    if (row.error) lines.push(`${name}: ${row.error}`);
    else {
      count += row.count;
      lines.push(
        `${name}: ${row.count} ${verb} · ${row.duplicates} duplicates · ${row.skipped} skipped${row.truncated ? ' (first 5,000 only)' : ''}`,
      );
    }
  }
  summary.textContent = lines.join('\n');
  return count;
}
async function busy(task) {
  $('main').inert = true;
  try {
    await task();
  } catch {
    summary.textContent = 'Could not complete the import. Close the other browser and try again.';
  } finally {
    $('main').inert = false;
  }
}
$('#browse').onclick = () =>
  busy(async () => {
    reset();
    summary.textContent = 'Checking profile…';
    const result = await settings.preview(source.value, selection());
    if (!result) {
      reset();
      return;
    }
    confirmButton.hidden = !report(result.summary, 'new');
    summary.textContent = `${source.value} · ${result.name}\n${summary.textContent}`;
  });
confirmButton.onclick = () =>
  busy(async () => {
    const result = await settings.confirmImport();
    if (result) {
      report(result, 'imported');
      summary.textContent +=
        '\nSaved in Menu → Imported links. Sign in on each site to access your account.';
      confirmButton.hidden = true;
    }
  });
