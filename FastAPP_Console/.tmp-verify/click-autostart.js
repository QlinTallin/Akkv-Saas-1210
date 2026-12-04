const labels = [...document.querySelectorAll('label')];
const auto = labels.find((l) => l.textContent.includes('开机自动启动'));
const cb = auto.querySelector('input[type=checkbox]');
const before = cb.checked;
cb.click();
await new Promise((r) => setTimeout(r, 3000));
const card = auto.closest('.card');
const warn = card.querySelector('.warn-hint');
return {
  before,
  after: cb.checked,
  disabled: cb.disabled,
  warn: warn ? warn.textContent : null,
  cardText: card.innerText.slice(0, 500),
};
