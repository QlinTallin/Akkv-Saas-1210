const link = document.querySelector('a[href="/settings"]');
if (!link) return { ok: false, why: 'no settings link' };
link.click();
await new Promise((r) => setTimeout(r, 2500));
const text = document.body.innerText;
const labels = [...document.querySelectorAll('label')];
const auto = labels.find((l) => l.textContent.includes('开机自动启动'));
const card = auto ? auto.closest('.card') : null;
return {
  href: location.href,
  hasBehaviorCard: !!text.includes('桌面行为'),
  hasCloseLabel: text.includes('关闭主窗口时'),
  hasTrayRadio: text.includes('最小化到系统托盘'),
  hasDirectRadio: text.includes('直接退出程序'),
  autoChecked: auto ? auto.querySelector('input')?.checked : null,
  autoDisabled: auto ? auto.querySelector('input')?.disabled : null,
  hint: auto ? auto.nextElementSibling?.textContent?.slice(0, 60) : null,
  cardText: card ? card.innerText.slice(0, 400) : null,
};
