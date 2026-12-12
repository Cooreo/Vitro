document.querySelectorAll('button').forEach((button) => {
  button.onclick = () => browser.send(button.dataset.action);
});
document.onkeydown = (event) => {
  if (event.key === 'Escape') browser.send('page');
};
